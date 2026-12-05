// Welcomes new members: a private DM first, or a post in #welcome if their DMs are closed.
// Bots and apps are skipped.
const { PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');

const WELCOME_CHANNEL_NAME = 'welcome'; // falls back to the server's system channel if this doesn't exist
const DM_CLOSED_ERROR = 50007;          // Discord's "Cannot send messages to this user"

function buildWelcomeEmbed(member) {
    return {
        color: 0x3498db,
        title: `👋 Welcome to ${member.guild.name}, ${member.user.username}!`,
        description: `We're thrilled to have you here! Here is a quick guide on how to interact with me:\n\n` +
            `• **Need Help or Support?** Simply DM me directly, and our server staff will assist you.\n` +
            `• **Check Commands:** Type \`/help\` or \`!help\` in the server.\n` +
            `• **Check Progression:** DM me \`!rank\` or \`!balance\` anytime to check your stats privately.`,
        footer: { text: 'Kaleia Support Assistant' }
    };
}

// #welcome if Kaleia can post there, otherwise the system channel, otherwise null
function welcomeChannelFor(guild) {
    const canSend = (c) => c?.isTextBased() && c.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);
    const named = guild.channels.cache.find(c => c.name === WELCOME_CHANNEL_NAME && canSend(c));
    if (named) return named;
    return canSend(guild.systemChannel) ? guild.systemChannel : null;
}

async function welcomeMember(member) {
    if (member.user.bot) return; // bots and apps don't need a welcome

    const welcomeEmbed = buildWelcomeEmbed(member);
    try {
        await member.send({ embeds: [welcomeEmbed] });
        return;
    } catch (err) {
        if (err.code !== DM_CLOSED_ERROR) console.error(`Welcome DM error for ${member.user.tag}:`, err);
    }

    // DMs closed: welcome them in a channel instead
    const channel = welcomeChannelFor(member.guild);
    if (!channel) {
        console.log(`Could not welcome ${member.user.tag}: DMs closed and no #${WELCOME_CHANNEL_NAME} or system channel to post in.`);
        return;
    }
    await channel.send({
        content: `${member}`,
        embeds: [{ ...welcomeEmbed, footer: { text: 'Your DMs are closed, so I welcomed you here instead!' } }],
        allowedMentions: { users: [member.id] }
    }).catch((err) => console.error(`Welcome post failed for ${member.user.tag}:`, err.message));
}

client.on('guildMemberAdd', (member) => {
    welcomeMember(member).catch((err) => console.error('Welcome error:', err));
});

module.exports = { welcomeMember, WELCOME_CHANNEL_NAME };
