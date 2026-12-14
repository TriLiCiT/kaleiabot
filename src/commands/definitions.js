// Slash command + right-click definitions sent to Discord on startup
const { ApplicationCommandOptionType, ApplicationCommandType, ChannelType, PermissionFlagsBits } = require('discord.js');
const { ASK_ABOUT_MESSAGE, CONTEXT_ACTIONS } = require('../askKaleia');
const { SCHEDULED_TRIVIA_MINUTES, SCHEDULED_TRIVIA_REWARD_MULTIPLIER } = require('../autoContent');
const { MATCH_CHOICES } = require('../autoResponders');
const { MONTH_NAMES } = require('../birthdays');
const { TRIVIA_DIFFICULTIES } = require('../games/trivia');
const { REPEAT_CHOICES, TIMEZONE_LABEL, WEEKDAYS } = require('../scheduler');
const { THREAD_ARCHIVE_CHOICES } = require('../threads');

// ====================================================
// ⚡ SLASH COMMANDS
// ====================================================
// The ! commands still work. These are the same features as / commands (type "/" in Discord).
// Global slash commands can take a little while to appear the first time they're registered.
const Opt = ApplicationCommandOptionType;
const POST_CHANNEL_TYPES = [ChannelType.GuildText, ChannelType.GuildAnnouncement];
const SCHEDULE_DEFAULT_REPEAT = { message: 'once', leaderboard: 'every week (Sunday)', trivia: 'every day', recap: 'every week (Sunday)', weather: 'every day' };

// /schedule <kind>: the time first (it's required), then the kind's own options, then the shared ones
function scheduleSubcommand(name, description, extraOptions) {
    return {
        type: Opt.Subcommand,
        name,
        description,
        options: [
            { name: 'time', description: `Time to post, like 7pm or 19:00 (${TIMEZONE_LABEL}). For every 8 hours: the first post of the day`, type: Opt.String, required: true, maxLength: 20 },
            ...extraOptions,
            { name: 'repeat', description: `How often (default: ${SCHEDULE_DEFAULT_REPEAT[name]})`, type: Opt.String, choices: REPEAT_CHOICES },
            { name: 'day', description: 'Day of the week, for weekly posts (or the next one, for a one-time post)', type: Opt.Integer, choices: WEEKDAYS.map((d, i) => ({ name: d, value: i })) },
            { name: 'date', description: 'One-time: 12/25, 2026-12-25, or tomorrow. Monthly: the day number, like 15', type: Opt.String, maxLength: 20 },
            { name: 'channel', description: 'Where to post (default: this channel)', type: Opt.Channel, channelTypes: POST_CHANNEL_TYPES },
            { name: 'ping', description: 'A role to ping with each post (pick @everyone to ping everyone)', type: Opt.Role }
        ]
    };
}

// /feed youtube|twitch: who to follow, then where and how to announce
function feedSubcommand(name, description, sourceOption) {
    return {
        type: Opt.Subcommand,
        name,
        description,
        options: [
            sourceOption,
            { name: 'post_in', description: 'Where to announce (default: this channel)', type: Opt.Channel, channelTypes: POST_CHANNEL_TYPES },
            { name: 'ping', description: 'A role to ping with each announcement', type: Opt.Role },
            { name: 'message', description: 'Your own announcement. Use {name}, {title}, {link}' + (name === 'twitch' ? ', {game}' : '') + '. \\n = new line', type: Opt.String, maxLength: 500 }
        ]
    };
}

const THREAD_OPTION = {
    name: 'thread',
    description: "Which thread (default: the one you're in)",
    type: Opt.Channel,
    channelTypes: [ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]
};

const userOption = (description) => ({ name: 'user', description, type: Opt.User });

const slashCommands = [
    // 🤖 Gemini AI
    {
        name: 'ask',
        description: 'Ask Kaleia (Gemini AI) a question',
        options: [
            { name: 'question', description: 'What do you want to ask?', type: Opt.String, required: true },
            { name: 'image', description: 'Attach an image for Kaleia to look at', type: Opt.Attachment },
            { name: 'search', description: 'Use Google Search for up-to-date answers', type: Opt.Boolean }
        ]
    },

    // 🎵 Leveling
    { name: 'rank', description: 'Check your level and XP', options: [userOption('Check someone else instead')] },
    { name: 'leaderboard', description: 'View the top 10 server chatters' },

    // 💰 Economy
    { name: 'daily', description: 'Claim your daily coins (keep a streak for bigger rewards!)' },
    { name: 'balance', description: 'Check your coin balance', options: [userOption('Check someone else instead')] },
    { name: 'linksite', description: 'Get a code to link your family website account, so your coins are shared' },
    {
        name: 'pay',
        description: 'Send coins to another member',
        options: [
            { name: 'user', description: 'Who to pay', type: Opt.User, required: true },
            { name: 'amount', description: 'How many coins', type: Opt.Integer, required: true, minValue: 1 }
        ]
    },
    { name: 'work', description: 'Work a quick shift for coins (once an hour)' },
    { name: 'weekly', description: 'Claim your weekly coin bonus' },
    {
        name: 'gift',
        description: 'Gift coins to someone with a note (they get a DM)',
        options: [
            { name: 'user', description: 'Who gets the gift', type: Opt.User, required: true },
            { name: 'amount', description: 'How many coins', type: Opt.Integer, required: true, minValue: 1 },
            { name: 'message', description: 'A note to go with it', type: Opt.String, maxLength: 200 }
        ]
    },
    { name: 'shop', description: 'View the server item & role shop' },

    // 🎮 Games
    {
        name: 'slots',
        description: 'Play the slot machine',
        options: [{ name: 'amount', description: 'Coins to bet', type: Opt.Integer, required: true, minValue: 1 }]
    },
    {
        name: 'blackjack',
        description: 'Play blackjack with Hit, Stand, and Double Down buttons',
        options: [{ name: 'bet', description: 'Coins to bet', type: Opt.Integer, required: true, minValue: 1 }]
    },
    {
        name: 'trivia',
        description: 'Answer a fresh AI-written trivia question for coins',
        options: [
            { name: 'topic', description: 'Any topic you like (default: random)', type: Opt.String, maxLength: 60 },
            {
                name: 'difficulty',
                description: 'Harder questions pay more (default: medium)',
                type: Opt.String,
                choices: [
                    { name: `Easy (${TRIVIA_DIFFICULTIES.easy.reward} coins)`, value: 'easy' },
                    { name: `Medium (${TRIVIA_DIFFICULTIES.medium.reward} coins)`, value: 'medium' },
                    { name: `Hard (${TRIVIA_DIFFICULTIES.hard.reward} coins)`, value: 'hard' }
                ]
            }
        ]
    },
    { name: 'guess', description: 'Guess a number between 1 and 100 for coins' },
    {
        name: 'coinflip',
        description: 'Flip a coin (add a bet to gamble)',
        options: [
            { name: 'amount', description: 'Coins to bet (leave empty for a free flip)', type: Opt.Integer, minValue: 1 },
            {
                name: 'choice',
                description: 'Heads or tails (needed when betting)',
                type: Opt.String,
                choices: [{ name: 'Heads', value: 'heads' }, { name: 'Tails', value: 'tails' }]
            }
        ]
    },
    {
        name: 'rps',
        description: 'Play rock paper scissors against Kaleia',
        options: [{
            name: 'choice',
            description: 'Your move',
            type: Opt.String,
            required: true,
            choices: [{ name: 'Rock', value: 'rock' }, { name: 'Paper', value: 'paper' }, { name: 'Scissors', value: 'scissors' }]
        }]
    },

    // 🎭 Fun & utilities
    {
        name: '8ball',
        description: 'Ask the magic 8-ball a question',
        options: [{ name: 'question', description: 'Your question', type: Opt.String, required: true }]
    },
    {
        name: 'roll',
        description: 'Roll a die',
        options: [{ name: 'sides', description: 'Number of sides (default 6)', type: Opt.Integer, minValue: 2, maxValue: 1000 }]
    },
    { name: 'avatar', description: "Show someone's avatar", options: [userOption('Whose avatar (default: you)')] },
    {
        name: 'poll',
        description: 'Start a 👍/👎 poll',
        options: [{ name: 'question', description: 'What are you asking?', type: Opt.String, required: true }]
    },
    { name: 'serverinfo', description: 'Show server stats' },
    { name: 'userinfo', description: 'Show info about a member', options: [userOption('Which member (default: you)')] },
    {
        name: 'weather',
        description: 'Get the current weather',
        options: [{ name: 'location', description: 'City, ST or zip code (empty = server defaults)', type: Opt.String }]
    },
    { name: 'help', description: 'See what Kaleia can do' },

    // 🧠 Memory, 📝 summaries & ⏰ reminders
    { name: 'forget', description: 'Make Kaleia forget your current conversation in this channel' },
    { name: 'done', description: 'Close and lock your question thread when you\'re finished' },
    {
        name: 'summarize',
        description: 'Get a recap of the recent conversation in this channel',
        options: [{ name: 'messages', description: 'How many recent messages to read (5-100, default 50)', type: Opt.Integer, minValue: 5, maxValue: 100 }]
    },
    {
        name: 'remind',
        description: 'Set a reminder (e.g. 30m, 2h, 1d, 1h30m)',
        options: [
            { name: 'time', description: 'When? Examples: 30m, 2h, 1d, 1h30m', type: Opt.String, required: true },
            { name: 'message', description: 'What should I remind you about?', type: Opt.String, required: true, maxLength: 500 },
            { name: 'private', description: 'Send the reminder to your DMs instead of this channel', type: Opt.Boolean }
        ]
    },
    { name: 'reminders', description: 'See your pending reminders' },
    {
        name: 'cancelreminder',
        description: 'Cancel one of your reminders',
        options: [{ name: 'number', description: 'The number shown in /reminders', type: Opt.Integer, required: true, minValue: 1 }]
    },

    // 🎂 Birthdays
    {
        name: 'birthday',
        description: 'Save your birthday and see who\'s celebrating soon',
        options: [
            {
                type: Opt.Subcommand,
                name: 'set',
                description: 'Save your birthday (you get coins and a shout-out on the day)',
                options: [
                    { name: 'month', description: 'Birth month', type: Opt.Integer, required: true, choices: MONTH_NAMES.map((name, i) => ({ name, value: i + 1 })) },
                    { name: 'day', description: 'Day of the month', type: Opt.Integer, required: true, minValue: 1, maxValue: 31 }
                ]
            },
            { type: Opt.Subcommand, name: 'remove', description: 'Remove your saved birthday' },
            { type: Opt.Subcommand, name: 'view', description: 'See your birthday or someone else\'s', options: [userOption('Whose birthday (default: you)')] },
            { type: Opt.Subcommand, name: 'upcoming', description: 'See the next 10 birthdays in this server' }
        ]
    },

    // 🧵 Threads
    {
        name: 'thread',
        description: 'Create, edit, and manage threads',
        options: [
            {
                type: Opt.Subcommand,
                name: 'create',
                description: 'Start a new thread in this channel',
                options: [
                    { name: 'name', description: 'Thread name', type: Opt.String, required: true, maxLength: 100 },
                    { name: 'message', description: 'Optional first message for the thread', type: Opt.String, maxLength: 1500 },
                    { name: 'private', description: 'Make it a private, invite-only thread', type: Opt.Boolean },
                    { name: 'archive_after', description: 'Auto-archive after this much inactivity (default 24 hours)', type: Opt.Integer, choices: THREAD_ARCHIVE_CHOICES }
                ]
            },
            {
                type: Opt.Subcommand,
                name: 'edit',
                description: "Rename a thread or change its settings",
                options: [
                    { name: 'name', description: 'New thread name', type: Opt.String, maxLength: 100 },
                    { name: 'slowmode', description: 'Seconds between messages, 0 = off (needs Manage Threads)', type: Opt.Integer, minValue: 0, maxValue: 21600 },
                    { name: 'archive_after', description: 'Auto-archive after this much inactivity', type: Opt.Integer, choices: THREAD_ARCHIVE_CHOICES },
                    THREAD_OPTION
                ]
            },
            { type: Opt.Subcommand, name: 'archive', description: 'Archive a thread', options: [THREAD_OPTION] },
            { type: Opt.Subcommand, name: 'lock', description: 'Lock a thread so only staff can post (needs Manage Threads)', options: [THREAD_OPTION] },
            { type: Opt.Subcommand, name: 'unlock', description: 'Unlock a thread (needs Manage Threads)', options: [THREAD_OPTION] },
            { type: Opt.Subcommand, name: 'join', description: 'Have Kaleia join a thread', options: [THREAD_OPTION] },
            { type: Opt.Subcommand, name: 'leave', description: 'Have Kaleia leave a thread', options: [THREAD_OPTION] },
            {
                type: Opt.Subcommand,
                name: 'add',
                description: 'Add a member to a thread',
                options: [
                    { name: 'user', description: 'Who to add', type: Opt.User, required: true },
                    THREAD_OPTION
                ]
            }
        ]
    },

    // 🛡️ Staff
    {
        name: 'kick',
        description: 'Kick a member',
        defaultMemberPermissions: PermissionFlagsBits.KickMembers,
        options: [
            { name: 'user', description: 'Who to kick', type: Opt.User, required: true },
            { name: 'reason', description: 'Why they are being kicked', type: Opt.String }
        ]
    },
    {
        name: 'clear',
        description: 'Bulk delete recent messages in this channel',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [{ name: 'amount', description: 'How many messages (1-99)', type: Opt.Integer, required: true, minValue: 1, maxValue: 99 }]
    },
    {
        name: 'say',
        description: 'Make Kaleia post a message in a channel',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            { name: 'message', description: 'What should Kaleia say? (type \\n for a new line)', type: Opt.String, required: true, maxLength: 2000 },
            { name: 'channel', description: 'Where to post it (default: this channel)', type: Opt.Channel, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread] }
        ]
    },
    {
        name: 'timeout',
        description: 'Time out a member so they can\'t chat for a while',
        defaultMemberPermissions: PermissionFlagsBits.ModerateMembers,
        options: [
            { name: 'user', description: 'Who to time out', type: Opt.User, required: true },
            { name: 'duration', description: 'How long? Examples: 10m, 1h, 1d (max 28d)', type: Opt.String, required: true },
            { name: 'reason', description: 'Why', type: Opt.String, maxLength: 400 }
        ]
    },
    {
        name: 'untimeout',
        description: 'Remove a member\'s timeout',
        defaultMemberPermissions: PermissionFlagsBits.ModerateMembers,
        options: [
            { name: 'user', description: 'Whose timeout to remove', type: Opt.User, required: true },
            { name: 'reason', description: 'Why', type: Opt.String, maxLength: 400 }
        ]
    },
    {
        name: 'warn',
        description: 'Warn a member (saved to their record)',
        defaultMemberPermissions: PermissionFlagsBits.ModerateMembers,
        options: [
            { name: 'user', description: 'Who to warn', type: Opt.User, required: true },
            { name: 'reason', description: 'Why', type: Opt.String, required: true, maxLength: 400 }
        ]
    },
    {
        name: 'warnings',
        description: 'See a member\'s warnings',
        defaultMemberPermissions: PermissionFlagsBits.ModerateMembers,
        options: [{ name: 'user', description: 'Whose warnings', type: Opt.User, required: true }]
    },
    {
        name: 'clearwarnings',
        description: 'Remove one warning, or all of a member\'s warnings',
        defaultMemberPermissions: PermissionFlagsBits.ModerateMembers,
        options: [
            { name: 'user', description: 'Whose warnings', type: Opt.User, required: true },
            { name: 'number', description: 'Which warning (from /warnings). Leave empty to clear them all', type: Opt.Integer, minValue: 1 }
        ]
    },
    {
        name: 'ban',
        description: 'Ban a member (works even if they already left)',
        defaultMemberPermissions: PermissionFlagsBits.BanMembers,
        options: [
            { name: 'user', description: 'Who to ban', type: Opt.User, required: true },
            { name: 'reason', description: 'Why', type: Opt.String, maxLength: 400 },
            {
                name: 'delete_messages',
                description: 'Also delete their recent messages',
                type: Opt.Integer,
                choices: [{ name: "Don't delete any", value: 0 }, { name: 'Last 24 hours', value: 1 }, { name: 'Last 7 days', value: 7 }]
            }
        ]
    },
    {
        name: 'unban',
        description: 'Unban a user by their ID',
        defaultMemberPermissions: PermissionFlagsBits.BanMembers,
        options: [
            { name: 'user_id', description: 'The banned user\'s ID', type: Opt.String, required: true },
            { name: 'reason', description: 'Why', type: Opt.String, maxLength: 400 }
        ]
    },
    {
        name: 'reply',
        description: 'Reply to a support ticket (DMs the user)',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            { name: 'message', description: 'Your reply (type \\n for a new line)', type: Opt.String, required: true, maxLength: 4000 },
            { name: 'user_id', description: 'Only needed outside the ticket thread: the user ID shown on the ticket', type: Opt.String }
        ]
    },
    {
        name: 'suggest',
        description: 'Share an idea for the server (everyone can vote on it)',
        options: [{ name: 'idea', description: 'Your suggestion', type: Opt.String, required: true, minLength: 10, maxLength: 1000 }]
    },
    {
        name: 'suggestion',
        description: 'Staff: review a suggestion, or see who voted on it',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            ...['approve', 'deny', 'consider'].map(name => ({
                type: Opt.Subcommand,
                name,
                description: `${name[0].toUpperCase()}${name.slice(1)} a suggestion (the author gets a DM)`,
                options: [
                    { name: 'number', description: 'The suggestion number (#)', type: Opt.Integer, required: true, minValue: 1 },
                    { name: 'reason', description: 'A note shown on the suggestion and sent to the author', type: Opt.String, maxLength: 500 }
                ]
            })),
            {
                type: Opt.Subcommand,
                name: 'votes',
                description: 'See everyone who voted for and against a suggestion (only you see the list)',
                options: [{ name: 'number', description: 'The suggestion number (#)', type: Opt.Integer, required: true, minValue: 1 }]
            }
        ]
    },
    {
        name: 'roles',
        description: 'Make role-picker messages where members click buttons to get roles',
        defaultMemberPermissions: PermissionFlagsBits.ManageRoles,
        options: [
            {
                type: Opt.Subcommand,
                name: 'create',
                description: 'Post a new role picker (up to 5 roles now, add more later with /roles add)',
                options: [
                    { name: 'title', description: 'Panel title, e.g. "Pick your games"', type: Opt.String, required: true, maxLength: 256 },
                    { name: 'role', description: 'First role', type: Opt.Role, required: true },
                    { name: 'role2', description: 'Another role', type: Opt.Role },
                    { name: 'role3', description: 'Another role', type: Opt.Role },
                    { name: 'role4', description: 'Another role', type: Opt.Role },
                    { name: 'role5', description: 'Another role', type: Opt.Role },
                    { name: 'description', description: 'Text under the title (type \\n for a new line)', type: Opt.String, maxLength: 2000 },
                    { name: 'channel', description: 'Where to post it (default: this channel)', type: Opt.Channel, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
                    { name: 'single_choice', description: 'Members can only hold one role from this panel (e.g. colors)', type: Opt.Boolean }
                ]
            },
            {
                type: Opt.Subcommand,
                name: 'add',
                description: 'Add a role button to a role picker',
                options: [
                    { name: 'message', description: 'The panel\'s message link (or ID, if you\'re in its channel)', type: Opt.String, required: true },
                    { name: 'role', description: 'Role to add', type: Opt.Role, required: true },
                    { name: 'emoji', description: 'Emoji for the button, e.g. 🎮', type: Opt.String },
                    { name: 'label', description: 'Button text (default: the role name)', type: Opt.String, maxLength: 80 }
                ]
            },
            {
                type: Opt.Subcommand,
                name: 'remove',
                description: 'Remove a role button from a role picker',
                options: [
                    { name: 'message', description: 'The panel\'s message link (or ID, if you\'re in its channel)', type: Opt.String, required: true },
                    { name: 'role', description: 'Role to remove', type: Opt.Role, required: true }
                ]
            }
        ]
    },
    {
        name: 'ticket',
        description: 'Manage support tickets',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            {
                type: Opt.Subcommand,
                name: 'close',
                description: 'Close a support ticket (run it inside the ticket thread)',
                options: [
                    { name: 'reason', description: 'Sent to the member', type: Opt.String, maxLength: 400 },
                    { name: 'user', description: 'Only needed outside the ticket thread', type: Opt.User }
                ]
            },
            { type: Opt.Subcommand, name: 'list', description: 'See all open support tickets (and who is blocked)' },
            {
                type: Opt.Subcommand,
                name: 'block',
                description: 'Stop someone from opening support tickets (closes their open one)',
                options: [
                    { name: 'user', description: 'Only needed outside their ticket thread', type: Opt.User },
                    { name: 'reason', description: 'Why (staff only, logged in the mod log)', type: Opt.String, maxLength: 400 }
                ]
            },
            {
                type: Opt.Subcommand,
                name: 'unblock',
                description: 'Let someone open support tickets again',
                options: [{ name: 'user', description: 'Who to unblock', type: Opt.User }]
            }
        ]
    },

    // ----------------------------------------------------
    // ⚙️ AUTOMATION (staff)
    // ----------------------------------------------------
    {
        name: 'automod',
        description: 'Staff: block spam, scam links, slurs, and raids automatically',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            {
                type: Opt.Subcommand,
                name: 'setup',
                description: 'Turn AutoMod on (or update it). Run it again any time to change the options',
                options: [
                    { name: 'block_swearing', description: 'Also block common swear words (default: no)', type: Opt.Boolean },
                    { name: 'spam_check', description: 'Delete repeated or flooded messages and time out the sender (default: yes)', type: Opt.Boolean },
                    { name: 'raid_alerts', description: 'Ping staff when lots of people join at once (default: yes)', type: Opt.Boolean }
                ]
            },
            { type: Opt.Subcommand, name: 'status', description: 'See what AutoMod is blocking right now' },
            { type: Opt.Subcommand, name: 'off', description: 'Turn AutoMod off (your settings and blocked words are kept)' },
            {
                type: Opt.Subcommand,
                name: 'block',
                description: 'Block words or phrases',
                options: [{ name: 'words', description: 'Separate with commas. A word blocks only that word; *word* also catches longer ones', type: Opt.String, required: true, maxLength: 1000 }]
            },
            {
                type: Opt.Subcommand,
                name: 'unblock',
                description: 'Take words or phrases off the blocked list',
                options: [{ name: 'words', description: 'Separate with commas', type: Opt.String, required: true, maxLength: 1000 }]
            }
        ]
    },
    {
        name: 'schedule',
        description: 'Staff: post messages, leaderboards, trivia, recaps, or weather on a schedule',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            scheduleSubcommand('message', 'Post your own message at a set time', [
                { name: 'text', description: 'What to post (type \\n for a new line). Leave it out to get a bigger text box', type: Opt.String, maxLength: 1900 }
            ]),
            scheduleSubcommand('leaderboard', 'Post the level and coin leaderboard', []),
            scheduleSubcommand('trivia', `Post a trivia question that stays open ${SCHEDULED_TRIVIA_MINUTES} minutes, for ${SCHEDULED_TRIVIA_REWARD_MULTIPLIER}x coins`, [
                { name: 'topic', description: 'Topic (default: a random one each time)', type: Opt.String, maxLength: 60 },
                { name: 'difficulty', description: 'How hard (default: medium)', type: Opt.String, choices: Object.keys(TRIVIA_DIFFICULTIES).map(d => ({ name: d, value: d })) }
            ]),
            scheduleSubcommand('recap', 'Post an AI recap of what happened in the server', [
                { name: 'from', description: 'Only recap this channel (default: all channels everyone there can see)', type: Opt.Channel, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] }
            ]),
            scheduleSubcommand('weather', 'Post the weather', [
                { name: 'location', description: 'A city or zip code (default: the server\'s usual cities)', type: Opt.String, maxLength: 100 }
            ]),
            { type: Opt.Subcommand, name: 'list', description: 'See everything that\'s scheduled' },
            {
                type: Opt.Subcommand,
                name: 'remove',
                description: 'Delete a scheduled post',
                options: [{ name: 'id', description: 'Its number from /schedule list', type: Opt.Integer, required: true, minValue: 1 }]
            },
            {
                type: Opt.Subcommand,
                name: 'run',
                description: 'Post a scheduled post right now, to test it (its schedule doesn\'t change)',
                options: [{ name: 'id', description: 'Its number from /schedule list', type: Opt.Integer, required: true, minValue: 1 }]
            }
        ]
    },
    {
        name: 'feed',
        description: 'Staff: announce new YouTube videos or Twitch streams',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            feedSubcommand('youtube', 'Announce new videos from a YouTube channel', { name: 'creator', description: 'Their @handle or a link to their channel', type: Opt.String, required: true, maxLength: 200 }),
            feedSubcommand('twitch', 'Announce when a Twitch streamer goes live', { name: 'streamer', description: 'Their Twitch username or a twitch.tv link', type: Opt.String, required: true, maxLength: 100 }),
            { type: Opt.Subcommand, name: 'list', description: 'See every feed in this server' },
            {
                type: Opt.Subcommand,
                name: 'remove',
                description: 'Stop a feed',
                options: [{ name: 'id', description: 'Its number from /feed list', type: Opt.Integer, required: true, minValue: 1 }]
            },
            {
                type: Opt.Subcommand,
                name: 'test',
                description: 'Post a sample announcement (no ping) to see how it looks',
                options: [{ name: 'id', description: 'Its number from /feed list', type: Opt.Integer, required: true, minValue: 1 }]
            }
        ]
    },
    {
        name: 'autoresponder',
        description: 'Staff: make Kaleia reply automatically to certain words or phrases',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            {
                type: Opt.Subcommand,
                name: 'add',
                description: 'Add an auto-reply',
                options: [
                    { name: 'trigger', description: 'The word or phrase to watch for', type: Opt.String, required: true, maxLength: 100 },
                    { name: 'reply', description: 'What Kaleia says. {user}, {server}, {channel} get filled in. Leave out for a bigger box', type: Opt.String, maxLength: 1900 },
                    { name: 'match', description: 'How the trigger has to appear (default: anywhere, as a whole word)', type: Opt.String, choices: MATCH_CHOICES },
                    { name: 'channel', description: 'Only reply in this channel (default: everywhere)', type: Opt.Channel, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum] }
                ]
            },
            { type: Opt.Subcommand, name: 'list', description: 'See every auto-reply' },
            {
                type: Opt.Subcommand,
                name: 'remove',
                description: 'Delete an auto-reply',
                options: [{ name: 'id', description: 'Its number from /autoresponder list', type: Opt.Integer, required: true, minValue: 1 }]
            }
        ]
    },

    {
        name: 'online',
        description: 'Staff: have Kaleia say hello (with a ping) whenever she comes online',
        defaultMemberPermissions: PermissionFlagsBits.ManageMessages,
        options: [
            {
                type: Opt.Subcommand,
                name: 'set',
                description: 'Turn the online announcement on, or change it',
                options: [
                    { name: 'channel', description: 'Where to say hello', type: Opt.Channel, required: true, channelTypes: [ChannelType.GuildText, ChannelType.GuildAnnouncement] },
                    { name: 'ping', description: 'Who to ping (pick @everyone to ping everyone)', type: Opt.Role, required: true },
                    { name: 'message', description: 'What she says (type \\n for a new line). Default: a short hello', type: Opt.String, maxLength: 1500 }
                ]
            },
            { type: Opt.Subcommand, name: 'test', description: 'Post the hello now, without the ping, to see how it looks' },
            { type: Opt.Subcommand, name: 'status', description: 'See how the online announcement is set up' },
            { type: Opt.Subcommand, name: 'off', description: 'Stop announcing when I come online' }
        ]
    },

    // 🖱️ Right-click → Apps menu on any message
    ...[...Object.keys(CONTEXT_ACTIONS), ASK_ABOUT_MESSAGE].map(name => ({ name, type: ApplicationCommandType.Message }))
];

module.exports = { slashCommands };
