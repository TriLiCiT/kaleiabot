// Answer threads: /ask, !ask, !search and @mentions open a thread in #kaleia-answers, and Kaleia answers there
const path = require('path');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { AI_ALLOWED_MENTIONS, SEARCH_BY_DEFAULT, askGemini, checkAskCooldown, getImageParts, hasHistory } = require('./ai');
const { client } = require('./client');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { splitMessage } = require('./utils');

// ====================================================
// 🧵 ANSWER THREADS
// ====================================================
// When someone asks Kaleia a question in a server, she opens a thread for it in #kaleia-answers,
// leaves a link where they asked, and answers inside the thread. She keeps answering follow-ups there
// without needing an @mention. Set ASK_IN_THREADS to false to go back to answering in the same channel.
const ASK_IN_THREADS = true;
const ANSWERS_CHANNEL_NAME = 'kaleia-answers'; // created automatically if missing (members chat in the threads, not the channel)
const ANSWER_THREAD_ARCHIVE_MINUTES = 1440;    // threads auto-archive after 24 idle hours (sending a message reopens them)

// Which threads are answer threads, and what started them. Saved on the Railway volume so follow-ups survive restarts.
// threadId -> { guildId, askerId, question, createdAt }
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
            topic: 'Every question asked to Kaleia gets its own thread here. Keep chatting in the thread and she will keep answering.',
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

// Posts the question in #kaleia-answers and opens a thread on it. Returns { thread } or { error }.
async function openAnswerThread(member, sourceChannel, question, imageCount = 0) {
    const channel = await getAnswersChannel(member.guild);
    if (!channel) return { error: `I couldn't find or create #${ANSWERS_CHANNEL_NAME}.` };

    const perms = channel.permissionsFor(member.guild.members.me);
    if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads])) {
        return { error: `I need **Send Messages**, **Create Public Threads**, and **Send Messages in Threads** in <#${channel.id}>.` };
    }

    try {
        const where = sourceChannel && sourceChannel.id !== channel.id ? ` in <#${sourceChannel.id}>` : '';
        const imageNote = imageCount ? `\n-# 📷 with ${imageCount} image${imageCount > 1 ? 's' : ''}` : '';
        const starter = await channel.send({
            content: `❓ **${member.displayName}** asked${where}:\n>>> ${(question || '*(just an image)*').slice(0, 1800)}${imageNote}`,
            allowedMentions: { parse: [] }
        });
        const thread = await starter.startThread({
            name: threadNameFor(question, member),
            autoArchiveDuration: ANSWER_THREAD_ARCHIVE_MINUTES,
            reason: `Question from ${member.user.tag}`
        });

        answerThreads[thread.id] = { guildId: member.guild.id, askerId: member.id, question: (question || '').slice(0, 1000), createdAt: Date.now() };
        saveAnswerThreads();
        await thread.members.add(member.id).catch(() => {}); // puts the thread in their sidebar
        console.log(`🧵 Answer thread "${thread.name}" (${thread.id}) opened for ${member.user.tag}`);
        return { thread };
    } catch (err) {
        console.error('Answer thread create error:', err);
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
        if (replyTo) {
            await replyTo.reply({ content: chunks[0], allowedMentions: AI_ALLOWED_MENTIONS });
        } else {
            await thread.send({ content: `${member}\n${chunks[0]}`, allowedMentions: { users: [member.id] } });
        }
        for (const chunk of chunks.slice(1)) {
            await thread.send({ content: chunk, allowedMentions: { parse: [] } });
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
    if (!isAnswerThread(message.channel.id)) return false;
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

// Forget the thread once it's deleted
client.on('threadDelete', (thread) => {
    if (answerThreads[thread.id]) {
        delete answerThreads[thread.id];
        saveAnswerThreads();
    }
});

module.exports = {
    ANSWERS_CHANNEL_NAME,
    aiHistoryKey,
    answerInThread,
    handleFollowUp,
    isAnswerThread,
    isFollowUpForKaleia,
    openAnswerThread,
    shouldUseAnswerThread
};
