// AutoMod: Discord's built-in filters (set up and managed by Kaleia), plus spam and raid checks Discord doesn't do
const path = require('path');
const {
    AutoModerationActionType,
    AutoModerationRuleEventType,
    AutoModerationRuleKeywordPresetType,
    AutoModerationRuleTriggerType,
    ButtonStyle,
    ComponentType,
    PermissionFlagsBits,
    escapeMarkdown
} = require('discord.js');
const { client } = require('./client');
const { getModLogChannel, logModAction } = require('./moderation');
const { getStaffRoles, isStaff, staffPing } = require('./staff');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, formatDuration } = require('./utils');

// ====================================================
// 🛡️ AUTOMOD
// ====================================================
// /automod setup turns on Discord's own AutoMod rules (they block messages before anyone sees them, even if
// Kaleia is offline) and Kaleia's extra checks: repeated/flooded messages and join spikes (raids).
// Staff are never filtered. Everything is logged in #kaleia-modlog.
const AUTOMOD_FILE = path.join(DATA_DIR, 'automod.json');
const RULE_PREFIX = 'Kaleia · ';
const MENTION_LIMIT = 5;                         // mentions in one message before it's blocked
const MENTION_TIMEOUT_SECONDS = 10 * 60;         // ...and the sender is timed out this long
const DUPLICATE_LIMIT = 5;                       // the same message this many times...
const DUPLICATE_WINDOW_MS = 60 * 1000;           // ...within this long is spam
const FLOOD_LIMIT = 8;                           // this many messages...
const FLOOD_WINDOW_MS = 5 * 1000;                // ...within this long is spam
const SPAM_TIMEOUT_MS = 10 * 60 * 1000;          // spammers are timed out this long
const RAID_JOIN_LIMIT = 10;                      // this many joins...
const RAID_WINDOW_MS = 60 * 1000;                // ...within this long pings staff
const RAID_ALERT_COOLDOWN_MS = 10 * 60 * 1000;   // at most one raid alert per this long
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;  // accounts younger than this get a 🆕 in raid alerts
const MAX_BLOCKED_WORDS = 200;
const AUTOMOD_BUTTON_PREFIX = 'automod:';

const INVITE_REGEX = '(?i)(?:discord(?:app)?\\.com/invite|discord\\.gg|dsc\\.gg|invite\\.gg)/[a-z0-9-]+';
const SCAM_PHRASES = ['free nitro', 'nitro giveaway', 'free discord nitro', 'claim your nitro', '*steamcommunlty*', '*discorcl*', '*dlscord*'];
const BLOCKED_NOTICE = 'Kaleia\'s AutoMod blocked this message. If that was a mistake, ask a staff member.';

// automod.json: guildId -> { enabled, swearing, spamCheck, raidAlerts, words: [], ruleIds: { key -> ruleId }, updatedBy, updatedAt }
const automodData = readJsonFile(AUTOMOD_FILE, {});
const saveAutomod = () => writeJsonFile(AUTOMOD_FILE, automodData);
const configFor = (guildId) => automodData[guildId] || null;

// --- Discord's own AutoMod rules ---
const RULE_LABELS = {
    invites: 'Invite links & scams',
    mentions: 'Mention spam',
    spam: 'Spam',
    harmful: 'Harmful words',
    words: 'Blocked words'
};
const RULE_DESCRIPTIONS = {
    invites: 'Blocks invites to other servers and free-Nitro scams',
    mentions: `Blocks ${MENTION_LIMIT}+ mentions in one message, times the sender out for ${formatDuration(MENTION_TIMEOUT_SECONDS * 1000)}, and blocks mention raids`,
    spam: 'Discord\'s spam detection',
    harmful: 'Slurs and sexual content',
    words: 'Your own list (`/automod block`)'
};
// Discord allows only one rule of these types per server
const ONE_PER_SERVER = new Set([AutoModerationRuleTriggerType.Spam, AutoModerationRuleTriggerType.KeywordPreset, AutoModerationRuleTriggerType.MentionSpam]);

function ruleDefinition(key, guild, config, alertChannelId) {
    const actions = [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: BLOCKED_NOTICE } }];
    if (alertChannelId) actions.push({ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertChannelId } });
    const base = { name: RULE_PREFIX + RULE_LABELS[key], eventType: AutoModerationRuleEventType.MessageSend, actions, exemptRoles: getStaffRoles(guild).map(r => r.id) };
    switch (key) {
        case 'invites':
            return {
                ...base,
                triggerType: AutoModerationRuleTriggerType.Keyword,
                triggerMetadata: { regexPatterns: [INVITE_REGEX], keywordFilter: SCAM_PHRASES, allowList: guild.vanityURLCode ? [`*discord.gg/${guild.vanityURLCode}*`] : [] }
            };
        case 'mentions':
            return {
                ...base,
                triggerType: AutoModerationRuleTriggerType.MentionSpam,
                triggerMetadata: { mentionTotalLimit: MENTION_LIMIT, mentionRaidProtectionEnabled: true },
                actions: [...actions, { type: AutoModerationActionType.Timeout, metadata: { durationSeconds: MENTION_TIMEOUT_SECONDS } }]
            };
        case 'spam':
            return { ...base, triggerType: AutoModerationRuleTriggerType.Spam, triggerMetadata: {} };
        case 'harmful': {
            const presets = [AutoModerationRuleKeywordPresetType.Slurs, AutoModerationRuleKeywordPresetType.SexualContent];
            if (config.swearing) presets.push(AutoModerationRuleKeywordPresetType.Profanity);
            return { ...base, triggerType: AutoModerationRuleTriggerType.KeywordPreset, triggerMetadata: { presets } };
        }
        case 'words':
            return { ...base, triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: config.words } };
        default:
            throw new Error(`Unknown AutoMod rule ${key}`);
    }
}

// Creates or updates one of Kaleia's rules. Returns { key, status: 'created'|'updated'|'skipped'|'failed', note }.
async function syncRule(guild, key, config, existingRules, alertChannelId, reason) {
    const def = ruleDefinition(key, guild, config, alertChannelId);
    const enabled = config.enabled !== false;
    try {
        const mine = existingRules.get(config.ruleIds?.[key]) || existingRules.find(r => r.name === def.name && r.creatorId === client.user.id);
        if (mine) {
            // Keep any exempt roles and channels staff added in Server Settings
            const exemptRoles = [...new Set([...mine.exemptRoles.keys(), ...def.exemptRoles])].slice(0, 20);
            const rule = await mine.edit({ name: def.name, triggerMetadata: def.triggerMetadata, actions: def.actions, exemptRoles, enabled, reason });
            (config.ruleIds ||= {})[key] = rule.id;
            return { key, status: 'updated' };
        }
        if (ONE_PER_SERVER.has(def.triggerType)) {
            const theirs = existingRules.find(r => r.triggerType === def.triggerType);
            if (theirs) return { key, status: 'skipped', note: `this server already has its own rule for that (**${escapeMarkdown(theirs.name)}**), so I left it alone` };
        }
        const rule = await guild.autoModerationRules.create({ ...def, enabled, reason });
        (config.ruleIds ||= {})[key] = rule.id;
        return { key, status: 'created' };
    } catch (err) {
        console.error(`AutoMod rule "${key}" error:`, err.message);
        return { key, status: 'failed', note: err.message };
    }
}

// Keeps the "Blocked words" rule in step with the list: there while the list has words, gone when it's empty
async function syncBlockedWords(guild, config, reason) {
    const rules = await guild.autoModerationRules.fetch();
    if (config.words.length) {
        const alert = await getModLogChannel(guild);
        return syncRule(guild, 'words', config, rules, alert?.id, reason);
    }
    const existing = rules.get(config.ruleIds?.words);
    if (existing) await existing.delete(reason).catch(() => {});
    if (config.ruleIds) delete config.ruleIds.words;
    return { key: 'words', status: 'removed' };
}

const STATUS_ICONS = { created: '✅', updated: '✅', skipped: '⏭️', failed: '❌' };
function resultLine(result) {
    const label = `**${RULE_LABELS[result.key]}**: ${RULE_DESCRIPTIONS[result.key]}`;
    if (result.status === 'skipped' || result.status === 'failed') return `${STATUS_ICONS[result.status]} ${label}\n   ↳ ${result.status === 'failed' ? `Discord said: ${result.note}` : `Skipped: ${result.note}`}`;
    return `${STATUS_ICONS[result.status]} ${label}`;
}

// Kaleia's own checks, described for setup/status
function extraLines(config) {
    return [
        `${config.spamCheck !== false ? '✅' : '⬜'} **Spam check**: the same message ${DUPLICATE_LIMIT} times in ${DUPLICATE_WINDOW_MS / 1000}s, or ${FLOOD_LIMIT} messages in ${FLOOD_WINDOW_MS / 1000}s, gets deleted and a ${formatDuration(SPAM_TIMEOUT_MS)} timeout`,
        `${config.raidAlerts !== false ? '✅' : '⬜'} **Raid alerts**: ${RAID_JOIN_LIMIT}+ joins in ${RAID_WINDOW_MS / 1000}s pings staff in #kaleia-modlog`
    ];
}

function staffNote(guild) {
    const roles = getStaffRoles(guild);
    return roles.length ? `Staff (${roles.map(r => `<@&${r.id}>`).join(', ')}) and anyone with Manage Messages are never filtered.` : 'Anyone with Manage Messages is never filtered.';
}

// --- /automod ---
const automodSubcommands = {
    async setup(interaction) {
        await interaction.deferReply({ flags: EPHEMERAL });
        const guild = interaction.guild;
        const config = automodData[guild.id] ||= { words: [], ruleIds: {} };
        config.enabled = true;
        config.swearing = interaction.options.getBoolean('block_swearing') ?? config.swearing ?? false;
        config.spamCheck = interaction.options.getBoolean('spam_check') ?? config.spamCheck ?? true;
        config.raidAlerts = interaction.options.getBoolean('raid_alerts') ?? config.raidAlerts ?? true;
        config.words ||= [];
        config.updatedBy = interaction.user.id;
        config.updatedAt = Date.now();

        const alert = await getModLogChannel(guild);
        const rules = await guild.autoModerationRules.fetch().catch((err) => ({ error: err }));
        if (rules.error) {
            saveAutomod();
            return interaction.editReply(`⚠️ I couldn't read this server's AutoMod rules (${rules.error.message}). I need the **Manage Server** permission. Kaleia's spam check and raid alerts are on anyway.`);
        }
        const reason = `AutoMod setup by ${interaction.user.tag}`;
        const results = [];
        for (const key of ['invites', 'mentions', 'spam', 'harmful']) results.push(await syncRule(guild, key, config, rules, alert?.id, reason));
        if (config.words.length) results.push(await syncRule(guild, 'words', config, rules, alert?.id, reason));
        saveAutomod();

        const wordsLine = config.words.length ? '' : '\n⬜ **Blocked words**: none yet. Add some with `/automod block`.';
        const swearing = config.swearing ? ' Swearing is blocked too.' : ' Swearing is allowed (turn it off with `block_swearing:True`).';
        await interaction.editReply({
            embeds: [{
                color: 0x2ecc71,
                title: '🛡️ AutoMod is on',
                description:
                    `**Discord's AutoMod** (blocks messages before anyone sees them, even if I'm offline):\n${results.map(resultLine).join('\n')}${wordsLine}\n` +
                    `${swearing}\n\n**Kaleia's extra checks:**\n${extraLines(config).join('\n')}\n\n` +
                    `${staffNote(guild)} Alerts go to ${alert ? `<#${alert.id}>` : '#kaleia-modlog'}. You can fine-tune the rules in **Server Settings → AutoMod**, and running setup again keeps your changes to exempt roles and channels.`
            }],
            allowedMentions: { parse: [] }
        });
        logModAction(guild, { action: '🛡️ AutoMod turned on', moderator: interaction.user, extra: results.map(r => `${STATUS_ICONS[r.status]} ${RULE_LABELS[r.key]}`).join('\n'), color: 0x2ecc71 });
    },

    async status(interaction) {
        const guild = interaction.guild;
        const config = configFor(guild.id);
        if (!config) return interaction.reply({ content: '🛡️ AutoMod isn\'t set up yet. Run `/automod setup` to turn it on.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        const rules = await guild.autoModerationRules.fetch().catch(() => null);
        const lines = Object.keys(RULE_LABELS).filter(key => key !== 'words' || config.words.length).map((key) => {
            const label = `**${RULE_LABELS[key]}**: ${RULE_DESCRIPTIONS[key]}`;
            const rule = rules?.get(config.ruleIds?.[key]);
            if (!rules) return `❔ ${label}`;
            if (!rule) return `⬜ ${label} (not set up)`;
            return rule.enabled ? `✅ ${label}` : `⏸️ ${label} (turned off)`;
        });
        const words = config.words.length
            ? `\n\n🚫 **Blocked words (${config.words.length}):** ${config.words.map(w => `||${escapeMarkdown(w)}||`).join(', ')}`.slice(0, 1500)
            : '\n\n🚫 **Blocked words:** none. Add some with `/automod block`.';
        const updated = config.updatedBy ? `\n\nLast changed by <@${config.updatedBy}> <t:${Math.floor(config.updatedAt / 1000)}:R>.` : '';
        return interaction.editReply({
            embeds: [{
                color: config.enabled ? 0x2ecc71 : 0x95a5a6,
                title: config.enabled === undefined ? '🛡️ AutoMod isn\'t set up (only blocked words)' : `🛡️ AutoMod is ${config.enabled ? 'on' : 'off'}`,
                description: `${lines.join('\n')}\n${config.swearing ? 'Swearing is blocked.' : 'Swearing is allowed.'}\n\n${extraLines(config.enabled ? config : { spamCheck: false, raidAlerts: false }).join('\n')}${words}${updated}`
            }],
            allowedMentions: { parse: [] }
        });
    },

    async off(interaction) {
        const guild = interaction.guild;
        const config = configFor(guild.id);
        if (!config || config.enabled === false) return interaction.reply({ content: '🛡️ AutoMod is already off.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        config.enabled = false;
        config.updatedBy = interaction.user.id;
        config.updatedAt = Date.now();
        saveAutomod();
        // Turn Kaleia's rules off (not delete them), so setup can bring them back with any Server Settings tweaks intact
        const rules = await guild.autoModerationRules.fetch().catch(() => null);
        let paused = 0;
        for (const id of Object.values(config.ruleIds || {})) {
            const rule = rules?.get(id);
            if (rule?.enabled && await rule.setEnabled(false, `AutoMod turned off by ${interaction.user.tag}`).catch(() => null)) paused++;
        }
        logModAction(guild, { action: '🛡️ AutoMod turned off', moderator: interaction.user, color: 0x95a5a6 });
        return interaction.editReply(`🛡️ AutoMod is off. I paused ${paused} Discord AutoMod rule${paused === 1 ? '' : 's'} and stopped the spam check and raid alerts. Your blocked words are saved. \`/automod setup\` turns it all back on.`);
    },

    async block(interaction) {
        const guild = interaction.guild;
        const words = parseWords(interaction.options.getString('words', true));
        if (!words.length) return interaction.reply({ content: '🚫 Give me at least one word or phrase, separated by commas.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        // A server that never ran setup gets just the blocked-words rule (enabled stays unset until setup)
        const config = automodData[guild.id] ||= { words: [], ruleIds: {} };
        config.words ||= [];
        const added = words.filter(w => !config.words.includes(w));
        if (config.words.length + added.length > MAX_BLOCKED_WORDS) {
            return interaction.editReply(`🚫 That would go over the ${MAX_BLOCKED_WORDS}-word limit. Remove some with \`/automod unblock\` first.`);
        }
        config.words.push(...added);
        config.updatedBy = interaction.user.id;
        config.updatedAt = Date.now();
        const result = await syncBlockedWords(guild, config, `Blocked words changed by ${interaction.user.tag}`).catch(err => ({ status: 'failed', note: err.message }));
        saveAutomod();
        if (result.status === 'failed' || result.status === 'skipped') {
            return interaction.editReply(`⚠️ I saved the words, but Discord wouldn't update the rule: ${result.note}`);
        }
        const offNote = config.enabled === false
            ? '\nAutoMod is off right now, so they\'ll be blocked once you run `/automod setup`.'
            : config.enabled === undefined ? '\nRun `/automod setup` to turn on the rest of AutoMod too.' : '';
        logModAction(guild, { action: '🚫 Blocked words added', moderator: interaction.user, extra: `${added.length} added (${config.words.length} total)`, color: 0x95a5a6 });
        return interaction.editReply(`🚫 Blocked ${added.length ? added.map(w => `||${escapeMarkdown(w)}||`).join(', ') : 'nothing new (they were already on the list)'}. ${config.words.length} word${config.words.length === 1 ? '' : 's'} on the list.${offNote}`);
    },

    async unblock(interaction) {
        const guild = interaction.guild;
        const config = configFor(guild.id);
        const words = parseWords(interaction.options.getString('words', true));
        const removed = words.filter(w => config?.words?.includes(w));
        if (!removed.length) return interaction.reply({ content: '🚫 None of those are on the blocked list. Check `/automod status`.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        config.words = config.words.filter(w => !removed.includes(w));
        config.updatedBy = interaction.user.id;
        config.updatedAt = Date.now();
        const result = await syncBlockedWords(guild, config, `Blocked words changed by ${interaction.user.tag}`).catch(err => ({ status: 'failed', note: err.message }));
        saveAutomod();
        if (result.status === 'failed') return interaction.editReply(`⚠️ I updated the list, but Discord wouldn't update the rule: ${result.note}`);
        logModAction(guild, { action: '🚫 Blocked words removed', moderator: interaction.user, extra: `${removed.length} removed (${config.words.length} left)`, color: 0x95a5a6 });
        return interaction.editReply(`✅ Unblocked ${removed.map(w => `||${escapeMarkdown(w)}||`).join(', ')}. ${config.words.length} word${config.words.length === 1 ? '' : 's'} left on the list.`);
    }
};

// "bad word, Other Thing,  x " -> ['bad word', 'other thing', 'x'] (Discord's limit is 60 characters each)
function parseWords(input) {
    return [...new Set(String(input).split(',').map(w => w.trim().toLowerCase().replace(/\s+/g, ' ')).filter(w => w && w.length <= 60 && w.replace(/\*/g, '').length > 0))];
}

// --- Spam check (Kaleia's own) ---
const recentMessages = new Map();  // "guildId:userId" -> [{ id, channelId, text, at }]
const recentlyActioned = new Map(); // "guildId:userId" -> when they were last timed out for spam

setInterval(() => {
    const now = Date.now();
    for (const [key, list] of recentMessages) if (!list.some(m => now - m.at < DUPLICATE_WINDOW_MS)) recentMessages.delete(key);
    for (const [key, at] of recentlyActioned) if (now - at > DUPLICATE_WINDOW_MS) recentlyActioned.delete(key);
}, 5 * 60 * 1000).unref();

const normalizeText = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

async function handleSpamCheck(message) {
    if (!message.guild || message.author.bot || message.webhookId) return;
    const config = configFor(message.guild.id);
    if (!config?.enabled || config.spamCheck === false) return;
    const member = message.member;
    if (!member || isStaff(member)) return;

    const key = `${message.guild.id}:${message.author.id}`;
    const now = Date.now();
    // Just handled this person: clean up stragglers that were already on their way
    if (now - (recentlyActioned.get(key) || 0) < DUPLICATE_WINDOW_MS) {
        await message.delete().catch(() => {});
        return;
    }

    const text = normalizeText(message.content);
    const list = (recentMessages.get(key) || []).filter(m => now - m.at < DUPLICATE_WINDOW_MS);
    list.push({ id: message.id, channelId: message.channelId, text, at: now });
    recentMessages.set(key, list);

    const repeats = text ? list.filter(m => m.text === text) : [];
    const burst = list.filter(m => now - m.at < FLOOD_WINDOW_MS);
    let reason = null;
    let offending = null;
    if (repeats.length >= DUPLICATE_LIMIT) {
        reason = `Sent the same message ${repeats.length} times in under a minute`;
        offending = repeats;
    } else if (burst.length >= FLOOD_LIMIT) {
        reason = `Sent ${burst.length} messages in ${FLOOD_WINDOW_MS / 1000} seconds`;
        offending = burst;
    }
    if (!reason) return;

    recentMessages.delete(key);
    recentlyActioned.set(key, now);
    await punishSpam(message, member, reason, offending);
}

async function punishSpam(message, member, reason, offending) {
    const guild = message.guild;
    // Delete the spam, channel by channel
    let deleted = 0;
    const byChannel = new Map();
    for (const m of offending) byChannel.set(m.channelId, [...(byChannel.get(m.channelId) || []), m.id]);
    for (const [channelId, ids] of byChannel) {
        const channel = guild.channels.cache.get(channelId);
        if (!channel) continue;
        try {
            if (ids.length === 1) await channel.messages.delete(ids[0]);
            else await channel.bulkDelete(ids, true);
            deleted += ids.length;
        } catch (err) {
            console.error('AutoMod could not delete spam:', err.message);
        }
    }

    let timedOut = false;
    if (member.moderatable) {
        timedOut = await member.timeout(SPAM_TIMEOUT_MS, `Kaleia AutoMod: ${reason}`).then(() => true).catch(() => false);
    }
    const endsAt = Math.floor((Date.now() + SPAM_TIMEOUT_MS) / 1000);
    if (timedOut) {
        await member.send(`🛡️ You were timed out in **${guild.name}** for **${formatDuration(SPAM_TIMEOUT_MS)}** (ends <t:${endsAt}:R>) for spamming: ${reason.toLowerCase()}. Those messages were removed.`).catch(() => {});
    }
    const sample = message.content ? `\n> ${message.content.replace(/\s+/g, ' ').slice(0, 200)}` : '';
    const channels = [...byChannel.keys()].map(id => `<#${id}>`).join(', ');
    logModAction(guild, {
        action: '🛡️ AutoMod: spam',
        target: member.user,
        moderator: client.user,
        reason,
        extra: `Deleted ${deleted} message${deleted === 1 ? '' : 's'} in ${channels}. ${timedOut ? `Timed out for ${formatDuration(SPAM_TIMEOUT_MS)} (ends <t:${endsAt}:R>).` : 'I couldn\'t time them out (their top role is above mine, or they\'re an admin).'}${sample}`,
        color: 0xe74c3c
    });
}

// --- Raid alerts ---
const recentJoins = new Map();   // guildId -> [{ id, tag, createdAt, at }]
const lastRaidAlert = new Map(); // guildId -> when staff were last alerted

async function handleJoin(member) {
    const guild = member.guild;
    const config = configFor(guild.id);
    if (!config?.enabled || config.raidAlerts === false) return;
    const now = Date.now();
    const joins = (recentJoins.get(guild.id) || []).filter(j => now - j.at < RAID_WINDOW_MS);
    joins.push({ id: member.id, tag: member.user.tag, createdAt: member.user.createdTimestamp, at: now });
    recentJoins.set(guild.id, joins);
    if (joins.length < RAID_JOIN_LIMIT || now - (lastRaidAlert.get(guild.id) || 0) < RAID_ALERT_COOLDOWN_MS) return;
    lastRaidAlert.set(guild.id, now);

    const channel = await getModLogChannel(guild);
    if (!channel) return;
    const ping = staffPing(guild);
    const newCount = joins.filter(j => now - j.createdAt < NEW_ACCOUNT_MS).length;
    const shown = joins.slice(-15).map(j => `• <@${j.id}> (${escapeMarkdown(j.tag)}) · account made <t:${Math.floor(j.createdAt / 1000)}:R>${now - j.createdAt < NEW_ACCOUNT_MS ? ' 🆕' : ''}`);
    const more = joins.length > shown.length ? `\n…and ${joins.length - shown.length} more` : '';
    await channel.send({
        content: `${ping.text} 🚨 **Possible raid:** ${joins.length} people joined in the last minute.`.trim(),
        embeds: [{
            color: 0xe74c3c,
            title: '🚨 Join spike',
            description: `${shown.join('\n')}${more}\n\n${newCount} of them have accounts less than ${formatDuration(NEW_ACCOUNT_MS)} old.`,
            fields: [{ name: 'What you can do', value: '• Pause invites with the button below while you look\n• Turn up the verification level in **Server Settings → Safety Setup**\n• Kick or ban anyone who shouldn\'t be here' }],
            timestamp: new Date().toISOString()
        }],
        components: [inviteButtons(guild.id, false)],
        allowedMentions: ping.allowedMentions
    }).catch(err => console.error('Raid alert error:', err.message));
}

function inviteButtons(guildId, paused) {
    return {
        type: ComponentType.ActionRow,
        components: [paused
            ? { type: ComponentType.Button, style: ButtonStyle.Success, label: 'Resume invites', emoji: '▶️', customId: `${AUTOMOD_BUTTON_PREFIX}resume:${guildId}` }
            : { type: ComponentType.Button, style: ButtonStyle.Danger, label: 'Pause invites', emoji: '⏸️', customId: `${AUTOMOD_BUTTON_PREFIX}pause:${guildId}` }]
    };
}

// The Pause/Resume invites button on a raid alert
async function handleAutomodButton(interaction) {
    const [, action] = interaction.customId.split(':');
    if (!interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        return interaction.reply({ content: '❌ You need the **Manage Server** permission to pause or resume invites.', flags: EPHEMERAL });
    }
    const pause = action === 'pause';
    try {
        await interaction.guild.disableInvites(pause);
    } catch (err) {
        return interaction.reply({ content: `⚠️ Discord wouldn't ${pause ? 'pause' : 'resume'} invites: ${err.message}`, flags: EPHEMERAL });
    }
    await interaction.update({ components: [inviteButtons(interaction.guild.id, pause)] });
    await interaction.followUp({ content: pause ? `⏸️ <@${interaction.user.id}> paused invites. Nobody new can join until someone presses **Resume invites** (or turns them back on in Server Settings).` : `▶️ <@${interaction.user.id}> resumed invites.`, allowedMentions: { parse: [] } });
    logModAction(interaction.guild, { action: pause ? '⏸️ Invites paused' : '▶️ Invites resumed', moderator: interaction.user, color: pause ? 0xe74c3c : 0x2ecc71 });
}

client.on('messageCreate', (message) => {
    handleSpamCheck(message).catch(err => console.error('AutoMod spam check error:', err));
});
client.on('guildMemberAdd', (member) => {
    handleJoin(member).catch(err => console.error('AutoMod raid check error:', err));
});

module.exports = { AUTOMOD_BUTTON_PREFIX, automodSubcommands, handleAutomodButton, parseWords };
