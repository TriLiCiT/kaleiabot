// Suggestions: members post ideas, everyone votes with buttons, staff approve / deny / consider them
const path = require('path');
const { ButtonStyle, ChannelType, ComponentType, PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, checkCooldown } = require('./utils');

// ====================================================
// 💡 SUGGESTIONS
// ====================================================
// /suggest posts the idea in #suggestions with 👍 / 👎 vote buttons and opens a discussion thread on it.
// Staff use /suggestion approve | deny | consider <number> [reason]. The author gets a DM about the decision.
// Approved and denied suggestions lock their vote buttons. Everything is saved to suggestions.json.
const SUGGESTIONS_FILE = path.join(DATA_DIR, 'suggestions.json');
const SUGGESTIONS_CHANNEL_NAME = 'suggestions';     // created automatically if missing (members can't chat in it, only vote and discuss in threads)
const SUGGESTION_COOLDOWN_MS = 5 * 60 * 1000;       // one suggestion per person every 5 minutes
const SUGGESTION_MIN_LENGTH = 10;
const SUGGESTION_MAX_LENGTH = 1000;
const SUGGESTION_THREADS = true;                    // open a discussion thread on every suggestion
const SUGGESTION_BUTTON_PREFIX = 'suggest:';

const STATUSES = {
    open: { label: '🗳️ Open for voting', color: 0x3498db },
    considering: { label: '🤔 Under consideration', color: 0xf1c40f },
    approved: { label: '✅ Approved', color: 0x2ecc71 },
    denied: { label: '❌ Denied', color: 0xe74c3c }
};

// suggestions.json: { counters: { guildId -> last number }, items: { guildId -> { number -> suggestion } } }
// suggestion = { number, authorId, text, channelId, messageId, up: [userIds], down: [userIds], status, reviewedBy, reason, createdAt }
const suggestionData = readJsonFile(SUGGESTIONS_FILE, null) || { counters: {}, items: {} };
const saveSuggestions = () => writeJsonFile(SUGGESTIONS_FILE, suggestionData);
const suggestionCooldowns = new Map(); // userId -> timestamp

const getSuggestion = (guildId, number) => suggestionData.items[guildId]?.[number] || null;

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

// A vote button was clicked: toggle the vote, or move it to the other side
async function handleSuggestionButton(interaction) {
    const [, vote, guildId, number] = interaction.customId.split(':');
    const s = getSuggestion(guildId, number);
    if (!s) return interaction.reply({ content: '⚠️ I can\'t find that suggestion anymore.', flags: EPHEMERAL });
    if (s.status === 'approved' || s.status === 'denied') return interaction.reply({ content: '🔒 Voting on this suggestion is closed.', flags: EPHEMERAL });

    const userId = interaction.user.id;
    const mine = vote === 'up' ? s.up : s.down;
    const other = vote === 'up' ? s.down : s.up;
    let note;
    if (mine.includes(userId)) {
        mine.splice(mine.indexOf(userId), 1);
        note = '🗑️ Vote removed.';
    } else {
        if (other.includes(userId)) other.splice(other.indexOf(userId), 1);
        mine.push(userId);
        note = vote === 'up' ? '👍 Voted for this suggestion.' : '👎 Voted against this suggestion.';
    }
    saveSuggestions();

    // Update the counts on the buttons right away, then confirm privately
    await interaction.update({ components: suggestionButtons(guildId, s) });
    await interaction.followUp({ content: note, flags: EPHEMERAL }).catch(() => {});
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

module.exports = { SUGGESTION_BUTTON_PREFIX, createSuggestion, handleSuggestionButton, reviewSuggestion };
