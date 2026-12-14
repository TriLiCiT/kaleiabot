// Answer threads: /ask, !ask, !search and @mentions open a thread in #kaleia-answers, and Kaleia answers there
const path = require('path');
const { ButtonStyle, ChannelType, ComponentType, PermissionFlagsBits } = require('discord.js');
const { AI_ALLOWED_MENTIONS, SEARCH_BY_DEFAULT, askGemini, checkAskCooldown, clearHistory, getImageParts, hasHistory } = require('./ai');
const { client } = require('./client');
const { isTriviaRunning } = require('./games/trivia');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { isStaff } = require('./staff');
const { EPHEMERAL, formatDuration, splitMessage } = require('./utils');

// ====================================================
// 🧵 ANSWER THREADS
// ====================================================
// When someone asks Kaleia a question in a server, she opens a thread for it in #kaleia-answers,
// leaves a link where they asked, and answers inside the thread. She keeps answering follow-ups there
// without needing an @mention. Set ASK_IN_THREADS to false to go back to answering in the same channel.
const ASK_IN_THREADS = true;
const ANSWERS_CHANNEL_NAME = 'kaleia-answers'; // created automatically if missing (members chat in the threads, not the channel)
const ANSWER_THREAD_ARCHIVE_MINUTES = 1440;   // Discord hides idle threads after this. MUST be 60, 1440, 4320, or 10080 (Discord rejects anything else).
                                               // The idle timer below normally closes threads well before this kicks in.
const ANSWER_CLOSE_BUTTON_PREFIX = 'answers:close:'; // the ✅ Done button under Kaleia's first answer

// ⏰ Idle timer: a question thread with no messages from people for this long is closed (locked + archived) automatically.
// A heads-up is posted a little before, and any message resets the timer. Set IDLE_CLOSE_MINUTES to 0 to turn it off.
const ANSWER_THREAD_IDLE_CLOSE_MINUTES = 120;
const ANSWER_THREAD_IDLE_WARN_MINUTES = 15; // how long before closing to post the warning (0 = no warning)
const IDLE_CHECK_EVERY_MS = 60 * 1000;      // how often to check the timers

// Which threads are answer threads, and what started them. Saved on the Railway volume so follow-ups survive restarts.
// threadId -> { guildId, askerId, question, createdAt, lastActivity, warnedAt?, closedBy?, closedAt? }
const ANSWERS_FILE = path.join(DATA_DIR, 'answers.json');
const answerThreads = readJsonFile(ANSWERS_FILE, null) || {};
const saveAnswerThreads = () => writeJsonFile(ANSWERS_FILE, answerThreads);

const isAnswerThread = (channelId) => Boolean(answerThreads[channelId]);

// Everyone in an answer thread shares one conversation memory, so Kaleia follows the whole thread.
// Everywhere else, memory stays per person, per channel.
function aiHistoryKey(channelId, userId) {
    return isAnswerThread(channelId) ? `answers:${channelId}` : `${channelId}:${userId}`;
}

// Finds #kaleia-answers, or creates it: everyone can read it and talk in the threads, only Kaleia posts in the channel itself
const answersChannelCreating = new Map();
async function getAnswersChannel(guild) {
    const existing = guild.channels.cache.find(c => c.name === ANSWERS_CHANNEL_NAME && c.type === ChannelType.GuildText);
    if (existing) return existing;
    if (!answersChannelCreating.has(guild.id)) {
        const creating = guild.channels.create({
            name: ANSWERS_CHANNEL_NAME,
            type: ChannelType.GuildText,
            topic: `Anytime you ask Kaleia a question, she opens a thread to answer it. If you want to continue with the conversation, just reply in the thread & she will keep answering here. Threads auto-close after ${formatDuration(ANSWER_THREAD_IDLE_CLOSE_MINUTES * 60 * 1000)} of no activity (you can also press the ✅ Done button to close it sooner).`,
            permissionOverwrites: [
                { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessagesInThreads], deny: [PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads] },
                { id: client.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads] }
            ],
            reason: 'Kaleia answers channel'
        }).catch((err) => {
            console.error(`Could not create #${ANSWERS_CHANNEL_NAME}:`, err.message);
            return null;
        }).finally(() => answersChannelCreating.delete(guild.id));
        answersChannelCreating.set(guild.id, creating);
    }
    return answersChannelCreating.get(guild.id);
}

// True when a question asked in `channel` should be moved into an answer thread
function shouldUseAnswerThread(channel) {
    if (!ASK_IN_THREADS || !channel?.guild) return false;
    return !isAnswerThread(channel.id); // inside an answer thread, Kaleia just answers in place
}

// Turns a question into a thread name: one line, no mention markup, max 100 characters
function threadNameFor(question, member) {
    const oneLine = (question || '').replace(/<@[!&]?\d+>|<#\d+>/g, '').replace(/\s+/g, ' ').trim();
    if (!oneLine) return `❓ Image question from ${member.displayName}`.slice(0, 100);
    return `❓ ${oneLine.length > 95 ? `${oneLine.slice(0, 94)}…` : oneLine}`;
}

// Discord only accepts these auto-archive times (in minutes). Any other number makes thread creation fail,
// so round the setting up to the nearest allowed value just in case.
const DISCORD_ARCHIVE_CHOICES = [60, 1440, 4320, 10080];
const archiveMinutes = DISCORD_ARCHIVE_CHOICES.find(m => m >= ANSWER_THREAD_ARCHIVE_MINUTES) || 10080;

// Posts the question in #kaleia-answers and opens a thread on it. Returns { thread } or { error }.
async function openAnswerThread(member, sourceChannel, question, imageCount = 0) {
    const channel = await getAnswersChannel(member.guild);
    if (!channel) return { error: `I couldn't find or create #${ANSWERS_CHANNEL_NAME}.` };

    const perms = channel.permissionsFor(member.guild.members.me);
    if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads])) {
        return { error: `I need **Send Messages**, **Create Public Threads**, and **Send Messages in Threads** in <#${channel.id}>.` };
    }

    let starter = null;
    try {
        const where = sourceChannel && sourceChannel.id !== channel.id ? ` in <#${sourceChannel.id}>` : '';
        const imageNote = imageCount ? `\n-# 📷 with ${imageCount} image${imageCount > 1 ? 's' : ''}` : '';
        starter = await channel.send({
            content: `❓ **${member.displayName}** asked${where}:\n>>> ${(question || '*(just an image)*').slice(0, 1800)}${imageNote}`,
            allowedMentions: { parse: [] }
        });
        const thread = await starter.startThread({
            name: threadNameFor(question, member),
            autoArchiveDuration: archiveMinutes,
            reason: `Question from ${member.user.tag}`
        });

        answerThreads[thread.id] = { guildId: member.guild.id, askerId: member.id, question: (question || '').slice(0, 1000), createdAt: Date.now(), lastActivity: Date.now() };
        saveAnswerThreads();
        await thread.members.add(member.id).catch(() => {}); // puts the thread in their sidebar
        console.log(`🧵 Answer thread "${thread.name}" (${thread.id}) opened for ${member.user.tag}`);
        return { thread };
    } catch (err) {
        console.error('Answer thread create error:', err);
        // Don't leave a lonely question in the channel with no thread under it
        if (starter && !starter.hasThread) await starter.delete().catch(() => {});
        return { error: `I couldn't open a thread in <#${channel.id}>. Check my permissions there.` };
    }
}

// Asks Gemini and posts the answer in an answer thread.
// `replyTo` (a message) makes it a reply to a follow-up; otherwise the asker is pinged on the first answer.
async function answerInThread(thread, member, { prompt, images = [], useSearch = false, replyTo = null }) {
    const info = answerThreads[thread.id];
    const isAsker = info?.askerId === member.id;

    // Several people can talk in one thread, so tell Kaleia who is speaking.
    // If the shared memory has expired (30 idle minutes or a restart), remind her what the thread is about.
    const historyKey = aiHistoryKey(thread.id, member.id);
    let fullPrompt = isAsker ? prompt : `${member.displayName} asks: ${prompt}`;
    if (replyTo && info?.question && !hasHistory(historyKey)) {
        fullPrompt = `(This thread started with the question: "${info.question.slice(0, 500)}")\n${fullPrompt}`;
    }

    try {
        await thread.sendTyping().catch(() => {});
        const replyText = await askGemini({ prompt: fullPrompt, images, useSearch, historyKey });
        const text = replyText || "🤔 I couldn't come up with a response to that one. Try rephrasing it!";

        const chunks = splitMessage(text, 1850);
        if (!replyTo) chunks[0] = `${member}\n${chunks[0]}`;
        // The first answer in a thread gets the ✅ Done button on its last message
        const doneButton = replyTo ? [] : [closeButtonRow(thread.id)];
        for (let i = 0; i < chunks.length; i++) {
            const isLast = i === chunks.length - 1;
            const payload = { content: chunks[i], components: isLast ? doneButton : [] };
            if (i === 0 && replyTo) await replyTo.reply({ ...payload, allowedMentions: AI_ALLOWED_MENTIONS });
            else if (i === 0) await thread.send({ ...payload, allowedMentions: { users: [member.id] } });
            else await thread.send({ ...payload, allowedMentions: { parse: [] } });
        }
    } catch (error) {
        console.error('Gemini API Error (answer thread):', error);
        const oops = '⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again in a moment!';
        await (replyTo ? replyTo.reply(oops) : thread.send(oops)).catch(() => {});
    }
}

// Should Kaleia answer this message in an answer thread without being asked directly?
// She answers everything except commands and people clearly talking to someone else.
function isFollowUpForKaleia(message) {
    if (!isAnswerThread(message.channel.id) || message.channel.locked) return false;
    if (isTriviaRunning(message.channel.id)) return false; // trivia answers go to the game, not to Gemini
    if (message.content.trim().startsWith('!')) return false; // commands are handled normally
    if (message.mentions.has(client.user) && !message.mentions.everyone) return true;

    const repliedTo = message.mentions.repliedUser;
    if (repliedTo && repliedTo.id !== client.user.id) return false; // replying to another person
    const otherPeople = message.mentions.users.filter(u => !u.bot && u.id !== repliedTo?.id);
    if (otherPeople.size > 0) return false;                         // @-ing another person
    return Boolean(message.content.trim() || message.attachments.size);
}

// Handles a follow-up message inside an answer thread (called from the messageCreate listener)
async function handleFollowUp(message, { useSearch = SEARCH_BY_DEFAULT } = {}) {
    const { images, problem } = getImageParts(message.attachments.values());
    if (problem) return message.reply(problem);

    let prompt = message.content.replace(/<@!?\d+>/g, '').trim();
    if (!prompt) {
        if (images.length === 0) return;
        prompt = 'Describe this image.';
    }

    const waitSecs = checkAskCooldown(message.author.id);
    if (waitSecs) return message.reply(`⏳ Slow down! Try again in ${waitSecs}s.`);

    return answerInThread(message.channel, message.member, { prompt, images, useSearch, replyTo: message });
}

// ----------------------------------------------------
// ✅ CLOSING AN ANSWER THREAD
// ----------------------------------------------------
function closeButtonRow(threadId) {
    return {
        type: ComponentType.ActionRow,
        components: [{ type: ComponentType.Button, style: ButtonStyle.Success, custom_id: `${ANSWER_CLOSE_BUTTON_PREFIX}${threadId}`, label: 'Done, close thread', emoji: { name: '✅' } }]
    };
}

// The person who asked, or staff, can close an answer thread
function canCloseAnswerThread(member, threadId) {
    return answerThreads[threadId]?.askerId === member.id || isStaff(member);
}

// Locks and archives an answer thread. `member` is null when the idle timer closes it. Returns { error } or { ok }.
// Send any reply BEFORE calling this, because posting in an archived thread reopens it.
async function closeAnswerThread(thread, member) {
    const by = member ? member.user.tag : 'idle timer';
    try {
        // Discord only lets you edit an archived thread if you unarchive it first
        if (thread.archived) await thread.setArchived(false, 'Reopening to close it properly');
        await thread.edit({ locked: true, archived: true, reason: `Answer thread closed by ${by}` });
    } catch (err) {
        console.error('Answer thread close error:', err);
        return { error: '⚠️ I couldn\'t close this thread. I need **Manage Threads** in this channel.' };
    }
    clearHistory(`answers:${thread.id}`);
    answerThreads[thread.id] = { ...answerThreads[thread.id], closedBy: member?.id || 'idle', closedAt: Date.now() };
    saveAnswerThreads();
    console.log(`🔒 Answer thread ${thread.id} closed by ${by}`);
    return { ok: true };
}

// Shared checks for the button, /done, and !done. Returns an error message, or null if it can close.
function closeProblem(member, thread) {
    if (!thread || !isAnswerThread(thread.id)) return '🧵 This only works inside a question thread in #' + ANSWERS_CHANNEL_NAME + '.';
    if (thread.locked) return '🔒 This thread is already closed.';
    if (!canCloseAnswerThread(member, thread.id)) return '❌ Only the person who asked (or staff) can close this thread.';
    return null;
}

const closedNotice = (member) => `🔒 **Closed by ${member}.** Thanks for asking! Ask me again any time with \`/ask\`, \`!ask\`, or an @mention.`;

// ✅ Done button
async function handleAnswerCloseButton(interaction) {
    const thread = interaction.channel;
    const problem = closeProblem(interaction.member, thread);
    if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL });

    // Remove the button, post the notice, then lock + archive
    await interaction.update({ components: [] });
    await thread.send({ content: closedNotice(interaction.member), allowedMentions: { parse: [] } }).catch(() => {});
    const result = await closeAnswerThread(thread, interaction.member);
    if (result.error) await interaction.followUp({ content: result.error, flags: EPHEMERAL }).catch(() => {});
}

// /done and !done. `respond(text, isPrivate)` sends the reply the right way for each.
async function closeFromCommand(member, thread, respond) {
    const problem = closeProblem(member, thread);
    if (problem) return respond(problem, true);
    await respond(closedNotice(member), false);
    const result = await closeAnswerThread(thread, member);
    if (result.error) await respond(result.error, true);
}

// ----------------------------------------------------
// ⏰ IDLE TIMER
// ----------------------------------------------------
const IDLE_CLOSE_MS = ANSWER_THREAD_IDLE_CLOSE_MINUTES * 60 * 1000;
const IDLE_WARN_MS = Math.min(ANSWER_THREAD_IDLE_WARN_MINUTES * 60 * 1000, IDLE_CLOSE_MS);
const lastSaved = new Map(); // threadId -> when its activity was last written to disk

// Any message from a person resets the thread's timer (saved at most once a minute per thread)
client.on('messageCreate', (message) => {
    const info = answerThreads[message.channelId];
    if (!info || info.closedAt || message.author.bot) return;
    info.lastActivity = Date.now();
    if (info.warnedAt) delete info.warnedAt; // they're back, so the warning no longer applies
    if (Date.now() - (lastSaved.get(message.channelId) || 0) > 60 * 1000) {
        lastSaved.set(message.channelId, Date.now());
        saveAnswerThreads();
    }
});

async function checkIdleThreads() {
    const now = Date.now();
    for (const [threadId, info] of Object.entries(answerThreads)) {
        if (info.closedAt) continue;
        const idle = now - (info.lastActivity || info.createdAt || now);
        const needsWarning = IDLE_WARN_MS > 0 && !info.warnedAt && idle >= IDLE_CLOSE_MS - IDLE_WARN_MS;
        if (idle < IDLE_CLOSE_MS && !needsWarning) continue;

        const thread = await client.channels.fetch(threadId).catch((err) => (err.code === 10003 ? 'gone' : null));
        if (thread === 'gone') { // thread was deleted
            delete answerThreads[threadId];
            saveAnswerThreads();
            continue;
        }
        if (!thread?.isThread?.()) continue; // couldn't reach it right now, try again next check
        if (thread.locked) { // someone already locked it another way
            answerThreads[threadId] = { ...info, closedBy: info.closedBy || 'locked', closedAt: now };
            saveAnswerThreads();
            continue;
        }

        if (idle >= IDLE_CLOSE_MS) {
            if (!thread.archived) {
                await thread.send({ content: `⏰ **Closed after ${formatDuration(IDLE_CLOSE_MS)} with no activity.** Ask me again any time with \`/ask\`, \`!ask\`, or an @mention.`, allowedMentions: { parse: [] } }).catch(() => {});
            }
            await closeAnswerThread(thread, null);
        } else if (needsWarning && !thread.archived) {
            await thread.send({ content: `⏳ This thread will close in **${formatDuration(Math.ceil((IDLE_CLOSE_MS - idle) / 60000) * 60000)}** if it stays quiet. Send any message to keep it open, or press ✅ Done if you're finished.`, allowedMentions: { parse: [] } }).catch(() => {});
            answerThreads[threadId] = { ...answerThreads[threadId], warnedAt: now };
            saveAnswerThreads();
        }
    }
}

let idleChecking = false;
client.once('clientReady', () => {
    if (IDLE_CLOSE_MS <= 0) return;
    setInterval(async () => {
        if (idleChecking) return; // a slow check is still running
        idleChecking = true;
        try { await checkIdleThreads(); } catch (err) { console.error('Answer thread idle check error:', err); }
        finally { idleChecking = false; }
    }, IDLE_CHECK_EVERY_MS).unref();
});

// Forget the thread once it's deleted
client.on('threadDelete', (thread) => {
    if (answerThreads[thread.id]) {
        delete answerThreads[thread.id];
        saveAnswerThreads();
    }
});

module.exports = {
    ANSWER_CLOSE_BUTTON_PREFIX,
    ANSWER_THREAD_IDLE_CLOSE_MINUTES,
    ANSWERS_CHANNEL_NAME,
    closeFromCommand,
    handleAnswerCloseButton,
    aiHistoryKey,
    answerInThread,
    handleFollowUp,
    isAnswerThread,
    isFollowUpForKaleia,
    openAnswerThread,
    shouldUseAnswerThread
};
