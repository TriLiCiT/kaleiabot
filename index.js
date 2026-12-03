// Kaleia: entry point. Loads settings, wires up the features in src/, and logs in.
// Each feature lives in its own file under src/ (see the README's "Project layout" section).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') }); // load .env before anything reads process.env

const { startBirthdayLoop } = require('./src/birthdays');
const { client } = require('./src/client');
const { registerSlashCommands } = require('./src/commands/slash');
const { startReminderLoop } = require('./src/reminders');
require('./src/commands/prefix'); // registers the ! command / DM listener

// --- GLOBAL ERROR HANDLERS ---
// Keeps one bad promise/command from taking the whole bot down
process.on('unhandledRejection', (error) => {
    console.error('Unhandled promise rejection:', error);
});
process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
});
client.on('error', (error) => {
    console.error('Discord client error:', error);
});

// Bot Ready Event
client.once('clientReady', async () => {
    console.log(`🤖 Bot logged in as ${client.user.tag}!`);
    await registerSlashCommands();
    startReminderLoop();
    startBirthdayLoop();
});

// --- EVENT: PRIVATE WELCOME DM FOR NEW MEMBERS ---
client.on('guildMemberAdd', async (member) => {
    try {
        const welcomeEmbed = {
            color: 0x3498db,
            title: `👋 Welcome to ${member.guild.name}, ${member.user.username}!`,
            description: `We're thrilled to have you here! Here is a quick guide on how to interact with me:\n\n` +
                `• **Need Help or Support?** Simply DM me directly, and our server staff will assist you.\n` +
                `• **Check Commands:** Type \`!about\` or \`!help\` in the server.\n` +
                `• **Check Progression:** DM me \`!rank\` or \`!balance\` anytime to check your stats privately.`,
            footer: { text: 'Kaleia Support Assistant' }
        };
        await member.send({ embeds: [welcomeEmbed] });
    } catch (err) {
        console.log(`Could not send welcome DM to ${member.user.tag} (DMs disabled).`);
    }
});

// Login Bot
client.login(process.env.DISCORD_TOKEN).catch((err) => {
    console.error('❌ Discord login failed. Check DISCORD_TOKEN:', err.message);
    process.exit(1);
});
