// Moderation: mod log, warnings, timeouts, kicks, bans, and /say
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { getStaffRoles } = require('./staff');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { formatDuration } = require('./utils');

// ====================================================
// 🛡️ MODERATION (warnings, timeouts, bans, mod log)
// ====================================================
// Every mod action (kick, ban, timeout, warn, clear) is logged in a private #kaleia-modlog channel.
// Support tickets also live here, one thread per ticket (see tickets.js).
// Kaleia creates it if it's missing, hidden from @everyone, and makes sure the staff roles (staff.js) can see it.
const MOD_LOG_CHANNEL_NAME = 'kaleia-modlog';
const WARNINGS_FILE = path.join(DATA_DIR, 'warnings.json');
const WARN_AUTO_TIMEOUT_EVERY = 3;                 // every 3rd warning auto-times out the member (0 = off)
const WARN_AUTO_TIMEOUT_MS = 60 * 60 * 1000;       // ...for 1 hour
const MIN_TIMEOUT_MS = 10 * 1000;
const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;   // Discord's limit

let warnings = readJsonFile(WARNINGS_FILE, {}); // guildId -> userId -> [{ id, reason, modId, at }]
const saveWarnings = () => writeJsonFile(WARNINGS_FILE, warnings);

const cleanReason = (reason) => (reason || '').trim().slice(0, 400) || 'No reason provided';

// Finds #kaleia-modlog, or creates it (private) the first time something needs logging
const modLogCreating = new Map(); // guildId -> pending create, so two actions at once don't make two channels
// What staff roles get in the mod log (view it, read history, and talk in ticket threads)
const STAFF_MOD_LOG_PERMISSIONS = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads];
const staffAccessChecked = new Set(); // guildIds already checked since startup

// Gives the staff roles access to an existing mod log (once per startup). Needs Manage Roles; skipped quietly if not allowed.
// Never throws: a problem here must not stop a ticket or log entry from going through.
async function ensureStaffModLogAccess(channel, guild) {
    if (staffAccessChecked.has(guild.id)) return;
    staffAccessChecked.add(guild.id);
    try {
        for (const role of getStaffRoles(guild)) {
            if (channel.permissionsFor(role)?.has(STAFF_MOD_LOG_PERMISSIONS)) continue;
            await channel.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: true, SendMessagesInThreads: true }, { reason: 'Kaleia: staff role access to the mod log' })
                .then(() => console.log(`🔑 Gave ${role.name} access to #${channel.name}`))
                .catch(err => console.error(`Could not give ${role.name} access to #${channel.name}:`, err.message));
        }
    } catch (err) {
        console.error('Staff mod log access check failed:', err.message);
    }
}

async function getModLogChannel(guild) {
    const existing = guild.channels.cache.find(c => c.name === MOD_LOG_CHANNEL_NAME && c.type === ChannelType.GuildText);
    if (existing) {
        await ensureStaffModLogAccess(existing, guild);
        return existing;
    }
    if (!modLogCreating.has(guild.id)) {
        const creating = guild.channels.create({
            name: MOD_LOG_CHANNEL_NAME,
            type: ChannelType.GuildText,
            topic: 'Kaleia logs moderation actions here.',
            permissionOverwrites: [
                { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
                ...getStaffRoles(guild).map(role => ({ id: role.id, allow: STAFF_MOD_LOG_PERMISSIONS })),
                // Thread permissions are for support tickets (one thread per ticket)
                { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads, PermissionFlagsBits.ReadMessageHistory] }
            ],
            reason: 'Kaleia mod log'
        }).catch((err) => {
            console.error('Could not create #kaleia-modlog:', err.message);
            return null;
        }).finally(() => modLogCreating.delete(guild.id));
        modLogCreating.set(guild.id, creating);
    }
    return modLogCreating.get(guild.id);
}

// Posts a mod action to the mod log. Never throws, so a logging problem can't break the command.
async function logModAction(guild, { action, target = null, moderator, reason = null, extra = null, color = 0xe67e22 }) {
    try {
        const channel = await getModLogChannel(guild);
        if (!channel) return;
        const fields = [];
        if (target) fields.push({ name: 'Member', value: `${target} (${target.tag})\n\`${target.id}\``, inline: true });
        fields.push({ name: 'Moderator', value: `${moderator} (${moderator.tag})`, inline: true });
        if (reason) fields.push({ name: 'Reason', value: reason.slice(0, 1024) });
        if (extra) fields.push({ name: 'Details', value: extra.slice(0, 1024) });
        await channel.send({ embeds: [{ color, title: action, fields, timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } });
    } catch (err) {
        console.error('Mod log error:', err.message);
    }
}

// DMs someone about a mod action. Returns false if their DMs are closed.
async function notifyUser(user, text) {
    try {
        await user.send(text);
        return true;
    } catch {
        return false;
    }
}

// Checks the moderator is allowed to act on this member. Returns an error message or null.
function modTargetProblem(actor, target, verb) {
    if (!target) return '⚠️ I could not find that member in this server.';
    if (target.id === actor.id) return `❌ You can't ${verb} yourself.`;
    if (target.id === client.user.id) return `❌ Nice try, but I can't ${verb} myself.`;
    if (target.id === actor.guild.ownerId) return `❌ You can't ${verb} the server owner.`;
    if (actor.id !== actor.guild.ownerId && target.roles.highest.position >= actor.roles.highest.position) {
        return `❌ You can't ${verb} someone whose highest role is the same as or above yours.`;
    }
    return null;
}

const dmNote = (sent) => (sent ? '' : '\n-# I couldn\'t DM them about it (their DMs are closed).');

async function kickMember(actor, target, reason) {
    const problem = modTargetProblem(actor, target, 'kick');
    if (problem) return { error: problem };
    if (!target.kickable) return { error: '❌ I can\'t kick that member. My role needs to be above theirs.' };

    reason = cleanReason(reason);
    const dmSent = await notifyUser(target.user, `👢 You were kicked from **${actor.guild.name}**.\n**Reason:** ${reason}`);
    try {
        await target.kick(`${reason} (by ${actor.user.tag})`);
    } catch (err) {
        console.error('Kick error:', err);
        return { error: '⚠️ Something went wrong kicking that member.' };
    }
    logModAction(actor.guild, { action: '👢 Member kicked', target: target.user, moderator: actor.user, reason, color: 0xe67e22 });
    return { text: `👢 Kicked **${target.user.tag}** | Reason: ${reason}${dmNote(dmSent)}` };
}

async function timeoutMember(actor, target, durationMs, reason) {
    const problem = modTargetProblem(actor, target, 'time out');
    if (problem) return { error: problem };
    if (durationMs === null || durationMs < MIN_TIMEOUT_MS || durationMs > MAX_TIMEOUT_MS) {
        return { error: '⏱️ Timeouts can be from 10 seconds up to 28 days. Try something like `10m`, `1h`, or `1d`.' };
    }
    if (!target.moderatable) return { error: '❌ I can\'t time out that member. My role needs to be above theirs, and admins can\'t be timed out.' };

    reason = cleanReason(reason);
    const endsAt = Math.floor((Date.now() + durationMs) / 1000);
    try {
        await target.timeout(durationMs, `${reason} (by ${actor.user.tag})`);
    } catch (err) {
        console.error('Timeout error:', err);
        return { error: '⚠️ Something went wrong timing out that member.' };
    }
    const dmSent = await notifyUser(target.user, `🔇 You were timed out in **${actor.guild.name}** for **${formatDuration(durationMs)}** (ends <t:${endsAt}:R>).\n**Reason:** ${reason}`);
    logModAction(actor.guild, { action: '🔇 Member timed out', target: target.user, moderator: actor.user, reason, extra: `${formatDuration(durationMs)}, ends <t:${endsAt}:f>`, color: 0xf39c12 });
    return { text: `🔇 Timed out **${target.user.tag}** for **${formatDuration(durationMs)}** (ends <t:${endsAt}:R>) | Reason: ${reason}${dmNote(dmSent)}` };
}

async function removeTimeout(actor, target, reason) {
    if (!target) return { error: '⚠️ I could not find that member in this server.' };
    if (!target.isCommunicationDisabled()) return { error: `🔊 **${target.user.tag}** isn't timed out.` };
    if (!target.moderatable) return { error: '❌ I can\'t change that member\'s timeout. My role needs to be above theirs.' };

    reason = cleanReason(reason);
    try {
        await target.timeout(null, `${reason} (by ${actor.user.tag})`);
    } catch (err) {
        console.error('Untimeout error:', err);
        return { error: '⚠️ Something went wrong removing that timeout.' };
    }
    logModAction(actor.guild, { action: '🔊 Timeout removed', target: target.user, moderator: actor.user, reason, color: 0x2ecc71 });
    return { text: `🔊 Removed the timeout for **${target.user.tag}**.` };
}

async function warnMember(actor, target, reason) {
    const problem = modTargetProblem(actor, target, 'warn');
    if (problem) return { error: problem };
    if (target.user.bot) return { error: '🤖 Bots can\'t be warned.' };

    reason = cleanReason(reason);
    const guildWarnings = warnings[actor.guild.id] ||= {};
    const list = guildWarnings[target.id] ||= [];
    list.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, reason, modId: actor.id, at: Date.now() });
    saveWarnings();
    const count = list.length;

    // Every Nth warning comes with an automatic timeout
    let autoNote = '';
    if (WARN_AUTO_TIMEOUT_EVERY > 0 && count % WARN_AUTO_TIMEOUT_EVERY === 0 && target.moderatable) {
        try {
            await target.timeout(WARN_AUTO_TIMEOUT_MS, `Automatic timeout: reached ${count} warnings`);
            autoNote = `\n🔇 That's warning #${count}, so they were automatically timed out for **${formatDuration(WARN_AUTO_TIMEOUT_MS)}**.`;
        } catch (err) {
            console.error('Auto-timeout error:', err);
        }
    }

    const dmSent = await notifyUser(target.user, `⚠️ You received a warning in **${actor.guild.name}** (warning #${count}).\n**Reason:** ${reason}${autoNote ? `\nYou've also been timed out for ${formatDuration(WARN_AUTO_TIMEOUT_MS)}.` : ''}`);
    logModAction(actor.guild, { action: `⚠️ Warning #${count}`, target: target.user, moderator: actor.user, reason, extra: autoNote ? `Auto-timed out for ${formatDuration(WARN_AUTO_TIMEOUT_MS)}` : null, color: 0xf1c40f });
    return { text: `⚠️ Warned **${target.user.tag}** (warning #${count}) | Reason: ${reason}${autoNote}${dmNote(dmSent)}` };
}

// The list shown by /warnings and !warnings
function warningsText(guildId, user) {
    const list = warnings[guildId]?.[user.id] || [];
    if (list.length === 0) return `✅ **${user.tag}** has no warnings.`;
    const shown = list.slice(-15);
    const offset = list.length - shown.length;
    const lines = shown.map((w, i) => `**${offset + i + 1}.** <t:${Math.floor(w.at / 1000)}:d> by <@${w.modId}>: ${w.reason.slice(0, 150)}`);
    const more = offset ? `\n-# Showing the latest 15 of ${list.length}.` : '';
    return `⚠️ **${user.tag}** has **${list.length}** warning${list.length === 1 ? '' : 's'}:\n${lines.join('\n')}${more}`;
}

// Removes one warning (by its number in the list) or all of them
function clearWarnings(actor, user, number = null) {
    const list = warnings[actor.guild.id]?.[user.id] || [];
    if (list.length === 0) return { error: `✅ **${user.tag}** has no warnings to clear.` };

    let text;
    if (number === null) {
        delete warnings[actor.guild.id][user.id];
        text = `🧽 Cleared all **${list.length}** warnings for **${user.tag}**.`;
    } else {
        if (number < 1 || number > list.length) return { error: `❌ **${user.tag}** doesn't have a warning #${number}. Check \`/warnings\`.` };
        const [removed] = list.splice(number - 1, 1);
        if (list.length === 0) delete warnings[actor.guild.id][user.id];
        text = `🧽 Removed warning #${number} for **${user.tag}**: ${removed.reason.slice(0, 150)}`;
    }
    saveWarnings();
    logModAction(actor.guild, { action: '🧽 Warnings cleared', target: user, moderator: actor.user, extra: text, color: 0x2ecc71 });
    return { text };
}

// Bans a user (they don't need to still be in the server). deleteDays = how much of their recent messages to delete (0-7).
async function banUser(actor, user, reason, deleteDays = 0) {
    if (user.id === actor.id) return { error: '❌ You can\'t ban yourself.' };
    if (user.id === client.user.id) return { error: '❌ Nice try, but I can\'t ban myself.' };

    const member = await actor.guild.members.fetch(user.id).catch(() => null);
    if (member) {
        const problem = modTargetProblem(actor, member, 'ban');
        if (problem) return { error: problem };
        if (!member.bannable) return { error: '❌ I can\'t ban that member. My role needs to be above theirs.' };
    }

    reason = cleanReason(reason);
    const dmSent = member ? await notifyUser(user, `🔨 You were banned from **${actor.guild.name}**.\n**Reason:** ${reason}`) : true;
    try {
        await actor.guild.members.ban(user.id, { reason: `${reason} (by ${actor.user.tag})`, deleteMessageSeconds: deleteDays * 86400 });
    } catch (err) {
        console.error('Ban error:', err);
        return { error: '⚠️ Something went wrong banning that user.' };
    }
    logModAction(actor.guild, { action: '🔨 Member banned', target: user, moderator: actor.user, reason, extra: deleteDays ? `Deleted their last ${deleteDays} day(s) of messages` : null, color: 0xc0392b });
    return { text: `🔨 Banned **${user.tag}** | Reason: ${reason}${dmNote(dmSent)}` };
}

async function unbanUser(actor, userId, reason) {
    if (!/^\d{17,20}$/.test(userId)) return { error: '⚠️ That doesn\'t look like a user ID. Right-click the user → **Copy User ID** (needs Developer Mode).' };
    const ban = await actor.guild.bans.fetch(userId).catch(() => null);
    if (!ban) return { error: '❌ That user isn\'t banned here.' };

    reason = cleanReason(reason);
    try {
        await actor.guild.members.unban(userId, `${reason} (by ${actor.user.tag})`);
    } catch (err) {
        console.error('Unban error:', err);
        return { error: '⚠️ Something went wrong unbanning that user.' };
    }
    logModAction(actor.guild, { action: '🕊️ Member unbanned', target: ban.user, moderator: actor.user, reason, color: 0x2ecc71 });
    return { text: `🕊️ Unbanned **${ban.user.tag}**.` };
}

// Posts a message as the bot in a channel, after checking that BOTH the staff member and the bot are allowed to post there
async function sendAsBot(member, channel, text) {
    if (!channel || !channel.isTextBased() || !channel.permissionsFor) {
        return { error: '❌ I can only post in server text channels and threads.' };
    }
    if (!text || text.length > 2000) return { error: '📝 Your message needs to be 1-2000 characters.' };

    const isThread = channel.isThread?.() ?? false;
    const needed = [PermissionFlagsBits.ViewChannel, isThread ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages];
    const memberPerms = channel.permissionsFor(member);
    if (!memberPerms?.has(needed)) {
        return { error: `❌ You can't send messages in <#${channel.id}>, so I can't post there on your behalf either.` };
    }
    if (!channel.permissionsFor(channel.guild.members.me)?.has(needed)) {
        return { error: `❌ I don't have permission to send messages in <#${channel.id}>.` };
    }

    // Threads have a few extra rules
    if (isThread) {
        const isMod = memberPerms.has(PermissionFlagsBits.ManageThreads);
        if (channel.locked && !isMod) {
            return { error: `🔒 <#${channel.id}> is locked, so only staff with Manage Threads can post there.` };
        }
        if (channel.type === ChannelType.PrivateThread && !isMod) {
            const inThread = await channel.members.fetch(member.id).catch(() => null);
            if (!inThread) return { error: `🔒 You're not in that private thread, so I can't post there for you.` };
        }
        if (channel.type === ChannelType.PrivateThread && !channel.joined && !channel.joinable) {
            return { error: `🔒 I'm not in <#${channel.id}>. @mention me inside it to add me first.` };
        }
    }

    // Staff can only ping what they could ping themselves: users always, @everyone/@here/roles only with Mention Everyone
    const allowedMentions = memberPerms.has(PermissionFlagsBits.MentionEveryone)
        ? { parse: ['users', 'roles', 'everyone'] }
        : { parse: ['users'] };

    try {
        const sent = await channel.send({ content: text, allowedMentions });
        console.log(`📢 ${member.user.tag} made me post in #${channel.name}`);
        return { url: sent.url };
    } catch (err) {
        console.error('sendAsBot error:', err);
        return { error: `⚠️ I couldn't send that message in <#${channel.id}>. Check my permissions there.` };
    }
}

module.exports = { banUser, clearWarnings, getModLogChannel, kickMember, logModAction, removeTimeout, sendAsBot, timeoutMember, unbanUser, warnMember, warningsText };
