// The /help and !help embed
const { ANSWERS_CHANNEL_NAME, ANSWER_THREAD_IDLE_CLOSE_MINUTES } = require('./answers');
const { BIRTHDAY_COINS } = require('./birthdays');
const { SUGGESTION_NOTIFY_AUTHOR, VOTES_VISIBLE_TO } = require('./suggestions');
const { formatDuration } = require('./utils');

// Builds the !about / !help / /help embed.
// Discord limits: 25 fields, 1024 characters per field, 6000 characters for the whole embed.
function buildAboutEmbed(user) {
    const idleClose = ANSWER_THREAD_IDLE_CLOSE_MINUTES > 0
        ? ` Quiet threads close on their own after **${formatDuration(ANSWER_THREAD_IDLE_CLOSE_MINUTES * 60 * 1000)}**.`
        : '';

    return {
        color: 0x3498db,
        title: '🤖 About Kaleia',
        description: `Hello ${user}! **Kaleia** is a multi-purpose bot built with love by TriLiCiT: Gemini AI, question threads, an economy with mini-games, reminders, birthdays, suggestions, role pickers, DM support, and moderation.\n\n✨ **Tip:** Almost every command works as a slash command too. Type \`/\` to see them all!`,
        fields: [
            {
                name: '🤖 Gemini AI',
                value: '• `/ask`, `!ask <question>`, or `@Kaleia <question>` - Ask Kaleia anything (powered by Gemini)\n• **Attach an image** and she\'ll look at it\n• `/ask search:True` or `!search <question>` - Live Google Search for up-to-date answers\n• `/forget` - Wipe her memory of your conversation and start fresh'
            },
            {
                name: '🧵 Question Threads',
                value: `• Every question gets its **own thread** in **#${ANSWERS_CHANNEL_NAME}**, with a 🧵 link left where you asked\n• Keep chatting in the thread and she keeps answering, **no @mention needed**\n• Done? Press **✅ Done, close thread** or use \`/done\` / \`!done\` to lock and archive it.${idleClose}`
            },
            {
                name: '🖱️ Right-Click Ask Kaleia',
                value: '• Right-click (or long-press) any message → **Apps** → **Explain this**, **Fact-check this**, **Translate to English**, or **Ask Kaleia about this**. Only you see the answer.'
            },
            {
                name: '🎮 Mini-Games',
                value: '• `!blackjack <bet>` - Hit / Stand / Double Down buttons\n• `/trivia [topic] [difficulty]` - Fresh AI-written questions on any topic\n• `!slots <bet>` - 2 of a kind = bet back, 3 = 10x\n• `!cf <bet> <heads|tails>` - Coin flip (or `/coinflip` for a free flip)\n• `!guess` - Guess the number (1-100) in 6 tries\n• `!rps <rock|paper|scissors>` - Rock paper scissors'
            },
            {
                name: '💰 Economy',
                value: '• `/daily` - Daily coins, with a streak bonus for coming back\n• `/work` (hourly) | `/weekly` - More ways to earn\n• `/balance [user]` | `/pay @user <amount>`\n• `/gift @user <amount> [message]` - Send coins with a note\n• `/shop` - View the server shop'
            },
            {
                name: '🏡 Family Website',
                value: '• On trilicit.live, `@kaleia` me in chat (I know the family calendar there), play in the 🎰 Arcade, or use `!trivia` `!slots` `!guess`\n• `/linksite` - Get a code, then type `!link CODE` on the site to share your coins'
            },
            {
                name: '🎵 Leveling',
                value: '• Chat to earn XP. Level-ups pay **50 coins** and arrive by DM\n• `/rank [user]` - Level, XP, coins, and streak\n• `/leaderboard` - Top 10 chatters'
            },
            {
                name: '⏰ Reminders & Summaries',
                value: '• `/remind <time> <message>` - Times like `30m`, `2h`, `1d`, `1h30m`. Add `private:True` to get it by DM\n• `/reminders` | `/cancelreminder <number>` - Manage them\n• `/summarize [messages]` - Recap the recent chat in a channel'
            },
            {
                name: '🎂 Birthdays',
                value: `• \`/birthday set\` - Get a shout-out and **${BIRTHDAY_COINS} coins** on your day\n• \`/birthday view [user]\` | \`/birthday upcoming\` | \`/birthday remove\``
            },
            {
                name: '💡 Suggestions',
                value: `• \`/suggest <idea>\` or \`!suggest <idea>\` - Posts your idea to **#suggestions** with 👍 / 👎 vote buttons and a discussion thread\n• You get a DM when ${SUGGESTION_NOTIFY_AUTHOR ? 'people vote on it, and when ' : ''}staff approve, deny, or consider it\n• Votes aren't anonymous: ${VOTES_VISIBLE_TO.toLowerCase()} can see who voted`
            },
            {
                name: '🎭 Roles & Threads',
                value: '• **Role pickers:** click a role button to add it, click again to remove it\n• `/thread create <name>` or `!thread <name>` - Start a thread (`private:True` for invite-only)\n• `/thread edit` | `archive` | `lock` | `unlock` | `join` | `leave` | `add`'
            },
            {
                name: '🎉 Fun & Info',
                value: '• `/8ball` | `/roll [sides]` | `/avatar [user]` | `/poll <question>`\n• `/weather [city or zip]` - Weather and local time\n• `/serverinfo` | `/userinfo [user]`'
            },
            {
                name: '🎫 DM Support',
                value: '• **DM Kaleia** a normal message to open a private support ticket. Staff get pinged and reply right in your DMs\n• Keep DMing to add to it (attachments work too), and send `!close` when you\'re done. You\'ll get a copy of the conversation\n• In DMs, `!rank` and `!balance` show your stats privately'
            },
            {
                name: '🛡️ Staff & Moderation',
                value: '• `/warn` | `/warnings` | `/clearwarnings` - Every 3rd warning = 1h timeout\n• `/timeout` | `/untimeout` | `/kick` | `/ban` | `/unban` | `/clear <1-99>` | `/say`\n• `/reply` | `/ticket close|list|block|unblock` - Support tickets (or the 🙋 Claim / 🔒 Close buttons)\n• `/suggestion approve|deny|consider|votes` - Review suggestions or see who voted\n• `/roles create|add|remove` - Build role pickers\n• Everything is logged in **#kaleia-modlog**'
            },
            {
                name: '⚙️ Automation (staff)',
                value: '• `/automod setup|status|off|block|unblock` - Blocks scam links, invites, slurs, mention spam, and your own word list. Also catches spam floods and raids\n• `/schedule message|leaderboard|trivia|recap|weather` - Post once or on repeat (`/schedule list|remove|run`)\n• `/feed youtube|twitch` - Announce new videos and live streams (`/feed list|remove|test`)\n• `/autoresponder add|list|remove` - Auto-replies to trigger words\n• `/online set|test|status|off` - Say hello (with a ping) when I come online'
            }
        ],
        footer: { text: 'Developed by TriLiCiT.' }
    };
}

module.exports = { buildAboutEmbed };
