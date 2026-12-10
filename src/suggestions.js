// Suggestions: members post ideas, everyone votes with buttons, staff approve / deny / consider them
const path = require('path');
const { ButtonStyle, ChannelType, ComponentType, PermissionFlagsBits, escapeMarkdown } = require('discord.js');
const { client } = require('./client');
const { getModLogChannel } = require('./moderation');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, checkCooldown } = require('./utils');

// ====================================================
// 💡 SUGGESTIONS
// ====================================================
// /suggest posts the idea in #suggestions with 👍 / 👎 vote buttons and opens a discussion thread on it.
// Staff use /suggestion approve | deny | consider <number> [reason]. The author gets a DM about the decision.
// Every vote is logged in #kaleia-modlog (who, which way, the new totals), and the author gets a DM about new votes.
// Staff can list everyone who voted with /suggestion votes <number>.
// Approved and denied suggestions lock their vote buttons. Everything is saved to suggestions.json.
const SUGGESTIONS_FILE = path.join(DATA_DIR, 'suggestions.json');
const SUGGESTIONS_CHANNEL_NAME = 'suggestions';     // created automatically if missing (members can't chat in it, only vote and discuss in threads)
const SUGGESTION_COOLDOWN_MS = 5 * 60 * 1000;       // one suggestion per person every 5 minutes
const SUGGESTION_MIN_LENGTH = 10;
const SUGGESTION_MAX_LENGTH = 1000;
const SUGGESTION_THREADS = true;                    // open a discussion thread on every suggestion
const SUGGESTION_BUTTON_PREFIX = 'suggest:';

// --- Vote log and vote DMs ---
const SUGGESTION_LOG_VOTES = true;                  // post every vote (who, 👍 / 👎, new totals) in #kaleia-modlog
const SUGGESTION_NOTIFY_AUTHOR = true;              // DM the author when people vote on their suggestion (never for their own votes)
const SUGGESTION_NOTIFY_NAMES = true;               // name the voters in that DM (false = only how many new votes)
const SUGGESTION_NOTIFY_DELAY_MS = 60 * 1000;       // collect votes for 1 minute, then send ONE DM covering all of them (0 = a DM per vote)
const SUGGESTION_VOTE_COOLDOWN_MS = 3 * 1000;       // per person, per suggestion: ignore clicks faster than this (stops log and DM spam)

const STATUSES = {
    open: { label: '🗳️ Open for voting', color: 0x3498db },
    considering: { label: '🤔 Under consideration', color: 0xf1c40f },
    approved: { label: '✅ Approved', color: 0x2ecc71 },
    denied: { label: '❌ Denied', color: 0xe74c3c }
};

// Shown under every vote confirmation (and in /help), so voters know their vote isn't anonymous
const VOTES_VISIBLE_TO = SUGGESTION_NOTIFY_AUTHOR && SUGGESTION_NOTIFY_NAMES ? 'Staff and the author' : 'Staff';
const VOTE_PRIVACY_NOTE = `-# ${VOTES_VISIBLE_TO} can see who voted.`;

// suggestions.json: { counters: { guildId -> last number }, items: { guildId -> { number -> suggestion } } }
// suggestion = { number, authorId, text, channelId, messageId, up: [userIds], down: [userIds], status, reviewedBy, reason, createdAt }
const suggestionData = readJsonFile(SUGGESTIONS_FILE, null) || { counters: {}, items: {} };
const saveSuggestions = () => writeJsonFile(SUGGESTIONS_FILE, suggestionData);
const suggestionCooldowns = new Map(); // userId -> timestamp
const voteCooldowns = new Map();       // "userId:guildId:number" -> timestamp of their last vote click

const getSuggestion = (guildId, number) => suggestionData.items[guildId]?.[number] || null;
const suggestionLink = (guildId, s) => `https://discord.com/channels/${guildId}/${s.channelId}/${s.messageId}`;
const voteTotals = (s) => `👍 ${s.up.length} · 👎 ${s.down.length}`;

// One-line preview of a suggestion's text
function snippet(text, max) {
    const flat = text.replace(/\s+/g, ' ').trim();
    return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// "a, b, c", cut short with "…and N more" so it never goes past `max` characters
function joinLimited(items, max) {
    let out = '';
    for (let i = 0; i < items.length; i++) {
        const next = `${out ? ', ' : ''}${items[i]}`;
        if (out.length + next.length > max - 20) return `${out}${out ? ', ' : ''}…and ${items.length - i} more`;
        out += next;
    }
    return out;
}

// Finds #suggestions, or creates it: everyone can read and vote, only Kaleia posts (discussion happens in threads)
const suggestionChannelCreating = new Map();
async function getSuggestionsChannel(guild) {
    const existing = guild.channels.cache.find(c => c.name === SUGGESTIONS_CHANNEL_NAME && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type));
    if (existing) return existing;
    if (!suggestionChannelCreating.has(guild.id)) {
        const creating = guild.channels.create({
            name: SUGGESTIONS_CHANNEL_NAME,
            type: ChannelType.GuildText,
            topic: 'Share ideas with /suggest and vote with the buttons. Discuss each idea in its thread.',
            permissionOverwrites: [
                { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessagesInThreads], deny: [PermissionFlagsBits.SendMessages] },
                { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads] }
            ],
            reason: 'Kaleia suggestions channel'
        }).catch((err) => {
            console.error('Could not create #suggestions:', err.message);
            return null;
        }).finally(() => suggestionChannelCreating.delete(guild.id));
        suggestionChannelCreating.set(guild.id, creating);
    }
    return suggestionChannelCreating.get(guild.id);
}

function suggestionEmbed(s, author) {
    const status = STATUSES[s.status] || STATUSES.open;
    const fields = [{ name: 'Status', value: status.label, inline: true }];
    if (s.reviewedBy) fields.push({ name: 'Staff response', value: `<@${s.reviewedBy}>${s.reason ? `: ${s.reason}` : ''}`.slice(0, 1024) });
    return {
        color: status.color,
        title: `💡 Suggestion #${s.number}`,
        author: { name: author?.displayName || author?.username || 'A member', ...(author?.displayAvatarURL ? { icon_url: author.displayAvatarURL({ size: 64 }) } : {}) },
        description: s.text,
        fields,
        footer: { text: s.status === 'approved' || s.status === 'denied' ? 'Voting is closed' : 'Vote with the buttons below · discuss in the thread' },
        timestamp: new Date(s.createdAt).toISOString()
    };
}

function suggestionButtons(guildId, s) {
    const closed = s.status === 'approved' || s.status === 'denied';
    const id = (vote) => `${SUGGESTION_BUTTON_PREFIX}${vote}:${guildId}:${s.number}`;
    return [{
        type: ComponentType.ActionRow,
        components: [
            { type: ComponentType.Button, style: ButtonStyle.Success, custom_id: id('up'), label: String(s.up.length), emoji: { name: '👍' }, disabled: closed },
            { type: ComponentType.Button, style: ButtonStyle.Danger, custom_id: id('down'), label: String(s.down.length), emoji: { name: '👎' }, disabled: closed }
        ]
    }];
}

// Posts a new suggestion. Returns { text } or { error }.
async function createSuggestion(member, text) {
    text = (text || '').trim();
    if (text.length < SUGGESTION_MIN_LENGTH) return { error: `💡 Give a bit more detail (at least ${SUGGESTION_MIN_LENGTH} characters).` };
    if (text.length > SUGGESTION_MAX_LENGTH) return { error: `💡 Keep it under ${SUGGESTION_MAX_LENGTH} characters.` };
    const waitSecs = checkCooldown(suggestionCooldowns, member.id, SUGGESTION_COOLDOWN_MS);
    if (waitSecs) return { error: `⏳ You can post another suggestion in ${Math.ceil(waitSecs / 60)} minute(s).` };

    const guild = member.guild;
    const channel = await getSuggestionsChannel(guild);
    if (!channel) {
        suggestionCooldowns.delete(member.id);
        return { error: `❌ I couldn't find or create #${SUGGESTIONS_CHANNEL_NAME}. Ask staff to create it (I need to be able to post there).` };
    }

    const number = (suggestionData.counters[guild.id] || 0) + 1;
    const s = { number, authorId: member.id, text, channelId: channel.id, messageId: null, up: [], down: [], status: 'open', reviewedBy: null, reason: null, createdAt: Date.now() };

    let posted;
    try {
        posted = await channel.send({ embeds: [suggestionEmbed(s, member)], components: suggestionButtons(guild.id, s), allowedMentions: { parse: [] } });
    } catch (err) {
        console.error('Suggestion post error:', err);
        suggestionCooldowns.delete(member.id);
        return { error: `⚠️ I couldn't post in <#${channel.id}>. Check my permissions there.` };
    }

    s.messageId = posted.id;
    suggestionData.counters[guild.id] = number;
    (suggestionData.items[guild.id] ||= {})[number] = s;
    saveSuggestions();

    if (SUGGESTION_THREADS) {
        await posted.startThread({ name: `💬 Suggestion #${number}`, autoArchiveDuration: 10080, reason: 'Suggestion discussion' }).catch(err => console.error('Could not open suggestion thread:', err.message));
    }
    return { text: `💡 Suggestion **#${number}** posted: ${posted.url}` };
}

// Re-draws a suggestion's message after votes or a review
async function refreshSuggestionMessage(guildId, s) {
    const channel = await client.channels.fetch(s.channelId).catch(() => null);
    const msg = await channel?.messages?.fetch(s.messageId).catch(() => null);
    if (!msg) return false;
    const author = await channel.guild.members.fetch(s.authorId).catch(() => null) || await client.users.fetch(s.authorId).catch(() => null);
    await msg.edit({ embeds: [suggestionEmbed(s, author)], components: suggestionButtons(guildId, s) });
    return true;
}

// A vote button was clicked: add the vote, move it to the other side, or take it back (same button twice)
async function handleSuggestionButton(interaction) {
    const [, vote, guildId, number] = interaction.customId.split(':');
    const s = getSuggestion(guildId, number);
    if (!s) return interaction.reply({ content: '⚠️ I can\'t find that suggestion anymore.', flags: EPHEMERAL });
    if (s.status === 'approved' || s.status === 'denied') return interaction.reply({ content: '🔒 Voting on this suggestion is closed.', flags: EPHEMERAL });

    const voter = interaction.user;
    if (checkCooldown(voteCooldowns, `${voter.id}:${guildId}:${number}`, SUGGESTION_VOTE_COOLDOWN_MS)) {
        return interaction.reply({ content: '⏳ Easy there! Give it a few seconds before changing your vote again.', flags: EPHEMERAL });
    }

    const mine = vote === 'up' ? s.up : s.down;
    const other = vote === 'up' ? s.down : s.up;
    let action; // added | switched | removed
    if (mine.includes(voter.id)) {
        mine.splice(mine.indexOf(voter.id), 1);
        action = 'removed';
    } else {
        action = other.includes(voter.id) ? 'switched' : 'added';
        if (action === 'switched') other.splice(other.indexOf(voter.id), 1);
        mine.push(voter.id);
    }
    saveSuggestions();
    const totals = voteTotals(s); // captured now, before anyone else's vote can change it

    const emoji = vote === 'up' ? '👍' : '👎';
    const note = {
        added: `${emoji} You voted **${vote === 'up' ? 'for' : 'against'}** suggestion #${s.number}.`,
        switched: `🔄 You changed your vote on suggestion #${s.number} to ${emoji}.`,
        removed: `🗑️ You took back your vote on suggestion #${s.number}.`
    }[action];

    // Update the counts on the buttons right away, then confirm privately
    await interaction.update({ components: suggestionButtons(guildId, s) });
    await interaction.followUp({ content: `${note} (${totals})\n${VOTE_PRIVACY_NOTE}`, flags: EPHEMERAL }).catch(() => {});

    // Log the vote and queue the author's DM. Neither can break voting if something goes wrong.
    const guild = interaction.guild || client.guilds.cache.get(guildId);
    if (!guild) return;
    logVote(guild, s, voter, emoji, action, totals);
    if (action !== 'removed') queueAuthorNotice(guild, s, voter.id);
}

// Posts one vote to the mod log. Never throws, so a logging problem can't break voting.
async function logVote(guild, s, voter, emoji, action, totals) {
    if (!SUGGESTION_LOG_VOTES) return;
    try {
        const channel = await getModLogChannel(guild);
        if (!channel) return;
        const did = { added: `voted ${emoji}`, switched: `changed their vote to ${emoji}`, removed: `took back their ${emoji} vote` }[action];
        await channel.send({
            embeds: [{
                color: action === 'removed' ? 0x95a5a6 : emoji === '👍' ? 0x2ecc71 : 0xe74c3c,
                description: `🗳️ ${voter} (\`${voter.tag}\`) ${did} on [Suggestion #${s.number}](${suggestionLink(guild.id, s)})\n> ${snippet(s.text, 150)}`,
                footer: { text: `Now ${totals} · User ID ${voter.id}` },
                timestamp: new Date().toISOString()
            }],
            allowedMentions: { parse: [] }
        });
    } catch (err) {
        console.error('Suggestion vote log error:', err.message);
    }
}

// --- Vote DMs to the author ---
// Votes are collected for SUGGESTION_NOTIFY_DELAY_MS, then the author gets one DM covering all of them,
// so a busy suggestion doesn't flood their DMs. Pending DMs live in memory, so a restart skips them.
const pendingNotices = new Map(); // "guildId:number" -> Set of voter IDs since the last DM

function queueAuthorNotice(guild, s, voterId) {
    if (!SUGGESTION_NOTIFY_AUTHOR || voterId === s.authorId) return;
    const key = `${guild.id}:${s.number}`;
    if (!pendingNotices.has(key)) {
        pendingNotices.set(key, new Set());
        setTimeout(() => {
            sendAuthorNotice(guild, s.number, key).catch(err => console.error('Suggestion vote DM error:', err.message));
        }, SUGGESTION_NOTIFY_DELAY_MS);
    }
    pendingNotices.get(key).add(voterId);
}

async function sendAuthorNotice(guild, number, key) {
    const voterIds = [...(pendingNotices.get(key) || [])];
    pendingNotices.delete(key);
    const s = getSuggestion(guild.id, number);
    if (!s) return;
    // Only report votes that still stand: someone who voted and then took it back is left out
    const ups = voterIds.filter(id => s.up.includes(id));
    const downs = voterIds.filter(id => s.down.includes(id));
    if (!ups.length && !downs.length) return;

    const author = await client.users.fetch(s.authorId).catch(() => null);
    if (!author) return;
    const count = ups.length + downs.length;
    const lines = [`🗳️ ${count === 1 ? 'New vote' : `${count} new votes`} on your suggestion **#${s.number}** in **${guild.name}**:`];
    if (SUGGESTION_NOTIFY_NAMES) {
        if (ups.length) lines.push(`👍 **For:** ${joinLimited(await displayNames(guild, ups), 700)}`);
        if (downs.length) lines.push(`👎 **Against:** ${joinLimited(await displayNames(guild, downs), 700)}`);
    } else {
        lines.push([ups.length ? `👍 +${ups.length}` : null, downs.length ? `👎 +${downs.length}` : null].filter(Boolean).join(' · '));
    }
    lines.push(`**Totals:** ${voteTotals(s)}`, `> ${snippet(s.text, 200)}`, suggestionLink(guild.id, s));
    await author.send({ content: lines.join('\n'), allowedMentions: { parse: [] } }).catch(() => {}); // DMs closed: skip quietly
}

// Server display names for a list of user IDs (a <@id> mention in a DM often shows up as "@unknown-user")
async function displayNames(guild, ids) {
    const names = [];
    for (const id of ids) {
        const member = guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null);
        const user = member ? null : await client.users.fetch(id).catch(() => null);
        names.push(escapeMarkdown(member?.displayName || user?.username || 'a former member'));
    }
    return names;
}

// Everyone who voted on a suggestion (/suggestion votes, staff only). Returns { embed } or { error }.
function suggestionVotes(guild, number) {
    const s = getSuggestion(guild.id, number);
    if (!s) return { error: `❌ There's no suggestion #${number}.` };
    const status = STATUSES[s.status] || STATUSES.open;
    const list = (ids) => ids.length ? joinLimited(ids.map(id => `<@${id}>`), 1024) : '*Nobody yet*';
    return {
        embed: {
            color: status.color,
            title: `🗳️ Votes on Suggestion #${s.number}`,
            url: suggestionLink(guild.id, s),
            description: `> ${snippet(s.text, 200)}\n**By** <@${s.authorId}> · ${status.label}`,
            fields: [
                { name: `👍 For (${s.up.length})`, value: list(s.up) },
                { name: `👎 Against (${s.down.length})`, value: list(s.down) }
            ],
            ...(SUGGESTION_LOG_VOTES ? { footer: { text: 'Each vote, with the time it was cast, is also in the mod log' } } : {})
        }
    };
}

// Staff decision. status = approved | denied | considering. Returns { text } or { error }.
async function reviewSuggestion(staffUser, guild, number, status, reason) {
    const s = getSuggestion(guild.id, number);
    if (!s) return { error: `❌ There's no suggestion #${number}.` };
    s.status = status;
    s.reviewedBy = staffUser.id;
    s.reason = (reason || '').trim().slice(0, 500) || null;
    saveSuggestions();

    const updated = await refreshSuggestionMessage(guild.id, s);
    const label = STATUSES[status].label;
    const author = await client.users.fetch(s.authorId).catch(() => null);
    const dmSent = await author?.send(`💡 Your suggestion **#${number}** in **${guild.name}** is now **${label}**.${s.reason ? `\n**Staff note:** ${s.reason}` : ''}\n> ${s.text.slice(0, 300).replace(/\n/g, ' ')}`).then(() => true).catch(() => false);
    return { text: `${label}: suggestion **#${number}**.${updated ? '' : ' (I couldn\'t find its message to update, but the status is saved.)'}${dmSent ? '' : '\n-# I couldn\'t DM the author.'}` };
}

module.exports = { SUGGESTION_BUTTON_PREFIX, SUGGESTION_NOTIFY_AUTHOR, VOTES_VISIBLE_TO, createSuggestion, handleSuggestionButton, reviewSuggestion, suggestionVotes };
