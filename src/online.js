// Online announcement: when Kaleia starts up, she says hello in a channel staff pick, with a ping
const path = require('path');
const { PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { getModLogChannel } = require('./moderation');
const { pingFor, pingPermissionProblem } = require('./scheduler');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL } = require('./utils');

// ====================================================
// 👋 ONLINE ANNOUNCEMENT (/online)
// ====================================================
const ONLINE_FILE = path.join(DATA_DIR, 'online.json');
const DEFAULT_MESSAGE = '👋 **Kaleia is online!** I\'m back and ready. Type `/help` to see what I can do.';
const MAX_MESSAGE_LENGTH = 1500;
// Railway restarts Kaleia on every deploy, and a crash loop would restart her over and over. So the same server
// is greeted at most this often, no matter how many times she starts.
const ANNOUNCE_COOLDOWN_MS = 30 * 60 * 1000;

// online.json: { guildId -> { channelId, pingRoleId, message, lastAnnounced, updatedBy, updatedAt } }
const onlineData = readJsonFile(ONLINE_FILE, null) || {};
const saveOnline = () => writeJsonFile(ONLINE_FILE, onlineData);

const withNewLines = (text) => text.replace(/\\n/g, '\n');

// Posts the greeting for one server. Returns { ok }, { skipped: reason }, or { error }.
async function announce(guild, config, { now = Date.now(), ignoreCooldown = false, withPing = true } = {}) {
    if (!ignoreCooldown && config.lastAnnounced && now - config.lastAnnounced < ANNOUNCE_COOLDOWN_MS) {
        return { skipped: `I already said hello here ${Math.ceil((now - config.lastAnnounced) / 60000)} minutes ago` };
    }
    const channel = guild.channels.cache.get(config.channelId) || await guild.channels.fetch(config.channelId).catch(() => null);
    if (!channel?.isTextBased?.()) return { error: 'the channel was deleted', gone: true };
    const me = guild.members.me;
    if (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        return { error: `I can't post in <#${channel.id}>` };
    }

    // Saved before posting, so a crash right after can't make her say it twice
    if (!ignoreCooldown) {
        config.lastAnnounced = now;
        saveOnline();
    }
    const ping = withPing ? pingFor(guild, config.pingRoleId) : { text: '', allowedMentions: { parse: [] } };
    try {
        await channel.send({ content: [ping.text, config.message || DEFAULT_MESSAGE].filter(Boolean).join('\n'), allowedMentions: ping.allowedMentions });
        return { ok: true };
    } catch (err) {
        return { error: err.message };
    }
}

// Called once when Kaleia comes online
async function announceOnline() {
    for (const [guildId, config] of Object.entries(onlineData)) {
        const guild = client.guilds.cache.get(guildId);
        if (!guild) continue;
        const result = await announce(guild, config);
        if (result.ok || result.skipped) continue;
        console.error(`Online announcement for ${guild.name} failed: ${result.error}`);
        const modLog = await getModLogChannel(guild).catch(() => null);
        if (result.gone) {
            delete onlineData[guildId];
            saveOnline();
        }
        await modLog?.send({
            embeds: [{ color: 0x95a5a6, description: `👋 I couldn't post my online announcement: ${result.error}.${result.gone ? ' It\'s been turned off. Set a new channel with `/online set`.' : ' Check my permissions there.'}` }],
            allowedMentions: { parse: [] }
        }).catch(() => {});
    }
}

// --- /online ---
const onlineSubcommands = {
    async set(interaction) {
        const channel = interaction.options.getChannel('channel', true);
        const role = interaction.options.getRole('ping', true);
        const me = interaction.guild.members.me;
        if (!channel.isTextBased?.() || (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))) {
            return interaction.reply({ content: `❌ I can't post in <#${channel.id}>. Pick another channel or check my permissions there.`, flags: EPHEMERAL });
        }
        const problem = pingPermissionProblem(interaction, role);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL, allowedMentions: { parse: [] } });

        const text = interaction.options.getString('message')?.trim();
        const previous = onlineData[interaction.guildId];
        onlineData[interaction.guildId] = {
            channelId: channel.id,
            pingRoleId: role.id,
            message: text ? withNewLines(text).slice(0, MAX_MESSAGE_LENGTH) : null,
            lastAnnounced: previous?.lastAnnounced || null,
            updatedBy: interaction.user.id,
            updatedAt: Date.now()
        };
        saveOnline();
        const who = role.id === interaction.guildId ? '@everyone' : `<@&${role.id}>`;
        return interaction.reply({
            content: `👋 Done! Whenever I come online, I'll say hello in <#${channel.id}> and ping ${who}.\n` +
                `To avoid spamming people when I restart a lot (like during deploys), I only do it once every ${ANNOUNCE_COOLDOWN_MS / 60000} minutes. Use \`/online test\` to see how it looks.`,
            flags: EPHEMERAL,
            allowedMentions: { parse: [] }
        });
    },

    async test(interaction) {
        const config = onlineData[interaction.guildId];
        if (!config) return interaction.reply({ content: '👋 The online announcement isn\'t set up. Use `/online set` first.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await announce(interaction.guild, config, { ignoreCooldown: true, withPing: false });
        return interaction.editReply({ content: result.ok ? `✅ Posted a test in <#${config.channelId}> (without the ping).` : `❌ ${result.error}`, allowedMentions: { parse: [] } });
    },

    async status(interaction) {
        const config = onlineData[interaction.guildId];
        if (!config) return interaction.reply({ content: '👋 The online announcement is off. Turn it on with `/online set`.', flags: EPHEMERAL });
        const who = config.pingRoleId === interaction.guildId ? '@everyone' : `<@&${config.pingRoleId}>`;
        const last = config.lastAnnounced ? `<t:${Math.floor(config.lastAnnounced / 1000)}:R>` : 'never';
        return interaction.reply({
            content: `👋 **Online announcement is on**\nChannel: <#${config.channelId}>\nPings: ${who}\nLast said hello: ${last}\nMessage:\n>>> ${config.message || DEFAULT_MESSAGE}`,
            flags: EPHEMERAL,
            allowedMentions: { parse: [] }
        });
    },

    async off(interaction) {
        if (!onlineData[interaction.guildId]) return interaction.reply({ content: '👋 The online announcement is already off.', flags: EPHEMERAL });
        delete onlineData[interaction.guildId];
        saveOnline();
        return interaction.reply({ content: '🔕 Okay, I won\'t announce myself when I come online anymore.', flags: EPHEMERAL });
    }
};

module.exports = { ANNOUNCE_COOLDOWN_MS, DEFAULT_MESSAGE, announceOnline, onlineSubcommands };
