// All ! commands, DM handling, passive XP, and number-guess answers (the messageCreate listener)
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { AI_ALLOWED_MENTIONS, SEARCH_BY_DEFAULT, askGemini, checkAskCooldown, clearHistory, getImageParts } = require('../ai');
const { aiHistoryKey, answerInThread, closeFromCommand, handleFollowUp, isAnswerThread, isFollowUpForKaleia, openAnswerThread, shouldUseAnswerThread } = require('../answers');
const { birthdayViewText } = require('../birthdays');
const { client } = require('../client');
const { buildRankEmbed, claimDaily, claimWeekly, dailyClaimEmbed, dailyCooldownMessage, doWork, giftCoins } = require('../economy');
const { blackjackStartProblem, startBlackjack } = require('../games/blackjack');
const { activeGuessGames, getGuessGame } = require('../games/guess');
const { spinSlots } = require('../games/slots');
const { isReplyToTrivia, parseTriviaArgs, runTrivia, triviaStartProblem } = require('../games/trivia');
const { buildAboutEmbed } = require('../help');
const { banUser, kickMember, logModAction, removeTimeout, sendAsBot, timeoutMember, warnMember, warningsText } = require('../moderation');
const { addReminder, reminderProblem } = require('../reminders');
const { initUser, saveData, userData } = require('../storage');
const { DEFAULT_SUMMARY_MESSAGES, MAX_SUMMARY_MESSAGES, checkSummarizeCooldown, summarizeChannel } = require('../summaries');
const { createThreadFor } = require('../threads');
const { isStaff } = require('../staff');
const { linkCodeText } = require('../siteBridge');
const { createSuggestion } = require('../suggestions');
const { closeTicket, forwardSupportTicket, replyToTicket, ticketUserForThread } = require('../tickets');
const { parseDuration, splitMessage } = require('../utils');
const { DEFAULT_WEATHER_LOCATIONS, getWeather } = require('../weather');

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
            return message.reply({ embeds: [buildRankEmbed(message.author, userStats, '📊 Your Private Rank')] });
        }

        if (command === '!balance' || command === '!bal') {
            return message.reply(`💰 **Private Balance:** You currently have **${userStats.balance} coins**.`);
        }

        // A private code to link their family website account (siteBridge.js)
        if (command === '!linksite') return message.reply(linkCodeText(message.author.id));

        // The member closes their own support ticket
        if (command === '!close') {
            const result = await closeTicket(message.author.id, null, null);
            if (result.error) return message.reply('📭 You don\'t have an open ticket. Send me a normal message to open one.');
            return message.reply({
                content: `🔒 Your ticket is closed. Thanks! Send me a new message any time if you need help again.${result.memberFile ? '\n📄 Here\'s a copy of our conversation.' : ''}`,
                files: result.memberFile ? [result.memberFile] : []
            });
        }

        // Any other ! command is a command, not a support request, so don't turn it into a ticket
        if (command.startsWith('!')) {
            return message.reply("💡 In DMs I understand `!rank`, `!balance`, `!linksite`, and `!close` (closes your support ticket). You can also use slash commands here like `/ask`, `/remind`, and `/weather`.\nTo reach the staff, just send me a normal message (no `!`) and I'll forward it.");
        }

        // Forward DM message as a Support Ticket to the mod log
        return forwardSupportTicket(message);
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
        if (userData[userId].xp >= userData[userId].level * 100) {
            userData[userId].level += 1;
            userData[userId].balance += 50; // Bonus 50 coins on level up
            // Level-ups are sent privately by DM so the channel isn't spammed
            const newLevel = userData[userId].level;
            message.author.send(`🎉 **Congratulations!** You've reached **Level ${newLevel}** in **${message.guild.name}** and earned **50 bonus coins**! 🪙`)
                .catch(() => console.log(`Could not DM level-up to ${message.author.tag} (DMs closed).`));
        }
        saveData();
    }

    // Check if user is participating in active Number Guessing Game
    // Only a message that is just a number counts as a guess ("3 of us are online" doesn't)
    const game = getGuessGame(userId);
    if (game && /^\d{1,3}$/.test(message.content.trim())) {
        const userGuess = parseInt(message.content.trim(), 10);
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

    // ----------------------------------------------------
    // 🧵 FOLLOW-UPS IN ANSWER THREADS (no @mention needed)
    // ----------------------------------------------------
    if (isFollowUpForKaleia(message)) {
        return handleFollowUp(message);
    }

    // --- PARSE COMMAND & ARGS ---
    const args = message.content.trim().split(/ +/);
    const command = args.shift().toLowerCase();

    // ----------------------------------------------------
    // 🎫 STAFF TICKET REPLY COMMAND
    // ----------------------------------------------------
    if (command === '!reply') {
        if (!isStaff(message.member)) {
            return message.reply('❌ You do not have permission to reply to support tickets.');
        }

        // Inside a ticket thread the member is known, so `!reply <message>` is enough
        const threadUser = ticketUserForThread(message.channel.id);
        const hasId = /^\d{17,20}$/.test(args[0] || '');
        const targetUserId = hasId ? args[0] : threadUser;
        const replyText = (hasId ? args.slice(1) : args).join(' ');

        if (!targetUserId || !replyText) {
            return message.reply('⚠️ Usage: `!reply <message>` inside a ticket thread, or `!reply <userId> <message>` anywhere.');
        }

        const result = await replyToTicket(message.author, message.guild, targetUserId, replyText);
        return message.reply(result.error || result.text);
    }

    // ----------------------------------------------------
    // 🎵 LEVELING COMMANDS
    // ----------------------------------------------------
    if (command === '!rank' || command === '!level') {
        const target = message.mentions.users.first() || message.author;
        initUser(target.id);
        return message.channel.send({ embeds: [buildRankEmbed(target, userData[target.id])] });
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
        const result = claimDaily(userId);
        if (!result.claimed) return message.reply(dailyCooldownMessage(result));
        return message.reply({ embeds: [dailyClaimEmbed(result)] });
    }

    if (command === '!balance' || command === '!bal') {
        const target = message.mentions.users.first() || message.author;
        initUser(target.id);
        return message.channel.send(`💰 **${target.username}** currently has **${userData[target.id].balance} coins**.`);
    }

    if (command === '!suggest') {
        const result = await createSuggestion(message.member, args.join(' '));
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!work') {
        return message.reply(doWork(userId));
    }

    if (command === '!weekly') {
        return message.reply(claimWeekly(userId));
    }

    // !gift @user <amount> [message]
    if (command === '!gift') {
        const recipient = message.mentions.users.first();
        const amount = parseInt(args[1], 10);
        if (!recipient || isNaN(amount)) return message.reply('🎁 Usage: `!gift @user <amount> [message]`');
        const result = await giftCoins(message.author, recipient, amount, args.slice(2).join(' '));
        return message.reply(result.error || result.text);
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
        return message.channel.send({ embeds: [spinSlots(userId, bet)] });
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
        const problem = blackjackStartProblem(userId, bet);
        if (problem) return message.reply(problem);

        return startBlackjack(message.author, bet, (payload) => message.reply(payload));
    }

    // 🧠 TRIVIA GAME
    // !trivia [topic] [easy|medium|hard], e.g. `!trivia`, `!trivia hard`, `!trivia star wars easy`
    if (command === '!trivia') {
        const { topic, difficulty } = parseTriviaArgs(args);
        const problem = triviaStartProblem(message.channel.id, userId);
        if (problem) return message.reply(problem);

        await message.channel.sendTyping().catch(() => {});
        return runTrivia(message.channel, { topic, difficulty }, (content) => message.channel.send(content));
    }

    // 🎯 NUMBER GUESSING GAME
    if (command === '!guess') {
        if (getGuessGame(userId)) {
            return message.reply('⚠️ You already have an active guessing game! Reply with a number between 1 and 100.');
        }

        const targetNumber = Math.floor(Math.random() * 100) + 1;
        activeGuessGames.set(userId, { target: targetNumber, attempts: 0, startedAt: Date.now() });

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
            image: { url: target.displayAvatarURL({ size: 1024 }) }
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
            ...(guild.iconURL() ? { thumbnail: { url: guild.iconURL() } } : {}),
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
            thumbnail: { url: member.user.displayAvatarURL() },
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
    // ----------------------------------------------------
    // 🧠 MEMORY, 📝 SUMMARIES & ⏰ REMINDERS
    // ----------------------------------------------------
    if (command === '!done') {
        return closeFromCommand(message.member, message.channel, (content) =>
            message.reply({ content, allowedMentions: { parse: [], repliedUser: false } }));
    }

    if (command === '!forget') {
        const hadHistory = clearHistory(aiHistoryKey(message.channel.id, message.author.id));
        return message.reply(hadHistory
            ? "🧹 Done! I've forgotten our conversation in this channel."
            : "🧠 We don't have an active conversation in this channel, so there's nothing to forget.");
    }

    if (command === '!summarize') {
        const count = args[0] ? parseInt(args[0], 10) : DEFAULT_SUMMARY_MESSAGES;
        if (!Number.isInteger(count) || count < 5 || count > MAX_SUMMARY_MESSAGES) {
            return message.reply(`Usage: \`!summarize [5-${MAX_SUMMARY_MESSAGES}]\`. I'll recap that many recent messages (default ${DEFAULT_SUMMARY_MESSAGES}).`);
        }

        const waitSecs = checkSummarizeCooldown(message.author.id);
        if (waitSecs) return message.reply(`⏳ Slow down! Try again in ${waitSecs}s.`);

        try {
            await message.channel.sendTyping();
            const result = await summarizeChannel(message.channel, count);
            if (result.error) return message.reply(result.error);

            const chunks = splitMessage(result.text);
            await message.reply({ content: chunks[0], allowedMentions: AI_ALLOWED_MENTIONS });
            for (const chunk of chunks.slice(1)) {
                await message.channel.send({ content: chunk, allowedMentions: AI_ALLOWED_MENTIONS });
            }
            return;
        } catch (error) {
            console.error('Summarize error:', error);
            return message.reply('⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again later!');
        }
    }

    if (command === '!remind') {
        if (!args[0]) {
            return message.reply('Usage: `!remind <time> <message>`. Example: `!remind 30m take the pizza out` (times like `30m`, `2h`, `1d`, `1h30m`).');
        }
        const durationMs = parseDuration(args[0]);
        const reminderText = args.slice(1).join(' ').trim();
        const problem = reminderProblem(message.author.id, durationMs, reminderText);
        if (problem) return message.reply(problem);

        const reminder = addReminder({ userId: message.author.id, channelId: message.channel.id, message: reminderText, durationMs, dm: false });
        const when = Math.floor(reminder.dueAt / 1000);
        return message.reply({
            content: `⏰ Got it! I'll remind you <t:${when}:R> (<t:${when}:f>):\n> ${reminderText}\nManage your reminders with \`/reminders\`.`,
            allowedMentions: { parse: [], repliedUser: true }
        });
    }

    if (command === '!say') {
        if (!message.member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
            return message.reply('❌ You do not have permission to use this command.');
        }

        // Optional channel as the first word: !say #announcements Hello everyone!
        const channelMatch = args[0]?.match(/^<#(\d+)>$/);
        const target = channelMatch ? message.guild.channels.cache.get(channelMatch[1]) : message.channel;
        const text = args.slice(channelMatch ? 1 : 0).join(' ').trim();
        if (!text) return message.reply('Usage: `!say [#channel] <message>`');

        const result = await sendAsBot(message.member, target, text);
        if (result.error) return message.reply(result.error);

        // Tidy up: remove the command message when posting in the same channel, otherwise confirm
        if (target.id === message.channel.id) {
            await message.delete().catch(() => {});
        } else {
            await message.reply(`✅ Sent in <#${target.id}>.`);
        }
        return;
    }

    // 🏡 Link code for the family website: sent by DM so nobody else in the channel can use it
    if (command === '!linksite') {
        const sent = await message.author.send(linkCodeText(message.author.id)).catch(() => null);
        return message.reply(sent ? '📬 I sent your website link code in a DM.' : '❌ I couldn\'t DM you. Use `/linksite` instead (only you will see the code).');
    }

    if (command === '!thread') {
        const name = args.join(' ').trim();
        if (!name) {
            return message.reply('Usage: `!thread <name>`. Use `/thread create` for private threads and more options.');
        }
        const result = await createThreadFor(message.member, message.channel, { name });
        if (result.error) return message.reply(result.error);
        return message.reply({ content: `🧵 Created ${result.thread}!`, allowedMentions: { parse: [], repliedUser: true } });
    }

    let isMentioned = message.mentions.has(client.user) && !message.mentions.everyone;
    // Hitting Reply on a trivia question counts as pinging Kaleia, but that's a trivia answer, not a question.
    // Only skip it when they didn't actually type @Kaleia (typing it still asks her a question like normal).
    if (isMentioned && !new RegExp(`<@!?${client.user.id}>`).test(message.content) && await isReplyToTrivia(message)) {
        isMentioned = false;
    }
    if (command === '!ask' || command === '!search' || isMentioned) {
        let userPrompt = message.content;
        if (command === '!ask' || command === '!search') {
            userPrompt = args.join(' ');
        } else {
            userPrompt = userPrompt.replace(/<@!?\d+>/g, '').trim();
        }

        // Images attached to the message (optional)
        const { images, problem } = getImageParts(message.attachments.values());
        if (problem) return message.reply(problem);

        if (!userPrompt) {
            if (images.length === 0) {
                return message.reply('Hit me with a question. Example: `!ask How do I convert C to F?`\nYou can attach an image to ask about it, or use `!search <question>` for live Google results.');
            }
            userPrompt = 'Describe this image.';
        }

        // Per-user cooldown so nobody can spam the Gemini API
        const waitSecs = checkAskCooldown(message.author.id);
        if (waitSecs) return message.reply(`⏳ Slow down! Try again in ${waitSecs}s.`);

        const useSearch = command === '!search' || SEARCH_BY_DEFAULT;

        // Already in an answer thread: answer right here, with the thread's shared memory
        if (isAnswerThread(message.channel.id)) {
            return answerInThread(message.channel, message.member, { prompt: userPrompt, images, useSearch, replyTo: message });
        }

        // Move the question into its own thread in #kaleia-answers and leave a link here
        if (shouldUseAnswerThread(message.channel)) {
            const result = await openAnswerThread(message.member, message.channel, userPrompt, images.length);
            if (result.thread) {
                await message.reply({ content: `🧵 Answering in ${result.thread}!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
                return answerInThread(result.thread, message.member, { prompt: userPrompt, images, useSearch });
            }
            console.warn(`Answer thread failed (${result.error}), answering in the channel instead.`);
        }

        try {
            await message.channel.sendTyping();
            const replyText = await askGemini({ prompt: userPrompt, images, useSearch, historyKey: `${message.channel.id}:${message.author.id}` });
            if (!replyText) {
                return message.reply("🤔 I couldn't come up with a response to that one. Try rephrasing it!");
            }

            // Send long answers as multiple messages instead of cutting them off
            const chunks = splitMessage(replyText);
            await message.reply({ content: chunks[0], allowedMentions: AI_ALLOWED_MENTIONS });
            for (const chunk of chunks.slice(1)) {
                await message.channel.send({ content: chunk, allowedMentions: AI_ALLOWED_MENTIONS });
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
        const result = await kickMember(message.member, targetMember, args.slice(1).join(' '));
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!birthday' || command === '!bday') {
        const target = message.mentions.users.first() || message.author;
        return message.reply({ content: birthdayViewText(target, target.id === message.author.id), allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!warn') {
        if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
            return message.reply('❌ Warning members needs the **Timeout Members** permission.');
        }
        const targetMember = message.mentions.members.first();
        const reason = args.slice(1).join(' ').trim();
        if (!targetMember || !reason) return message.reply('⚠️ Usage: `!warn @user <reason>`');
        const result = await warnMember(message.member, targetMember, reason);
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!warnings') {
        if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
            return message.reply('❌ Viewing warnings needs the **Timeout Members** permission.');
        }
        const target = message.mentions.users.first();
        if (!target) return message.reply('⚠️ Usage: `!warnings @user`');
        return message.reply({ content: warningsText(message.guild.id, target), allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!timeout' || command === '!mute') {
        if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
            return message.reply('❌ You need the **Timeout Members** permission.');
        }
        const targetMember = message.mentions.members.first();
        const durationMs = parseDuration(args[1] || '');
        if (!targetMember || durationMs === null) {
            return message.reply('⚠️ Usage: `!timeout @user <time> [reason]`. Example: `!timeout @user 10m spamming` (max 28d).');
        }
        const result = await timeoutMember(message.member, targetMember, durationMs, args.slice(2).join(' '));
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!untimeout' || command === '!unmute') {
        if (!message.member.permissions.has(PermissionFlagsBits.ModerateMembers)) {
            return message.reply('❌ You need the **Timeout Members** permission.');
        }
        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply('⚠️ Usage: `!untimeout @user [reason]`');
        const result = await removeTimeout(message.member, targetMember, args.slice(1).join(' '));
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!ban') {
        if (!message.member.permissions.has(PermissionFlagsBits.BanMembers)) {
            return message.reply('❌ You need the **Ban Members** permission.');
        }
        const target = message.mentions.users.first();
        if (!target) return message.reply('⚠️ Usage: `!ban @user [reason]`');
        const result = await banUser(message.member, target, args.slice(1).join(' '), 0);
        return message.reply({ content: result.error || result.text, allowedMentions: { parse: [], repliedUser: true } });
    }

    if (command === '!clear') {
        if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
            return message.reply('❌ You do not have permission to delete messages.');
        }
        const amount = parseInt(args[0]);
        if (isNaN(amount) || amount < 1 || amount > 99) {
            return message.reply('⚠️ Please enter a number between 1 and 99.');
        }

        let deleted;
        try {
            deleted = await message.channel.bulkDelete(amount + 1, true);
        } catch (err) {
            console.error('Clear error:', err);
            return message.reply('⚠️ I couldn\'t delete messages here. I need the **Manage Messages** and **Read Message History** permissions in this channel.').catch(() => {});
        }
        const msg = await message.channel.send(`🧹 Deleted **${Math.max(deleted.size - 1, 0)}** messages.`);
        logModAction(message.guild, { action: '🧹 Messages cleared', moderator: message.author, extra: `${Math.max(deleted.size - 1, 0)} messages in <#${message.channel.id}>` });
        return setTimeout(() => msg.delete().catch(() => {}), 3000);
    }

    // ----------------------------------------------------
    // !about / !help COMMAND
    // ----------------------------------------------------
    if (command === '!about' || command === '!help') {
        const aboutEmbed = buildAboutEmbed(message.author);

        return message.channel.send({ content: `${message.author}`, embeds: [aboutEmbed] });
    }
});
