// Auto-responders: Kaleia replies when someone says a trigger word or phrase
const crypto = require('crypto');
const path = require('path');
const { ComponentType, TextInputStyle, escapeMarkdown } = require('discord.js');
const { isAnswerThread } = require('./answers');
const { client } = require('./client');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, splitMessage } = require('./utils');

// ====================================================
// 💬 AUTO-RESPONDERS
// ====================================================
// Staff add triggers with /autoresponder add. When a message matches, Kaleia replies (without pinging anyone).
// Each responder waits AUTORESPONDER_COOLDOWN_MS per channel before it can fire again, so it can't be spammed.
const AUTORESPONDERS_FILE = path.join(DATA_DIR, 'autoresponders.json');
const AUTORESPONDER_COOLDOWN_MS = 30 * 1000;
const MAX_AUTORESPONDERS_PER_SERVER = 50;
const AUTORESPONDER_MODAL_PREFIX = 'autoresponder:';
const MODAL_EXPIRY_MS = 15 * 60 * 1000;
const MATCH_CHOICES = [
    { name: 'Contains the word or phrase (default)', value: 'contains' },
    { name: 'Is exactly the message', value: 'exact' },
    { name: 'Starts the message', value: 'starts' }
];
const MATCH_LABELS = { contains: 'contains', exact: 'is exactly', starts: 'starts with' };

// autoresponders.json: { counters: { guildId -> last id }, items: { guildId -> { id -> responder } } }
// responder = { id, trigger, reply, match, channelId, uses, createdBy, createdAt }
const responderData = readJsonFile(AUTORESPONDERS_FILE, null) || { counters: {}, items: {} };
const saveResponders = () => writeJsonFile(AUTORESPONDERS_FILE, responderData);
const cooldowns = new Map();       // "responderId:guildId:channelId" -> last reply time
const pendingReplies = new Map();  // modal token -> { guildId, draft, expires }

const cleanText = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Does `content` set off this responder? Words count as whole words: "hi" matches "hi there!" but not "this".
function matches(responder, content) {
    const text = cleanText(content);
    const trigger = cleanText(responder.trigger);
    if (!text || !trigger) return false;
    if (responder.match === 'exact') return text.replace(/[\s!?.,~]+$/u, '') === trigger.replace(/[\s!?.,~]+$/u, '');
    const edge = '[\\p{L}\\p{N}_]';
    const pattern = escapeRegex(trigger);
    const before = /^[\p{L}\p{N}_]/u.test(trigger) ? `(?<!${edge})` : '';
    const after = /[\p{L}\p{N}_]$/u.test(trigger) ? `(?!${edge})` : '';
    const regex = new RegExp(responder.match === 'starts' ? `^${pattern}${after}` : `${before}${pattern}${after}`, 'u');
    return regex.test(text);
}

function fillReply(template, message) {
    return template
        .replace(/\{user\}/g, `<@${message.author.id}>`)
        .replace(/\{server\}/g, escapeMarkdown(message.guild.name))
        .replace(/\{channel\}/g, `<#${message.channelId}>`);
}

async function handleMessage(message) {
    if (!message.guild || message.author.bot || message.webhookId) return;
    const responders = Object.values(responderData.items[message.guild.id] || {});
    if (!responders.length) return;
    // Leave messages meant for Kaleia's AI, commands, and answer threads alone
    if (message.content.startsWith('!') || isAnswerThread(message.channelId)) return;
    if (message.mentions.has(client.user, { ignoreEveryone: true, ignoreRoles: true })) return;

    // Most specific first: exact, then starts, then the longest trigger
    const order = { exact: 0, starts: 1, contains: 2 };
    const candidates = responders
        .filter(r => !r.channelId || r.channelId === message.channelId || r.channelId === message.channel.parentId)
        .sort((a, b) => order[a.match] - order[b.match] || b.trigger.length - a.trigger.length);
    const responder = candidates.find(r => matches(r, message.content));
    if (!responder) return;

    const key = `${responder.id}:${message.guild.id}:${message.channelId}`;
    const now = Date.now();
    if (now - (cooldowns.get(key) || 0) < AUTORESPONDER_COOLDOWN_MS) return;
    cooldowns.set(key, now);

    const content = splitMessage(fillReply(responder.reply, message))[0];
    const pingsUser = responder.reply.includes('{user}');
    await message.reply({ content, allowedMentions: { parse: [], users: pingsUser ? [message.author.id] : [], repliedUser: false } });
    responder.uses = (responder.uses || 0) + 1;
    saveResponders();
}

setInterval(() => {
    const now = Date.now();
    for (const [key, at] of cooldowns) if (now - at > AUTORESPONDER_COOLDOWN_MS) cooldowns.delete(key);
}, 10 * 60 * 1000).unref();

client.on('messageCreate', (message) => {
    handleMessage(message).catch(err => console.error('Auto-responder error:', err.message));
});

// --- /autoresponder ---
const withNewLines = (text) => text.replace(/\\n/g, '\n').trim();

function saveNewResponder(guildId, draft) {
    const id = (responderData.counters[guildId] || 0) + 1;
    responderData.counters[guildId] = id;
    const responder = { id, uses: 0, createdAt: Date.now(), ...draft };
    (responderData.items[guildId] ||= {})[id] = responder;
    saveResponders();
    return responder;
}

function describe(r) {
    return `**#${r.id}** When a message ${MATCH_LABELS[r.match]} \`${r.trigger.replace(/`/g, 'ˋ')}\`${r.channelId ? ` in <#${r.channelId}>` : ''}`;
}

function confirmation(r) {
    const preview = r.reply.replace(/\s+/g, ' ').slice(0, 150);
    return `💬 Auto-responder ${describe(r)}, I'll reply:\n> ${preview}${r.reply.length > 150 ? '…' : ''}\nRemove it with \`/autoresponder remove id:${r.id}\`.`;
}

const autoresponderSubcommands = {
    async add(interaction) {
        const guildId = interaction.guildId;
        if (Object.keys(responderData.items[guildId] || {}).length >= MAX_AUTORESPONDERS_PER_SERVER) {
            return interaction.reply({ content: `💬 This server already has ${MAX_AUTORESPONDERS_PER_SERVER} auto-responders. Remove one first with \`/autoresponder remove\`.`, flags: EPHEMERAL });
        }
        const trigger = cleanText(interaction.options.getString('trigger', true));
        if (!trigger) return interaction.reply({ content: '💬 The trigger can\'t be empty.', flags: EPHEMERAL });
        const match = interaction.options.getString('match') || 'contains';
        const channelId = interaction.options.getChannel('channel')?.id || null;
        const duplicate = Object.values(responderData.items[guildId] || {}).find(r => r.trigger === trigger && r.match === match && r.channelId === channelId);
        if (duplicate) return interaction.reply({ content: `💬 There's already an auto-responder for that (**#${duplicate.id}**). Remove it first to change its reply.`, flags: EPHEMERAL });

        const draft = { trigger, match, channelId, createdBy: interaction.user.id };
        const reply = interaction.options.getString('reply');
        if (!reply) return showReplyBox(interaction, draft);
        const responder = saveNewResponder(guildId, { ...draft, reply: withNewLines(reply) });
        return interaction.reply({ content: confirmation(responder), flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    async list(interaction) {
        const responders = Object.values(responderData.items[interaction.guildId] || {});
        if (!responders.length) return interaction.reply({ content: '💬 No auto-responders yet. Add one with `/autoresponder add`.', flags: EPHEMERAL });
        const lines = responders.map(r => `${describe(r)} → ${r.reply.replace(/\s+/g, ' ').slice(0, 80)}${r.reply.length > 80 ? '…' : ''} *(used ${r.uses || 0}×)*`);
        const chunks = splitMessage(`💬 **Auto-responders** (${responders.length})\n${lines.join('\n')}`);
        await interaction.reply({ content: chunks[0], flags: EPHEMERAL, allowedMentions: { parse: [] } });
        for (const chunk of chunks.slice(1)) await interaction.followUp({ content: chunk, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    async remove(interaction) {
        const responder = responderData.items[interaction.guildId]?.[interaction.options.getInteger('id', true)];
        if (!responder) return interaction.reply({ content: '❌ There\'s no auto-responder with that number. Check `/autoresponder list`.', flags: EPHEMERAL });
        delete responderData.items[interaction.guildId][responder.id];
        saveResponders();
        return interaction.reply({ content: `🗑️ Removed auto-responder ${describe(responder)}.`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
};

function showReplyBox(interaction, draft) {
    const now = Date.now();
    for (const [token, pending] of pendingReplies) if (pending.expires < now) pendingReplies.delete(token);
    const token = crypto.randomBytes(8).toString('hex');
    pendingReplies.set(token, { guildId: interaction.guildId, draft, expires: now + MODAL_EXPIRY_MS });
    return interaction.showModal({
        customId: `${AUTORESPONDER_MODAL_PREFIX}${token}`,
        title: 'Auto-responder reply',
        components: [{
            type: ComponentType.ActionRow,
            components: [{
                type: ComponentType.TextInput,
                customId: 'reply',
                label: `Reply to "${draft.trigger}"`.slice(0, 45),
                style: TextInputStyle.Paragraph,
                maxLength: 1900,
                required: true,
                placeholder: 'Use {user}, {server}, or {channel} to fill those in.'
            }]
        }]
    });
}

async function handleAutoresponderModal(interaction) {
    const token = interaction.customId.slice(AUTORESPONDER_MODAL_PREFIX.length);
    const pending = pendingReplies.get(token);
    pendingReplies.delete(token);
    if (!pending || pending.expires < Date.now()) {
        return interaction.reply({ content: '⌛ That box expired. Run `/autoresponder add` again.', flags: EPHEMERAL });
    }
    const reply = interaction.fields.getTextInputValue('reply').trim();
    if (!reply) return interaction.reply({ content: '💬 The reply can\'t be empty.', flags: EPHEMERAL });
    const responder = saveNewResponder(pending.guildId, { ...pending.draft, reply });
    return interaction.reply({ content: confirmation(responder), flags: EPHEMERAL, allowedMentions: { parse: [] } });
}

module.exports = { AUTORESPONDER_MODAL_PREFIX, MATCH_CHOICES, autoresponderSubcommands, handleAutoresponderModal, matches };
