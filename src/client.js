// The Discord client (intents, partials, safe default mentions). Every file shares this one client.
const { Client, GatewayIntentBits, Partials } = require('discord.js');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.DirectMessageReactions,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildBans,
        GatewayIntentBits.GuildModeration,
    ],
    partials: [
        Partials.Channel,
        Partials.Message,
        Partials.User,
        Partials.Reaction
    ],
    // Safe default for EVERY message the bot sends: only user pings work, never @everyone/@here/roles.
    // Commands that need more (like /say for staff with Mention Everyone) pass their own allowedMentions.
    allowedMentions: { parse: ['users'], repliedUser: true }
});

module.exports = { client };
