// Kaleia: entry point. Loads settings, wires up the features in src/, and logs in.
// Each feature lives in its own file under src/ (see the README's "Project layout" section).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') }); // load .env before anything reads process.env

const { startBirthdayLoop } = require('./src/birthdays');
const { client } = require('./src/client');
const { registerSlashCommands } = require('./src/commands/slash');
const { startFeedLoop } = require('./src/feeds');
const { startFamilySiteLoop } = require('./src/familySite');
const { startSiteChatLoop } = require('./src/siteBridge');
const { startVideoHelper } = require('./src/videoHelper');
const { announceOnline } = require('./src/online');
const { startReminderLoop } = require('./src/reminders');
const { startScheduler } = require('./src/scheduler');
require('./src/commands/prefix');  // registers the ! command / DM listener
require('./src/welcome');          // welcomes new members (DM, or #welcome if their DMs are closed)
require('./src/automod');          // spam check and raid alerts (Discord's own AutoMod rules run on Discord's side)
require('./src/autoResponders');   // replies to trigger words set with /autoresponder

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
    startScheduler();
    startFeedLoop();
    startFamilySiteLoop(); // only runs when FAMILY_SITE_TOKEN is set
    startSiteChatLoop();   // Kaleia in the family website's chat and front page (same token; SITE_CHAT=off turns it off)
    startVideoHelper().catch((err) => console.error('Site videos error:', err)); // copies of the site's iPhone videos that play everywhere (SITE_VIDEOS=off turns it off)
    announceOnline().catch((err) => console.error('Online announcement error:', err));
});

// Login Bot
client.login(process.env.DISCORD_TOKEN).catch((err) => {
    console.error('❌ Discord login failed. Check DISCORD_TOKEN:', err.message);
    process.exit(1);
});
