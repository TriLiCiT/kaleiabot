const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const { Client, GatewayIntentBits, Partials, ChannelType, PermissionFlagsBits } = require('discord.js');
const { GoogleGenAI } = require('@google/genai'); // Official Gemini SDK

// Initialize Gemini Client
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// --- GEMINI SETTINGS ---
// Personality + length limit sent with every !ask / @mention
const KALEIA_SYSTEM_PROMPT = "You are Kaleia, a friendly, upbeat Discord bot built by TriLiCiT. Keep answers concise and under 1500 characters. Use Discord-friendly formatting.";
const ASK_COOLDOWN_MS = 5000; // milliseconds between AI questions per user (5000 = 5 seconds)
const askCooldowns = new Map(); // userId -> timestamp of last question

// Splits long text into Discord-safe chunks (breaks on newlines/spaces when possible)
function splitMessage(text, maxLength = 1900) {
    const chunks = [];
    let remaining = text;
    while (remaining.length > maxLength) {
        let cut = remaining.lastIndexOf('\n', maxLength);
        if (cut < maxLength / 2) cut = remaining.lastIndexOf(' ', maxLength);
        if (cut < maxLength / 2) cut = maxLength;
        chunks.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut).trimStart();
    }
    if (remaining.length) chunks.push(remaining);
    return chunks;
}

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
    ]
});

// --- LIGHTWEIGHT LOCAL DATABASE (userData.json) ---
// On Railway, save to the attached volume so data survives redeploys; locally, save next to index.js
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || __dirname;
const DATA_FILE = path.join(DATA_DIR, 'userData.json');
let userData = {};

// Load existing data on startup
if (fs.existsSync(DATA_FILE)) {
    try {
        userData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch (err) {
        console.error('Error loading userData.json:', err);
        userData = {};
    }
}

// Function to save user data
function saveData() {
    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(userData, null, 2));
    } catch (err) {
        console.error('Error saving userData.json:', err);
    }
}

// Helper to initialize missing user fields
function initUser(userId) {
    const defaults = {
        xp: 0,
        level: 1,
        balance: 100, // 100 starting coins
        lastXpEarned: 0,
        lastDaily: 0
    };

    if (!userData[userId]) {
        userData[userId] = { ...defaults };
    } else {
        // Backfill any fields missing from existing records (e.g. schema
        // changes made after the record was first created) without
        // touching values that are already set.
        userData[userId] = { ...defaults, ...userData[userId] };
    }
}

// Active game states for temporary mini-games
const activeGuessGames = new Map();

// --- HELPER FUNCTION: WEATHER ---
// Add/remove cities here to change what shows up when someone runs `!weather` with no city given
const DEFAULT_WEATHER_LOCATIONS = ['Bellevue, NE', 'Sulphur, OK', 'Seattle, WA', 'Hayden, ID', 'Stockton, CA', 'Portland, ME', 'Orlando, FL', 'Cheyenne, WY'];

async function getWeather(location) {
    try {
        // %l location, %c condition icon, %t temperature, %T local time, %Z local timezone
        const format = '%l: %c %t | 🕒 %T (%Z)';
        const response = await fetch(`https://wttr.in/${encodeURIComponent(location)}?format=${encodeURIComponent(format)}`);
        if (!response.ok) throw new Error('Weather fetch failed');
        const data = await response.text();
        return data.trim();
    } catch (error) {
        return `Could not retrieve weather for 📍 ${location}. Please check the location name or try using the zip code`;
    }
}

// Bot Ready Event
client.once('clientReady', () => {
    console.log(`🤖 Bot logged in as ${client.user.tag}!`);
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

// --- MAIN MESSAGE LISTENER ---
client.on('messageCreate', async (message) => {
    if (message.author.bot) return;

    // ====================================================
    // 📩 DM & MODMAIL TICKET HANDLING
    // ====================================================
    if (!message.guild || message.channel.type === ChannelType.DM) {
        const args = message.content.trim().split(/ +/);
        const command = args.shift().toLowerCase();

        // Allow users to check stats via DM
        initUser(message.author.id);
        const userStats = userData[message.author.id];

        if (command === '!rank' || command === '!level') {
            const nextLevelXp = userStats.level * 100;
            return message.reply(`📊 **Private Rank Status:**\n• **Level:** ${userStats.level}\n• **XP:** ${userStats.xp} / ${nextLevelXp}`);
        }

        if (command === '!balance' || command === '!bal') {
            return message.reply(`💰 **Private Balance:** You currently have **${userStats.balance} coins**.`);
        }

        // Forward DM message as Support Ticket to Server Staff
        const guilds = client.guilds.cache;
        const targetGuild = guilds.first(); // Uses the bot's primary server

        if (!targetGuild) return;

        let supportChannel = targetGuild.channels.cache.find(c => c.name === 'kaleia-support');

        // Create #support-tickets channel if it doesn't exist
        if (!supportChannel) {
            try {
                supportChannel = await targetGuild.channels.create({
                    name: 'kaleia-support',
                    type: ChannelType.GuildText,
                    topic: 'Direct Help With Kaleia with TriLiCiT(Dev)'
                });
            } catch (err) {
                console.error('Failed to create #kaleia-support channel:', err);
                return message.reply('❌ Unable to process this request. Please contact TriLiCiT directly');
            }
        }

        const ticketEmbed = {
            color: 0xe74c3c,
            title: `📩 Need help from ${message.author.tag}`,
            description: message.content,
            fields: [
                { name: 'User ID', value: `\`${message.author.id}\``, inline: true },
                { name: 'How to Reply', value: `Use \`!reply ${message.author.id} <your message>\``, inline: true }
            ],
            timestamp: new Date()
        };

        await supportChannel.send({ embeds: [ticketEmbed] });
        return message.reply('✅ Your message has been forwarded to TriLiCiT');
    }

    // ====================================================
    // 🎵 PASSIVE LEVELING / XP SYSTEM (GUILD MESSAGES)
    // ====================================================
    const userId = message.author.id;
    const now = Date.now();
    initUser(userId);

    // Cooldown: Gain XP once every 60 seconds
    if (now - userData[userId].lastXpEarned > 60000) {
        const xpEarned = Math.floor(Math.random() * 16) + 15; // 15-30 XP
        userData[userId].xp += xpEarned;
        userData[userId].lastXpEarned = now;

        // Level-Up Check (XP required = level * 100)
        const xpNeeded = userData[userId].level * 100;
        if (userData[userId].xp >= userData[userId].level * 100) {
            userData[userId].level += 1;
            userData[userId].balance += 50; // Bonus 50 coins on level up
            message.channel.send(`🎉 **Congratulations ${message.author}!** You've reached **Level ${userData[userId].level}** and earned **50 bonus coins**! 🪙`);
        }
        saveData();
    }

    // Check if user is participating in active Number Guessing Game
    if (activeGuessGames.has(userId) && !message.content.startsWith('!')) {
        const game = activeGuessGames.get(userId);
        const userGuess = parseInt(message.content.trim());

        if (!isNaN(userGuess)) {
            game.attempts += 1;
            if (userGuess === game.target) {
                const reward = Math.max(100 - (game.attempts - 1) * 15, 25);
                userData[userId].balance += reward;
                saveData();
                activeGuessGames.delete(userId);
                return message.reply(`🎉 **Correct!** The secret number was **${game.target}**! You guessed it in **${game.attempts}** attempt(s) and won **${reward} coins**! 🪙`);
            } else if (game.attempts >= 6) {
                activeGuessGames.delete(userId);
                return message.reply(`💥 Out of attempts! The correct number was **${game.target}**. Better luck next time!`);
            } else if (userGuess < game.target) {
                return message.reply(`📈 Higher! (Attempt ${game.attempts}/6)`);
            } else {
                return message.reply(`📉 Lower! (Attempt ${game.attempts}/6)`);
            }
        }
    }

    // --- PARSE COMMAND & ARGS ---
    const args = message.content.trim().split(/ +/);
    const command = args.shift().toLowerCase();

    // ----------------------------------------------------
    // 🎫 STAFF TICKET REPLY COMMAND
    // ----------------------------------------------------
    if (command === '!reply') {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
            return message.reply('❌ You do not have permission to reply to support tickets.');
        }

        const targetUserId = args[0];
        const replyText = args.slice(1).join(' ');

        if (!targetUserId || !replyText) {
            return message.reply('⚠️ Usage: `!reply <userId> <your message>`');
        }

        try {
            const targetUser = await client.users.fetch(targetUserId);
            const staffEmbed = {
                color: 0x2ecc71,
                title: '💬 Response from Server Staff',
                description: replyText,
                footer: { text: `Replied by ${message.author.tag} from ${message.guild.name}` },
                timestamp: new Date()
            };

            await targetUser.send({ embeds: [staffEmbed] });
            return message.reply(`✅ Response successfully sent to **${targetUser.tag}**.`);
        } catch (err) {
            return message.reply('❌ Could not send DM to user. They may have closed their DMs.');
        }
    }

    // ----------------------------------------------------
    // 🎵 LEVELING COMMANDS
    // ----------------------------------------------------
    if (command === '!rank' || command === '!level') {
        const target = message.mentions.users.first() || message.author;
        initUser(target.id);

        const targetData = userData[target.id];
        const nextLevelXp = targetData.level * 100;

        const rankEmbed = {
            color: 0x9b59b6,
            title: `📊 Rank & Level Info for ${target.username}`,
            fields: [
                { name: 'Level', value: `\`${targetData.level}\``, inline: true },
                { name: 'XP Progression', value: `\`${targetData.xp} / ${nextLevelXp} XP\``, inline: true },
                { name: 'Coin Balance', value: `\`${targetData.balance} coins\``, inline: true }
            ],
            thumbnail: { url: target.displayAvatarURL({ dynamic: true }) }
        };

        return message.channel.send({ embeds: [rankEmbed] });
    }

    if (command === '!leaderboard' || command === '!lb') {
        const sortedUsers = Object.keys(userData)
            .map(id => ({ id, ...userData[id] }))
            .sort((a, b) => b.level - a.level || b.xp - a.xp)
            .slice(0, 10);

        if (sortedUsers.length === 0) return message.channel.send('No user data available yet!');

        let leaderboardText = '';
        for (let i = 0; i < sortedUsers.length; i++) {
            const u = sortedUsers[i];
            const userObj = await client.users.fetch(u.id).catch(() => null);
            const username = userObj ? userObj.username : `User (${u.id})`;
            leaderboardText += `**#${i + 1}** ${username} — Level ${u.level} (${u.xp} XP)\n`;
        }

        const lbEmbed = {
            color: 0xf1c40f,
            title: '🏆 Server Level Leaderboard',
            description: leaderboardText,
            footer: { text: 'Keep chatting to climb the ranks!' }
        };

        return message.channel.send({ embeds: [lbEmbed] });
    }

    // ----------------------------------------------------
    // 💰 ECONOMY COMMANDS
    // ----------------------------------------------------
    if (command === '!daily') {
        const lastDaily = userData[userId].lastDaily || 0;
        const cooldown = 24 * 60 * 60 * 1000; // 24 hours

        if (now - lastDaily < cooldown) {
            const remainingHours = Math.ceil((cooldown - (now - lastDaily)) / (1000 * 60 * 60));
            return message.reply(`⏰ You have already claimed your daily reward! Please wait **${remainingHours} hours**.`);
        }

        const dailyReward = 100;
        userData[userId].balance += dailyReward;
        userData[userId].lastDaily = now;
        saveData();

        return message.reply(`🪙 You claimed your daily reward of **${dailyReward} coins**! New balance: **${userData[userId].balance} coins**.`);
    }

    if (command === '!balance' || command === '!bal') {
        const target = message.mentions.users.first() || message.author;
        initUser(target.id);
        return message.channel.send(`💰 **${target.username}** currently has **${userData[target.id].balance} coins**.`);
    }

    if (command === '!pay') {
        const recipient = message.mentions.users.first();
        const amount = parseInt(args[1]);

        if (!recipient || recipient.bot || recipient.id === userId) {
            return message.reply('❌ Please specify a valid server member to pay.');
        }
        if (isNaN(amount) || amount <= 0) {
            return message.reply('❌ Please enter a valid positive number of coins.');
        }

        if (userData[userId].balance < amount) {
            return message.reply('❌ You do not have enough coins to complete this transfer.');
        }

        initUser(recipient.id);
        userData[userId].balance -= amount;
        userData[recipient.id].balance += amount;
        saveData();

        return message.channel.send(`💸 **${message.author.username}** transferred **${amount} coins** to **${recipient.username}**!`);
    }

    if (command === '!slots') {
        const bet = parseInt(args[0]);
        if (isNaN(bet) || bet <= 0) {
            return message.reply('🎰 Usage: `!slots <amount>` (Must be greater than 0)');
        }
        if (userData[userId].balance < bet) {
            return message.reply('🎰 You do not have enough coins to place that bet.');
        }

        const symbols = ['🍒', '🍋', '🍇', '💎', '7️⃣'];
        const reel1 = symbols[Math.floor(Math.random() * symbols.length)];
        const reel2 = symbols[Math.floor(Math.random() * symbols.length)];
        const reel3 = symbols[Math.floor(Math.random() * symbols.length)];

        let winnings = 0;
        let resultMsg = '';

        if (reel1 === reel2 && reel2 === reel3) {
            winnings = bet * 5;
            resultMsg = `🎉 **JACKPOT!** You matched 3 symbols and won **${winnings} coins**!`;
        } else if (reel1 === reel2 || reel2 === reel3 || reel1 === reel3) {
            winnings = bet * 2;
            resultMsg = `✨ **WIN!** You matched 2 symbols and won **${winnings} coins**!`;
        } else {
            winnings = -bet;
            resultMsg = `💔 You lost **${bet} coins**. Better luck next time!`;
        }

        userData[userId].balance += winnings;
        saveData();

        const slotEmbed = {
            color: winnings > 0 ? 0x2ecc71 : 0xe74c3c,
            title: '🎰 Slot Machine',
            description: `[ ${reel1} | ${reel2} | ${reel3} ]\n\n${resultMsg}`,
            footer: { text: `New Balance: ${userData[userId].balance} coins` }
        };

        return message.channel.send({ embeds: [slotEmbed] });
    }

    if (command === '!shop') {
        const shopEmbed = {
            color: 0x9b59b6,
            title: '🛍️ Server Item & Role Shop',
            description: 'Earn coins by chatting and playing mini-games to spend here!',
            fields: [
                { name: '⭐ VIP Role', value: '• `1,000 Coins` - Unlocks exclusive server perk channel access.' },
                { name: '🎨 Custom Color Role', value: '• `2,500 Coins` - Get a unique colored role of your choice.' },
                { name: '🚀 Server Booster Tag', value: '• `5,000 Coins` - Premium chat rank icon.' }
            ],
            footer: { text: 'To purchase an item, contact server staff or use saved balance.' }
        };
        return message.channel.send({ embeds: [shopEmbed] });
    }

    // ----------------------------------------------------
    // 🎭 FUN & GAMES COMMANDS
    // ----------------------------------------------------

    // 🃏 BLACKJACK / TABLE GAME
    if (command === '!blackjack' || command === '!bj') {
        const bet = parseInt(args[0]);
        if (isNaN(bet) || bet <= 0) {
            return message.reply('🃏 Usage: `!blackjack <bet_amount>`');
        }
        if (userData[userId].balance < bet) {
            return message.reply('❌ You do not have enough coins to place that bet.');
        }

        const getCard = () => Math.floor(Math.random() * 10) + 1;
        const playerCard1 = getCard();
        const playerCard2 = getCard();
        const playerTotal = playerCard1 + playerCard2;

        const dealerCard1 = getCard();
        const dealerCard2 = getCard();
        const dealerTotal = dealerCard1 + dealerCard2;

        let result = '';
        let profit = 0;

        if (playerTotal > 21) {
            result = '💥 You Busted!';
            profit = -bet;
        } else if (dealerTotal > 21 || playerTotal > dealerTotal) {
            result = '🎉 You Won!';
            profit = bet;
        } else if (playerTotal === dealerTotal) {
            result = '👔 Push! It\'s a tie.';
            profit = 0;
        } else {
            result = '💔 Dealer Wins!';
            profit = -bet;
        }

        userData[userId].balance += profit;
        saveData();

        const bjEmbed = {
            color: profit > 0 ? 0x2ecc71 : (profit < 0 ? 0xe74c3c : 0xf1c40f),
            title: '🃏 Blackjack Hand Results',
            fields: [
                { name: 'Your Cards', value: `\`${playerCard1} + ${playerCard2}\` (Total: **${playerTotal}**)`, inline: true },
                { name: 'Dealer Cards', value: `\`${dealerCard1} + ${dealerCard2}\` (Total: **${dealerTotal}**)`, inline: true },
                { name: 'Outcome', value: `${result}\n${profit >= 0 ? `+${profit}` : profit} coins` }
            ],
            footer: { text: `Updated Balance: ${userData[userId].balance} coins` }
        };

        return message.channel.send({ embeds: [bjEmbed] });
    }

    // 🧠 TRIVIA GAME
    if (command === '!trivia') {
        const questions = [
            { q: 'Which planet in our solar system is known as the Red Planet?', a: 'mars' },
            { q: 'What is the chemical symbol for Gold?', a: 'au' },
            { q: 'Which programming language shares its name with an island in Indonesia?', a: 'java' },
            { q: 'How many sides does an octagon have?', a: '8' },
            { q: 'What is the capital city of Japan?', a: 'tokyo' }
        ];

        const randomQ = questions[Math.floor(Math.random() * questions.length)];
        message.channel.send(`🧠 **Trivia Time!** You have 15 seconds to answer:\n> **${randomQ.q}**`);

        const filter = m => !m.author.bot;
        const collector = message.channel.createMessageCollector({ filter, time: 15000 });

        let answered = false;
        collector.on('collect', m => {
            if (m.content.trim().toLowerCase() === randomQ.a) {
                answered = true;
                collector.stop();
                initUser(m.author.id);
                userData[m.author.id].balance += 40;
                saveData();
                return m.reply(`🎉 **Correct answer!** You won **40 coins**! 🪙`);
            }
        });

        collector.on('end', () => {
            if (!answered) {
                message.channel.send(`⏰ Time's up! The correct answer was **${randomQ.a.toUpperCase()}**.`);
            }
        });
        return;
    }

    // 🎯 NUMBER GUESSING GAME
    if (command === '!guess') {
        if (activeGuessGames.has(userId)) {
            return message.reply('⚠️ You already have an active guessing game! Reply with a number between 1 and 100.');
        }

        const targetNumber = Math.floor(Math.random() * 100) + 1;
        activeGuessGames.set(userId, { target: targetNumber, attempts: 0 });

        return message.reply('🎯 **Guess the number,** I have picked a number between **1 and 100**. If correct, you get some coins cause your a brokeie (and you only have 6 attempts!)');
    }

    // 🪙 ENHANCED COIN FLIP (WITH OPTIONAL GAMBLING)
    if (command === '!coinflip' || command === '!cf') {
        const bet = parseInt(args[0]);
        const choice = args[1]?.toLowerCase();

        // Standard free coin flip
        if (isNaN(bet)) {
            const outcome = Math.random() < 0.5 ? 'Heads 🪙' : 'Tails 🪙';
            return message.reply(`🪙 You flipped: **${outcome}**!`);
        }

        // Bet coin flip
        if (!['heads', 'tails', 'h', 't'].includes(choice)) {
            return message.reply('🪙 Usage for betting: `!cf <amount> <heads|tails>`');
        }
        if (userData[userId].balance < bet || bet <= 0) {
            return message.reply('❌ Invalid bet amount or insufficient coins.');
        }

        const isHeads = Math.random() < 0.5;
        const result = isHeads ? 'heads' : 'tails';
        const userChoice = (choice === 'h' || choice === 'heads') ? 'heads' : 'tails';

        if (userChoice === result) {
            userData[userId].balance += bet;
            saveData();
            return message.reply(`🪙 It landed on **${result.toUpperCase()}**! You won **${bet} coins**! 🎉`);
        } else {
            userData[userId].balance -= bet;
            saveData();
            return message.reply(`🪙 It landed on **${result.toUpperCase()}**! You lost **${bet} coins**. 💔`);
        }
    }

    if (command === '!8ball') {
        const question = args.join(' ');
        if (!question) return message.reply('🎱 Please ask a full question!');

        const responses = [
            'It is certain.', 'Without a doubt.', 'Most likely.', 'Outlook good.',
            'Reply hazy, try again.', 'Ask again later.', 'Better not tell you now.',
            'Don\'t count on it.', 'My reply is no.', 'Very doubtful.'
        ];
        const answer = responses[Math.floor(Math.random() * responses.length)];
        return message.reply(`🎱 **Question:** ${question}\n**Answer:** ${answer}`);
    }

    if (command === '!roll') {
        const roll = Math.floor(Math.random() * 6) + 1;
        return message.reply(`🎲 You rolled a **${roll}**!`);
    }

    if (command === '!avatar') {
        const target = message.mentions.users.first() || message.author;
        const avatarEmbed = {
            color: 0x3498db,
            title: `🖼️ ${target.username}'s Avatar`,
            image: { url: target.displayAvatarURL({ dynamic: true, size: 1024 }) }
        };
        return message.channel.send({ embeds: [avatarEmbed] });
    }

    if (command === '!poll') {
        const question = args.join(' ');
        if (!question) return message.reply('📊 Usage: `!poll <Your Question Here>`');

        const pollEmbed = {
            color: 0x3498db,
            title: '📊 Server Poll',
            description: question,
            footer: { text: `Poll started by ${message.author.username}` }
        };

        const pollMsg = await message.channel.send({ embeds: [pollEmbed] });
        await pollMsg.react('👍');
        await pollMsg.react('👎');
        return;
    }

    if (command === '!rps') {
        const choices = ['rock', 'paper', 'scissors'];
        const userChoice = args[0]?.toLowerCase();

        if (!choices.includes(userChoice)) {
            return message.reply('🎮 Usage: `!rps rock`, `!rps paper`, or `!rps scissors`');
        }

        const botChoice = choices[Math.floor(Math.random() * choices.length)];
        let result = '';

        if (userChoice === botChoice) result = "It's a tie!";
        else if (
            (userChoice === 'rock' && botChoice === 'scissors') ||
            (userChoice === 'paper' && botChoice === 'rock') ||
            (userChoice === 'scissors' && botChoice === 'paper')
        ) {
            result = 'You win! 🎉';
        } else {
            result = 'Kaleia wins! 🤖';
        }

        return message.reply(`🎮 You chose **${userChoice}**, Kaleia chose **${botChoice}**. **${result}**`);
    }

    // ----------------------------------------------------
    // 📊 SERVER INFO & UTILITY COMMANDS
    // ----------------------------------------------------
    if (command === '!serverinfo') {
        const guild = message.guild;
        const serverEmbed = {
            color: 0x3498db,
            title: `📊 ${guild.name} Server Stats`,
            thumbnail: { url: guild.iconURL({ dynamic: true }) },
            fields: [
                { name: '👑 Owner', value: `<@${guild.ownerId}>`, inline: true },
                { name: '👥 Total Members', value: `\`${guild.memberCount}\``, inline: true },
                { name: '💬 Channels', value: `\`${guild.channels.cache.size}\``, inline: true },
                { name: '📅 Created On', value: `\`${guild.createdAt.toDateString()}\``, inline: true }
            ]
        };
        return message.channel.send({ embeds: [serverEmbed] });
    }

    if (command === '!userinfo') {
        const member = message.mentions.members.first() || message.member;
        const userEmbed = {
            color: 0x3498db,
            title: `👤 ${member.user.username}'s User Info`,
            thumbnail: { url: member.user.displayAvatarURL({ dynamic: true }) },
            fields: [
                { name: 'ID', value: `\`${member.id}\``, inline: true },
                { name: 'Joined Server', value: `\`${member.joinedAt.toDateString()}\``, inline: true },
                { name: 'Account Created', value: `\`${member.user.createdAt.toDateString()}\``, inline: true }
            ]
        };
        return message.channel.send({ embeds: [userEmbed] });
    }

    if (command === '!weather') {
        const location = args.join(' ');
        if (!location) {
            const reports = await Promise.all(
                DEFAULT_WEATHER_LOCATIONS.map(loc => getWeather(loc))
            );
            return message.reply(`🌤️ **Here is the current weather for your location, if your location is not listed, DM @TriLiCiT to have it added or search for it by using !weather zipcode/or search city, ST:**\n${reports.join('\n')}`);
        }
        const report = await getWeather(location);
        return message.reply(`🌤️ **Current Weather:**\n${report}`);
    }

    // ----------------------------------------------------
    // 🤖 GEMINI AI CHAT COMMAND
    // ----------------------------------------------------
    const isMentioned = message.mentions.has(client.user) && !message.mentions.everyone;
    if (command === '!ask' || isMentioned) {
        let userPrompt = message.content;
        if (command === '!ask') {
            userPrompt = args.join(' ');
        } else {
            userPrompt = userPrompt.replace(/<@!?\d+>/g, '').trim();
        }

        if (!userPrompt) {
            return message.reply('Hit me with a question. Example: `!ask How do I convert C to F?`');
        }

        // Per-user cooldown so nobody can spam the Gemini API
        const askNow = Date.now();
        const lastAsk = askCooldowns.get(message.author.id) || 0;
        if (askNow - lastAsk < ASK_COOLDOWN_MS) {
            const waitSecs = Math.ceil((ASK_COOLDOWN_MS - (askNow - lastAsk)) / 1000);
            return message.reply(`⏳ Slow down! Try again in ${waitSecs}s.`);
        }
        askCooldowns.set(message.author.id, askNow);

        try {
            await message.channel.sendTyping();
            const response = await ai.models.generateContent({
                model: 'gemini-3.6-flash',
                contents: userPrompt,
                config: { systemInstruction: KALEIA_SYSTEM_PROMPT },
            });

            // Gemini can return empty text (e.g. a blocked response), so guard against it
            const replyText = (response.text || '').trim();
            if (!replyText) {
                return message.reply("🤔 I couldn't come up with a response to that one. Try rephrasing it!");
            }

            // Send long answers as multiple messages instead of cutting them off
            const chunks = splitMessage(replyText);
            await message.reply(chunks[0]);
            for (const chunk of chunks.slice(1)) {
                await message.channel.send(chunk);
            }
            return;
        } catch (error) {
            console.error('Gemini API Error:', error);
            return message.reply('⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again later!');
        }
    }

    // ----------------------------------------------------
    // 🛡️ MODERATION COMMANDS
    // ----------------------------------------------------
    if (command === '!kick') {
        if (!message.member.permissions.has(PermissionFlagsBits.KickMembers)) {
            return message.reply('❌ You do not have permission to kick members.');
        }
        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply('⚠️ Please mention a valid member to kick.');
        if (!targetMember.kickable) return message.reply('❌ Cannot kick this user due to role hierarchy.');

        const reason = args.slice(1).join(' ') || 'No reason provided';
        await targetMember.kick(reason);
        return message.channel.send(`👢 Successfully kicked **${targetMember.user.tag}** | Reason: ${reason}`);
    }

    if (command === '!clear') {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
            return message.reply('❌ You do not have permission to delete messages.');
        }
        const amount = parseInt(args[0]);
        if (isNaN(amount) || amount < 1 || amount > 99) {
            return message.reply('⚠️ Please enter a number between 1 and 99.');
        }

        await message.channel.bulkDelete(amount + 1, true);
        const msg = await message.channel.send(`🧹 Deleted **${amount}** messages.`);
        return setTimeout(() => msg.delete().catch(() => {}), 3000);
    }

    // ----------------------------------------------------
    // !about / !help COMMAND
    // ----------------------------------------------------
    if (command === '!about' || command === '!help') {
        const aboutEmbed = {
            color: 0x3498db,
            title: '🤖 About Kaleia',
            description: `Hello ${message.author}! **Kaleia** is a multi-purpose Discord bot designed with love to enhance your server experience with Gemini, weather updates, DM support, server economy, interactive mini-games, and moderation tools. Built with love by TriLiCiT!`,
            fields: [
                {
                    name: '🎮 Interactive Mini-Games',
                    value: '• `!blackjack <bet>` - Play a hand of Blackjack vs Dealer\n• `!trivia` - You think your a know-it-all?\n• `!guess` - Guess the number fool!\n• `!cf <bet> <heads|tails>` - Bet on a coin flip\n• `!slots <amount>` - Be a fool & play SLOTS!'
                },
                {
                    name: '🎫 DM & Support System',
                    value: '• **DM the bot** to create a private message for TriLiCiT. \n• `!reply <userId> <msg>` - TriLiCiT will respond with 24/hrs if needed.'
                },
                {
                    name: '🎵 Leveling & XP',
                    value: '• `!rank [@user]` - Check level & XP\n• `!leaderboard` - View top server chatters'
                },
                {
                    name: '💰 Virtual Economy',
                    value: '• `!daily` - Claim daily coin bonus\n• `!balance [@user]` - Check coins\n• `!pay @user <amount>` - Transfer coins\n• `!shop` - View server shop'
                },
                 {
                    name: '🤖 Gemini AI',
                    value: '• `!ask <question>` or `@Kaleia <question>` - Kaleia is currently binded with Gemini-3.6-Flash-Extended! `Please NOTE that due to Discord restrictions, Kaleias feedback within the server can and will be limited. If you need further details, please **DM Kaleia** your question.`'
                },
                {
                    name: '🎭 Fun & Utilities',
                    value: '• `!8ball <question>` | `!roll` | `!avatar` | `!poll` | `!rps`'
                },
                {
                    name: '📊 Server Info & Weather',
                    value: '• `!serverinfo` | `!userinfo` | `!weather [city]`'
                },
                {
                    name: '🛡️ Moderation',
                    value: '• `!kick @user [reason]` | `!clear <1-99>`'
                }
            ],
            footer: { text: 'Developed by TriLiCiT.' }
        };

        return message.channel.send({ content: `${message.author}`, embeds: [aboutEmbed] });
    }
});

// Login Bot
client.login(process.env.DISCORD_TOKEN);