// The /help and !help embed
const { BIRTHDAY_COINS } = require('./birthdays');

// Builds the !about / !help / /help embed
function buildAboutEmbed(user) {
    return {
        color: 0x3498db,
        title: '🤖 About Kaleia',
        description: `Hello ${user}! **Kaleia** is a multi-purpose Discord bot designed with love to enhance your server experience with Gemini, weather updates, DM support, server economy, interactive mini-games, and moderation tools. Built with love by TriLiCiT!\n\n✨ **Tip:** Almost every command also works as a slash command. Just type \`/\` to see them all!`,
        fields: [
            {
                name: '🎮 Interactive Mini-Games',
                value: '• `!blackjack <bet>` - Blackjack with Hit / Stand / Double Down buttons\n• `/trivia [topic] [difficulty]` or `!trivia [topic] [easy|medium|hard]` - Fresh AI-written questions. Think you\'re a know-it-all?\n• `!guess` - Guess the number fool!\n• `!cf <bet> <heads|tails>` - Bet on a coin flip\n• `!slots <amount>` - Be a fool & play SLOTS! (2 of a kind = bet back, 3 = 10x)'
            },
            {
                name: '🎫 DM & Support System',
                value: '• **DM the bot** to open a private support ticket with TriLiCiT. Keep DMing to add to it, and send `!close` when you\'re done.\n• Staff answer with `/reply` in the ticket\'s thread, usually within 24 hours.'
            },
            {
                name: '🎵 Leveling & XP',
                value: '• `!rank [@user]` - Check level & XP\n• `!leaderboard` - View top server chatters'
            },
            {
                name: '💰 Virtual Economy',
                value: '• `!daily` - Claim daily coins (build a streak for bigger rewards!)\n• `/work` (hourly) | `/weekly` - More ways to earn\n• `/gift @user <amount> [message]` - Send coins with a note\n• `!balance [@user]` - Check coins\n• `!pay @user <amount>` - Transfer coins\n• `!shop` - View server shop'
            },
            {
                name: '🤖 Gemini AI',
                value: '• `/ask`, `!ask <question>`, or `@Kaleia <question>` - Chat with Kaleia, powered by Gemini 3.8 Flash!\n• 🧵 Each question gets its own thread in **#kaleia-answers**. Keep chatting there and she\'ll keep answering, no @mention needed. Press **✅ Done** or use `/done` to close it (it also closes itself after 1 quiet hour).\n• **Attach an image** to your question and Kaleia will look at it.\n• `/ask search:True` or `!search <question>` - Adds live Google Search for up-to-date answers.\n• Kaleia remembers your recent conversation in each channel. Use `/forget` to start fresh.'
            },
            {
                name: '⏰ Reminders & Summaries',
                value: '• `/remind <time> <message>` or `!remind 30m <message>` - Set a reminder (times like `30m`, `2h`, `1d`, `1h30m`). Add `private:True` to get it by DM.\n• `/reminders` | `/cancelreminder <number>` - Manage your reminders\n• `/summarize [messages]` or `!summarize` - Get a recap of the recent chat in a channel'
            },
            {
                name: '🎂 Birthdays',
                value: `• \`/birthday set\` - Save your birthday for a shout-out and **${BIRTHDAY_COINS} coins** on the day\n• \`/birthday view [user]\` | \`/birthday upcoming\` | \`/birthday remove\``
            },
            {
                name: '🖱️ Right-Click Ask Kaleia',
                value: '• Right-click (or long-press) any message → **Apps** → **Explain this**, **Fact-check this**, **Translate to English**, or **Ask Kaleia about this**. Only you see the answer.'
            },
            {
                name: '🧵 Threads',
                value: '• `/thread create <name>` or `!thread <name>` - Start a thread (add `private:True` for an invite-only one)\n• `/thread edit` - Rename, set slowmode, or change auto-archive\n• `/thread archive` | `/thread lock` | `/thread unlock`\n• `/thread join` | `/thread leave` | `/thread add <user>`'
            },
            {
                name: '🎭 Fun & Utilities',
                value: '• `!8ball <question>` | `!roll` | `!avatar` | `!poll` | `!rps`\n• `/suggest <idea>` - Share an idea, everyone votes with buttons'
            },
            {
                name: '📊 Server Info & Weather',
                value: '• `!serverinfo` | `!userinfo` | `!weather [city]`'
            },
            {
                name: '🛡️ Moderation',
                value: '• `/warn` | `/warnings` | `/clearwarnings` - Warnings (every 3rd = auto 1h timeout)\n• `/timeout` | `/untimeout` | `/kick` | `/ban` | `/unban`\n• `/clear <1-99>` | `/say [#channel] <message>`\n• Every action is logged in #kaleia-modlog. Most also work with `!`.\n• `/ticket close` | `/ticket list` | `/ticket block` - Manage support tickets (or use the 🙋 Claim / 🔒 Close buttons)\n• `/suggestion approve|deny|consider` - Review suggestions\n• `/roles create` | `/roles add` | `/roles remove` - Button role pickers'
            }
        ],
        footer: { text: 'Developed by TriLiCiT.' }
    };
}

module.exports = { buildAboutEmbed };
