// Slash command handlers, command registration, and the interactionCreate listener
const { PermissionFlagsBits } = require('discord.js');
const { AI_ALLOWED_MENTIONS, SEARCH_BY_DEFAULT, askGemini, checkAskCooldown, clearHistory, getImageParts } = require('../ai');
const { ANSWER_CLOSE_BUTTON_PREFIX, aiHistoryKey, answerInThread, closeFromCommand, handleAnswerCloseButton, openAnswerThread, shouldUseAnswerThread } = require('../answers');
const { handleAskModal, handleMessageContextMenu } = require('../askKaleia');
const { AUTOMOD_BUTTON_PREFIX, automodSubcommands, handleAutomodButton } = require('../automod');
const { AUTORESPONDER_MODAL_PREFIX, autoresponderSubcommands, handleAutoresponderModal } = require('../autoResponders');
const { onlineSubcommands } = require('../online');
const { birthdaySubcommands } = require('../birthdays');
const { client } = require('../client');
const { slashCommands } = require('./definitions');
const { buildRankEmbed, claimDaily, claimWeekly, dailyClaimEmbed, dailyCooldownMessage, doWork, giftCoins } = require('../economy');
const { feedSubcommands } = require('../feeds');
const { blackjackStartProblem, startBlackjack } = require('../games/blackjack');
const { activeGuessGames, getGuessGame } = require('../games/guess');
const { spinSlots } = require('../games/slots');
const { runTrivia, triviaStartProblem } = require('../games/trivia');
const { buildAboutEmbed } = require('../help');
const { banUser, clearWarnings, kickMember, logModAction, removeTimeout, sendAsBot, timeoutMember, unbanUser, warnMember, warningsText } = require('../moderation');
const { addReminder, reminderProblem, removeReminders, userReminders } = require('../reminders');
const { SCHEDULE_MODAL_PREFIX, handleScheduleModal, scheduleSubcommands } = require('../scheduler');
const { linkCodeText } = require('../siteBridge');
const { initUser, saveData, userData } = require('../storage');
const { DEFAULT_SUMMARY_MESSAGES, checkSummarizeCooldown, summarizeChannel } = require('../summaries');
const { threadSubcommands } = require('../threads');
const { ROLE_BUTTON_PREFIX, handleRoleButton, roleSubcommands } = require('../roles');
const { isStaff } = require('../staff');
const { SUGGESTION_BUTTON_PREFIX, createSuggestion, handleSuggestionButton, reviewSuggestion, suggestionVotes } = require('../suggestions');
const { TICKET_BUTTON_PREFIX, blockFromTickets, closeTicket, handleTicketButton, openTicketsText, replyToTicket, ticketUserForThread, unblockFromTickets } = require('../tickets');
const { EPHEMERAL, parseDuration, splitMessage } = require('../utils');
const { DEFAULT_WEATHER_LOCATIONS, getWeather } = require('../weather');

// Slash commands that also work in DMs with the bot (everything else is server-only)
const DM_OK_COMMANDS = new Set(['ask', 'forget', 'rank', 'balance', 'linksite', 'weather', 'help', 'remind', 'reminders', 'cancelreminder']);

const slashHandlers = {
    // ----------------------------------------------------
    // 🤖 GEMINI AI
    // ----------------------------------------------------
    async ask(interaction) {
        const question = interaction.options.getString('question', true);
        const attachment = interaction.options.getAttachment('image');
        const useSearch = interaction.options.getBoolean('search') ?? SEARCH_BY_DEFAULT;

        const { images, problem } = getImageParts(attachment ? [attachment] : []);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

        const waitSecs = checkAskCooldown(interaction.user.id);
        if (waitSecs) return interaction.reply({ content: `⏳ Slow down! Try again in ${waitSecs}s.`, flags: EPHEMERAL });

        // Gemini can take longer than Discord's 3-second window, so defer first
        await interaction.deferReply();

        // In a server, the question gets its own thread in #kaleia-answers and this reply becomes a link to it
        if (interaction.guild && shouldUseAnswerThread(interaction.channel)) {
            const result = await openAnswerThread(interaction.member, interaction.channel, question, images.length);
            if (result.thread) {
                await interaction.editReply({ content: `🧵 ${interaction.user} asked: **${question.slice(0, 200)}**
Answering in ${result.thread}!`, allowedMentions: { parse: [] } });
                return answerInThread(result.thread, interaction.member, { prompt: question, images, useSearch });
            }
            console.warn(`Answer thread failed (${result.error}), answering in the channel instead.`);
        }

        try {
            const replyText = await askGemini({ prompt: question, images, useSearch, historyKey: aiHistoryKey(interaction.channelId, interaction.user.id) });
            if (!replyText) {
                return interaction.editReply("🤔 I couldn't come up with a response to that one. Try rephrasing it!");
            }
            const chunks = splitMessage(replyText);
            await interaction.editReply({ content: chunks[0], allowedMentions: AI_ALLOWED_MENTIONS });
            for (const chunk of chunks.slice(1)) {
                await interaction.followUp({ content: chunk, allowedMentions: AI_ALLOWED_MENTIONS });
            }
        } catch (error) {
            console.error('Gemini API Error:', error);
            return interaction.editReply('⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again later!');
        }
    },

    // ----------------------------------------------------
    // 🎵 LEVELING
    // ----------------------------------------------------
    async rank(interaction) {
        const target = interaction.options.getUser('user') || interaction.user;
        initUser(target.id);
        return interaction.reply({ embeds: [buildRankEmbed(target, userData[target.id])] });
    },

    async leaderboard(interaction) {
        await interaction.deferReply();
        const sortedUsers = Object.keys(userData)
            .map(id => ({ id, ...userData[id] }))
            .sort((a, b) => b.level - a.level || b.xp - a.xp)
            .slice(0, 10);

        if (sortedUsers.length === 0) return interaction.editReply('No user data available yet!');

        let leaderboardText = '';
        for (let i = 0; i < sortedUsers.length; i++) {
            const u = sortedUsers[i];
            const userObj = await client.users.fetch(u.id).catch(() => null);
            const username = userObj ? userObj.username : `User (${u.id})`;
            leaderboardText += `**#${i + 1}** ${username} — Level ${u.level} (${u.xp} XP)\n`;
        }

        return interaction.editReply({
            embeds: [{
                color: 0xf1c40f,
                title: '🏆 Server Level Leaderboard',
                description: leaderboardText,
                footer: { text: 'Keep chatting to climb the ranks!' }
            }]
        });
    },

    // ----------------------------------------------------
    // 💰 ECONOMY
    // ----------------------------------------------------
    async daily(interaction) {
        const result = claimDaily(interaction.user.id);
        if (!result.claimed) return interaction.reply({ content: dailyCooldownMessage(result), flags: EPHEMERAL });
        return interaction.reply({ embeds: [dailyClaimEmbed(result)] });
    },

    async balance(interaction) {
        const target = interaction.options.getUser('user') || interaction.user;
        initUser(target.id);
        return interaction.reply(`💰 **${target.username}** currently has **${userData[target.id].balance} coins**.`);
    },

    async pay(interaction) {
        const userId = interaction.user.id;
        const recipient = interaction.options.getUser('user', true);
        const amount = interaction.options.getInteger('amount', true);

        if (recipient.bot || recipient.id === userId) {
            return interaction.reply({ content: '❌ Please pick a valid server member to pay.', flags: EPHEMERAL });
        }
        if (userData[userId].balance < amount) {
            return interaction.reply({ content: '❌ You do not have enough coins to complete this transfer.', flags: EPHEMERAL });
        }

        initUser(recipient.id);
        userData[userId].balance -= amount;
        userData[recipient.id].balance += amount;
        saveData();

        return interaction.reply(`💸 **${interaction.user.username}** transferred **${amount} coins** to **${recipient.username}**!`);
    },

    async work(interaction) {
        return interaction.reply(doWork(interaction.user.id));
    },

    async weekly(interaction) {
        return interaction.reply(claimWeekly(interaction.user.id));
    },

    async gift(interaction) {
        const result = await giftCoins(
            interaction.user,
            interaction.options.getUser('user', true),
            interaction.options.getInteger('amount', true),
            interaction.options.getString('message')
        );
        if (result.error) return interaction.reply({ content: result.error, flags: EPHEMERAL });
        return interaction.reply({ content: result.text, allowedMentions: { parse: [] } });
    },

    async shop(interaction) {
        return interaction.reply({
            embeds: [{
                color: 0x9b59b6,
                title: '🛍️ Server Item & Role Shop',
                description: 'Earn coins by chatting and playing mini-games to spend here!',
                fields: [
                    { name: '⭐ VIP Role', value: '• `1,000 Coins` - Unlocks exclusive server perk channel access.' },
                    { name: '🎨 Custom Color Role', value: '• `2,500 Coins` - Get a unique colored role of your choice.' },
                    { name: '🚀 Server Booster Tag', value: '• `5,000 Coins` - Premium chat rank icon.' }
                ],
                footer: { text: 'To purchase an item, contact server staff or use saved balance.' }
            }]
        });
    },

    // ----------------------------------------------------
    // 🎮 GAMES
    // ----------------------------------------------------
    async slots(interaction) {
        const userId = interaction.user.id;
        const bet = interaction.options.getInteger('amount', true);
        if (userData[userId].balance < bet) {
            return interaction.reply({ content: '🎰 You do not have enough coins to place that bet.', flags: EPHEMERAL });
        }
        return interaction.reply({ embeds: [spinSlots(userId, bet)] });
    },

    async blackjack(interaction) {
        const bet = interaction.options.getInteger('bet', true);
        const problem = blackjackStartProblem(interaction.user.id, bet);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

        return startBlackjack(interaction.user, bet, async (payload) => {
            await interaction.reply(payload);
            return interaction.fetchReply();
        });
    },

    // 🏡 A private code for `!link CODE` on the family website (siteBridge.js)
    async linksite(interaction) {
        return interaction.reply({ content: linkCodeText(interaction.user.id), flags: EPHEMERAL });
    },

    async trivia(interaction) {
        const topic = interaction.options.getString('topic')?.trim() || null;
        const difficulty = interaction.options.getString('difficulty') || 'medium';
        if (!interaction.channel) {
            return interaction.reply({ content: '⚠️ I can\'t run trivia in this channel.', flags: EPHEMERAL });
        }
        const problem = triviaStartProblem(interaction.channelId, interaction.user.id);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

        // Writing a question takes a few seconds, so defer first
        await interaction.deferReply();
        return runTrivia(interaction.channel, { topic, difficulty }, (payload) => interaction.editReply(payload));
    },

    async guess(interaction) {
        const userId = interaction.user.id;
        if (getGuessGame(userId)) {
            return interaction.reply({ content: '⚠️ You already have an active guessing game! Type a number between 1 and 100 in chat.', flags: EPHEMERAL });
        }

        activeGuessGames.set(userId, { target: Math.floor(Math.random() * 100) + 1, attempts: 0, startedAt: Date.now() });
        return interaction.reply('🎯 **Guess the number!** I picked a number between **1 and 100**. Type your guesses as plain numbers in chat. You get 6 attempts, and winning pays coins!');
    },

    async coinflip(interaction) {
        const userId = interaction.user.id;
        const bet = interaction.options.getInteger('amount');
        const choice = interaction.options.getString('choice');

        // Free coin flip
        if (bet === null) {
            const outcome = Math.random() < 0.5 ? 'Heads 🪙' : 'Tails 🪙';
            return interaction.reply(`🪙 You flipped: **${outcome}**!`);
        }

        // Bet coin flip
        if (!choice) {
            return interaction.reply({ content: '🪙 To bet, pick a side too: `/coinflip amount:50 choice:Heads`', flags: EPHEMERAL });
        }
        if (userData[userId].balance < bet) {
            return interaction.reply({ content: '❌ You do not have enough coins for that bet.', flags: EPHEMERAL });
        }

        const result = Math.random() < 0.5 ? 'heads' : 'tails';
        if (choice === result) {
            userData[userId].balance += bet;
            saveData();
            return interaction.reply(`🪙 It landed on **${result.toUpperCase()}**! You won **${bet} coins**! 🎉`);
        }
        userData[userId].balance -= bet;
        saveData();
        return interaction.reply(`🪙 It landed on **${result.toUpperCase()}**! You lost **${bet} coins**. 💔`);
    },

    async rps(interaction) {
        const choices = ['rock', 'paper', 'scissors'];
        const userChoice = interaction.options.getString('choice', true);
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

        return interaction.reply(`🎮 You chose **${userChoice}**, Kaleia chose **${botChoice}**. **${result}**`);
    },

    // ----------------------------------------------------
    // 🎭 FUN & UTILITIES
    // ----------------------------------------------------
    async '8ball'(interaction) {
        const question = interaction.options.getString('question', true);
        const responses = [
            'It is certain.', 'Without a doubt.', 'Most likely.', 'Outlook good.',
            'Reply hazy, try again.', 'Ask again later.', 'Better not tell you now.',
            "Don't count on it.", 'My reply is no.', 'Very doubtful.'
        ];
        const answer = responses[Math.floor(Math.random() * responses.length)];
        return interaction.reply(`🎱 **Question:** ${question}\n**Answer:** ${answer}`);
    },

    async roll(interaction) {
        const sides = interaction.options.getInteger('sides') ?? 6;
        const roll = Math.floor(Math.random() * sides) + 1;
        return interaction.reply(`🎲 You rolled a **${roll}** (d${sides})!`);
    },

    async avatar(interaction) {
        const target = interaction.options.getUser('user') || interaction.user;
        return interaction.reply({
            embeds: [{
                color: 0x3498db,
                title: `🖼️ ${target.username}'s Avatar`,
                image: { url: target.displayAvatarURL({ size: 1024 }) }
            }]
        });
    },

    async poll(interaction) {
        const question = interaction.options.getString('question', true);
        await interaction.reply({
            embeds: [{
                color: 0x3498db,
                title: '📊 Server Poll',
                description: question,
                footer: { text: `Poll started by ${interaction.user.username}` }
            }]
        });
        const pollMsg = await interaction.fetchReply();
        await pollMsg.react('👍');
        await pollMsg.react('👎');
    },

    async serverinfo(interaction) {
        const guild = interaction.guild;
        const iconURL = guild.iconURL();
        return interaction.reply({
            embeds: [{
                color: 0x3498db,
                title: `📊 ${guild.name} Server Stats`,
                ...(iconURL ? { thumbnail: { url: iconURL } } : {}),
                fields: [
                    { name: '👑 Owner', value: `<@${guild.ownerId}>`, inline: true },
                    { name: '👥 Total Members', value: `\`${guild.memberCount}\``, inline: true },
                    { name: '💬 Channels', value: `\`${guild.channels.cache.size}\``, inline: true },
                    { name: '📅 Created On', value: `\`${guild.createdAt.toDateString()}\``, inline: true }
                ]
            }]
        });
    },

    async userinfo(interaction) {
        const member = interaction.options.getMember('user') || interaction.member;
        if (!member) {
            return interaction.reply({ content: '⚠️ I could not find that member in this server.', flags: EPHEMERAL });
        }
        return interaction.reply({
            embeds: [{
                color: 0x3498db,
                title: `👤 ${member.user.username}'s User Info`,
                thumbnail: { url: member.user.displayAvatarURL({ size: 256 }) },
                fields: [
                    { name: 'ID', value: `\`${member.id}\``, inline: true },
                    { name: 'Joined Server', value: `\`${member.joinedAt ? member.joinedAt.toDateString() : 'Unknown'}\``, inline: true },
                    { name: 'Account Created', value: `\`${member.user.createdAt.toDateString()}\``, inline: true }
                ]
            }]
        });
    },

    async weather(interaction) {
        await interaction.deferReply();
        const location = interaction.options.getString('location');
        if (!location) {
            const reports = await Promise.all(DEFAULT_WEATHER_LOCATIONS.map(loc => getWeather(loc)));
            return interaction.editReply(`🌤️ **Current weather for the server's default locations. Not listed? Use \`/weather location:<zip or city, ST>\` or DM @TriLiCiT to have yours added:**\n${reports.join('\n')}`);
        }
        const report = await getWeather(location);
        return interaction.editReply(`🌤️ **Current Weather:**\n${report}`);
    },

    async help(interaction) {
        return interaction.reply({ embeds: [buildAboutEmbed(interaction.user)] });
    },

    // ----------------------------------------------------
    // 🧠 MEMORY, 📝 SUMMARIES & ⏰ REMINDERS
    // ----------------------------------------------------
    async done(interaction) {
        return closeFromCommand(interaction.member, interaction.channel, (content, isPrivate) => {
            const payload = { content, allowedMentions: { parse: [] }, ...(isPrivate ? { flags: EPHEMERAL } : {}) };
            return interaction.replied ? interaction.followUp(payload) : interaction.reply(payload);
        });
    },

    async forget(interaction) {
        const hadHistory = clearHistory(aiHistoryKey(interaction.channelId, interaction.user.id));
        return interaction.reply({
            content: hadHistory
                ? "🧹 Done! I've forgotten our conversation in this channel."
                : "🧠 We don't have an active conversation in this channel, so there's nothing to forget.",
            flags: EPHEMERAL
        });
    },

    async summarize(interaction) {
        const count = interaction.options.getInteger('messages') ?? DEFAULT_SUMMARY_MESSAGES;

        const waitSecs = checkSummarizeCooldown(interaction.user.id);
        if (waitSecs) return interaction.reply({ content: `⏳ Slow down! Try again in ${waitSecs}s.`, flags: EPHEMERAL });

        await interaction.deferReply();
        try {
            const result = await summarizeChannel(interaction.channel, count);
            if (result.error) return interaction.editReply(result.error);

            const chunks = splitMessage(result.text);
            await interaction.editReply({ content: chunks[0], allowedMentions: AI_ALLOWED_MENTIONS });
            for (const chunk of chunks.slice(1)) {
                await interaction.followUp({ content: chunk, allowedMentions: AI_ALLOWED_MENTIONS });
            }
        } catch (error) {
            console.error('Summarize error:', error);
            return interaction.editReply('⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again later!');
        }
    },

    async remind(interaction) {
        const durationMs = parseDuration(interaction.options.getString('time', true));
        const reminderText = interaction.options.getString('message', true).trim();
        const problem = reminderProblem(interaction.user.id, durationMs, reminderText);
        if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

        const dm = interaction.options.getBoolean('private') ?? false;
        const reminder = addReminder({ userId: interaction.user.id, channelId: interaction.channelId, message: reminderText, durationMs, dm });
        const when = Math.floor(reminder.dueAt / 1000);

        // Private reminders get a private confirmation too, so the channel never sees the text
        return interaction.reply({
            content: `⏰ Got it! I'll remind you <t:${when}:R> (<t:${when}:f>)${dm ? ' in your DMs' : ''}:\n> ${reminderText}`,
            allowedMentions: { parse: [] },
            ...(dm ? { flags: EPHEMERAL } : {})
        });
    },

    async reminders(interaction) {
        const mine = userReminders(interaction.user.id);
        if (mine.length === 0) {
            return interaction.reply({ content: '📭 You have no pending reminders. Set one with `/remind`!', flags: EPHEMERAL });
        }

        const lines = mine.map((r, i) => {
            const preview = r.message.length > 80 ? `${r.message.slice(0, 77)}...` : r.message;
            return `**${i + 1}.** <t:${Math.floor(r.dueAt / 1000)}:R>${r.dm ? ' 🔒' : ''} — ${preview}`;
        });
        return interaction.reply({
            content: `⏰ **Your reminders** (remove one with \`/cancelreminder number:<n>\`)\n${lines.join('\n')}`,
            allowedMentions: { parse: [] },
            flags: EPHEMERAL
        });
    },

    async cancelreminder(interaction) {
        const number = interaction.options.getInteger('number', true);
        const target = userReminders(interaction.user.id)[number - 1];
        if (!target) {
            return interaction.reply({ content: `❌ You don't have a reminder #${number}. Check \`/reminders\` for your list.`, flags: EPHEMERAL });
        }

        removeReminders(r => r.id === target.id);
        return interaction.reply({ content: `🗑️ Cancelled reminder #${number}: ${target.message}`, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    },

    // ----------------------------------------------------
    // 🧵 THREADS
    // ----------------------------------------------------
    async thread(interaction) {
        const sub = interaction.options.getSubcommand();
        return threadSubcommands[sub](interaction);
    },

    // ----------------------------------------------------
    // 🎂 BIRTHDAYS
    // ----------------------------------------------------
    async birthday(interaction) {
        const sub = interaction.options.getSubcommand();
        return birthdaySubcommands[sub](interaction);
    },

    // ----------------------------------------------------
    // 🛡️ STAFF
    // ----------------------------------------------------
    async kick(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers)) {
            return interaction.reply({ content: '❌ You do not have permission to kick members.', flags: EPHEMERAL });
        }
        const targetMember = interaction.options.getMember('user');
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await kickMember(interaction.member, targetMember, interaction.options.getString('reason'));
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async clear(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({ content: '❌ You do not have permission to delete messages.', flags: EPHEMERAL });
        }
        const amount = interaction.options.getInteger('amount', true);
        let deleted;
        try {
            deleted = await interaction.channel.bulkDelete(amount, true);
        } catch (err) {
            console.error('Clear error:', err);
            return interaction.reply({ content: '⚠️ I couldn\'t delete messages here. I need the **Manage Messages** and **Read Message History** permissions in this channel.', flags: EPHEMERAL });
        }
        logModAction(interaction.guild, { action: '🧹 Messages cleared', moderator: interaction.user, extra: `${deleted.size} messages in <#${interaction.channelId}>` });
        return interaction.reply({ content: `🧹 Deleted **${deleted.size}** messages.`, flags: EPHEMERAL });
    },

    async say(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
            return interaction.reply({ content: '❌ You do not have permission to use this command.', flags: EPHEMERAL });
        }

        const target = interaction.options.getChannel('channel') || interaction.channel;
        // Slash text boxes are single-line, so let people type \n for a line break
        const text = interaction.options.getString('message', true).replace(/\\n/g, '\n').trim();

        const result = await sendAsBot(interaction.member, target, text);
        if (result.error) return interaction.reply({ content: result.error, flags: EPHEMERAL });
        return interaction.reply({ content: `✅ Sent in <#${target.id}>: ${result.url}`, flags: EPHEMERAL });
    },
    async timeout(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: '❌ You need the **Timeout Members** permission.', flags: EPHEMERAL });
        }
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await timeoutMember(
            interaction.member,
            interaction.options.getMember('user'),
            parseDuration(interaction.options.getString('duration', true)),
            interaction.options.getString('reason')
        );
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async untimeout(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: '❌ You need the **Timeout Members** permission.', flags: EPHEMERAL });
        }
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await removeTimeout(interaction.member, interaction.options.getMember('user'), interaction.options.getString('reason'));
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async warn(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: '❌ Warning members needs the **Timeout Members** permission.', flags: EPHEMERAL });
        }
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await warnMember(interaction.member, interaction.options.getMember('user'), interaction.options.getString('reason', true));
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async warnings(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: '❌ Viewing warnings needs the **Timeout Members** permission.', flags: EPHEMERAL });
        }
        const target = interaction.options.getUser('user', true);
        return interaction.reply({ content: warningsText(interaction.guildId, target), allowedMentions: { parse: [] }, flags: EPHEMERAL });
    },

    async clearwarnings(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
            return interaction.reply({ content: '❌ Clearing warnings needs the **Timeout Members** permission.', flags: EPHEMERAL });
        }
        const result = clearWarnings(interaction.member, interaction.options.getUser('user', true), interaction.options.getInteger('number'));
        return interaction.reply({ content: result.error || result.text, allowedMentions: { parse: [] }, flags: EPHEMERAL });
    },

    async ban(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
            return interaction.reply({ content: '❌ You need the **Ban Members** permission.', flags: EPHEMERAL });
        }
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await banUser(
            interaction.member,
            interaction.options.getUser('user', true),
            interaction.options.getString('reason'),
            interaction.options.getInteger('delete_messages') ?? 0
        );
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async unban(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)) {
            return interaction.reply({ content: '❌ You need the **Ban Members** permission.', flags: EPHEMERAL });
        }
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await unbanUser(interaction.member, interaction.options.getString('user_id', true).trim(), interaction.options.getString('reason'));
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async reply(interaction) {
        if (!isStaff(interaction.member)) {
            return interaction.reply({ content: '❌ You do not have permission to reply to support tickets.', flags: EPHEMERAL });
        }
        // Inside a ticket thread, user_id can be left out
        const targetUserId = interaction.options.getString('user_id')?.trim() || ticketUserForThread(interaction.channelId);
        if (!targetUserId) {
            return interaction.reply({ content: '⚠️ Run `/reply` inside a ticket thread, or fill in `user_id`.', flags: EPHEMERAL });
        }
        // Slash text boxes are single-line, so let staff type \n for a line break (same as /say)
        const replyText = interaction.options.getString('message', true).replace(/\\n/g, '\n');

        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await replyToTicket(interaction.user, interaction.guild, targetUserId, replyText);
        return interaction.editReply(result.error || result.text);
    },

    async suggest(interaction) {
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await createSuggestion(interaction.member, interaction.options.getString('idea', true));
        return interaction.editReply(result.error || result.text);
    },

    async suggestion(interaction) {
        if (!isStaff(interaction.member)) {
            return interaction.reply({ content: '❌ Only staff can review suggestions or see who voted.', flags: EPHEMERAL });
        }
        const sub = interaction.options.getSubcommand();
        const number = interaction.options.getInteger('number', true);
        if (sub === 'votes') {
            const result = suggestionVotes(interaction.guild, number);
            return interaction.reply({ ...(result.error ? { content: result.error } : { embeds: [result.embed] }), allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }
        const status = { approve: 'approved', deny: 'denied', consider: 'considering' }[sub];
        await interaction.deferReply({ flags: EPHEMERAL });
        const result = await reviewSuggestion(interaction.user, interaction.guild, number, status, interaction.options.getString('reason'));
        return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
    },

    async roles(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) {
            return interaction.reply({ content: '❌ Role pickers need the **Manage Roles** permission.', flags: EPHEMERAL });
        }
        return roleSubcommands[interaction.options.getSubcommand()](interaction);
    },

    async ticket(interaction) {
        if (!isStaff(interaction.member)) {
            return interaction.reply({ content: '❌ Only staff can manage tickets.', flags: EPHEMERAL });
        }
        const sub = interaction.options.getSubcommand();
        if (sub === 'list') {
            return interaction.reply({ content: openTicketsText(interaction.guildId), allowedMentions: { parse: [] }, flags: EPHEMERAL });
        }
        if (sub === 'block' || sub === 'unblock') {
            const userId = interaction.options.getUser('user')?.id || ticketUserForThread(interaction.channelId);
            if (!userId) return interaction.reply({ content: `⚠️ Pick the member with \`user\`, or run \`/ticket ${sub}\` inside their ticket thread.`, flags: EPHEMERAL });
            if (sub === 'unblock') {
                const result = unblockFromTickets(userId, interaction.user);
                return interaction.reply({ content: result.error || result.text, allowedMentions: { parse: [] }, flags: EPHEMERAL });
            }
            await interaction.deferReply({ flags: EPHEMERAL });
            const result = await blockFromTickets(userId, interaction.user, interaction.options.getString('reason'));
            return interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } });
        }

        // close: the ticket in this thread, or the member picked with `user`
        const userId = interaction.options.getUser('user')?.id || ticketUserForThread(interaction.channelId);
        if (!userId) {
            return interaction.reply({ content: '⚠️ Run `/ticket close` inside a ticket thread, or pick the member with `user`.', flags: EPHEMERAL });
        }
        // Reply (privately) before archiving: a normal message in the thread would reopen it
        await interaction.reply({ content: '🔒 Closing ticket…', flags: EPHEMERAL });
        const result = await closeTicket(userId, interaction.user, interaction.options.getString('reason'));
        await interaction.editReply({ content: result.error || result.text, allowedMentions: { parse: [] } }).catch(() => {});
    },

    // ----------------------------------------------------
    // ⚙️ AUTOMATION (staff)
    // ----------------------------------------------------
    automod: staffOnly('change AutoMod', automodSubcommands),
    schedule: staffOnly('schedule posts', scheduleSubcommands),
    feed: staffOnly('manage feeds', feedSubcommands),
    autoresponder: staffOnly('manage auto-responders', autoresponderSubcommands),
    online: staffOnly('change the online announcement', onlineSubcommands)
};

// A handler that checks for staff, then runs the subcommand from `subcommands`
function staffOnly(what, subcommands) {
    return (interaction) => {
        if (!isStaff(interaction.member)) {
            return interaction.reply({ content: `❌ Only staff can ${what}.`, flags: EPHEMERAL });
        }
        return subcommands[interaction.options.getSubcommand()](interaction);
    };
}

// Registers (or updates) the slash commands with Discord every time the bot starts
async function registerSlashCommands() {
    try {
        await client.application.commands.set(slashCommands);
        console.log(`✅ Registered ${slashCommands.length} slash commands.`);
    } catch (err) {
        console.error('Failed to register slash commands:', err);
    }
}

// Runs whichever slash command, right-click action, or question box someone used
client.on('interactionCreate', async (interaction) => {
    let run = null;
    if (interaction.isChatInputCommand()) {
        const handler = slashHandlers[interaction.commandName];
        if (!handler) return;
        if (!interaction.guild && !DM_OK_COMMANDS.has(interaction.commandName)) {
            return interaction.reply({ content: '❌ That command only works inside a server.', flags: EPHEMERAL });
        }
        run = () => handler(interaction);
    } else if (interaction.isMessageContextMenuCommand()) {
        run = () => handleMessageContextMenu(interaction);
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('askkaleia:')) {
        run = () => handleAskModal(interaction);
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith(SCHEDULE_MODAL_PREFIX)) {
        run = () => handleScheduleModal(interaction);
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith(AUTORESPONDER_MODAL_PREFIX)) {
        run = () => handleAutoresponderModal(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(AUTOMOD_BUTTON_PREFIX)) {
        run = () => handleAutomodButton(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(ROLE_BUTTON_PREFIX)) {
        run = () => handleRoleButton(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(TICKET_BUTTON_PREFIX)) {
        run = () => handleTicketButton(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(ANSWER_CLOSE_BUTTON_PREFIX)) {
        run = () => handleAnswerCloseButton(interaction);
    } else if (interaction.isButton() && interaction.customId.startsWith(SUGGESTION_BUTTON_PREFIX)) {
        run = () => handleSuggestionButton(interaction);
    } else {
        return; // other buttons are handled by their own collectors (blackjack)
    }

    try {
        initUser(interaction.user.id);
        await run();
    } catch (err) {
        console.error(`Interaction error (${interaction.commandName || interaction.customId}):`, err);
        const errorReply = { content: '⚠️ Something went wrong running that command.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) {
            await interaction.followUp(errorReply).catch(() => {});
        } else {
            await interaction.reply(errorReply).catch(() => {});
        }
    }
});

module.exports = { registerSlashCommands };
