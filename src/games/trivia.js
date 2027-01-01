// AI-written trivia
const crypto = require('crypto');
const { GEMINI_MODEL, ai } = require('../ai');
const { initUser, saveData, userData } = require('../storage');
const { checkCooldown } = require('../utils');

// ====================================================
// 🧠 TRIVIA (fresh questions written by Gemini)
// ====================================================
// Kaleia writes a new question every round. If Gemini is down, she falls back to the classic pool below.
const TRIVIA_DIFFICULTIES = {
    easy: { reward: 25, seconds: 20 },
    medium: { reward: 40, seconds: 20 },
    hard: { reward: 75, seconds: 25 }
};
// Picked at random when nobody names a topic
const TRIVIA_RANDOM_TOPICS = [
    'general knowledge', 'science', 'world history', 'geography', 'video games', 'movies and TV',
    'music', 'sports', 'technology', 'food and drink', 'animals', 'space', 'mythology', 'famous inventions'
];
const TRIVIA_COOLDOWN_MS = 15 * 1000;   // per person, since every round is a Gemini call
const TRIVIA_RECENT_MEMORY = 15;        // remembers this many recent questions per channel to avoid repeats

// Backup questions, used only if Gemini can't write one
const TRIVIA_QUESTIONS = [
    { question: 'Which planet in our solar system is known as the Red Planet?', answers: ['mars'] },
    { question: 'What is the chemical symbol for gold?', answers: ['au'] },
    { question: 'Which programming language shares its name with an island in Indonesia?', answers: ['java'] },
    { question: 'How many sides does an octagon have?', answers: ['8', 'eight'] },
    { question: 'What is the capital city of Japan?', answers: ['tokyo'] },
    { question: 'What is the largest ocean on Earth?', answers: ['pacific', 'pacific ocean'] },
    { question: 'How many legs does a spider have?', answers: ['8', 'eight'] },
    { question: 'What gas do plants absorb from the air for photosynthesis?', answers: ['carbon dioxide', 'co2'] },
    { question: 'In what year did the Titanic sink?', answers: ['1912'] },
    { question: 'What is the hardest natural substance on Earth?', answers: ['diamond', 'diamonds'] },
    { question: 'Which video game plumber wears a red cap with an M on it?', answers: ['mario', 'super mario'] },
    { question: 'What is the smallest prime number?', answers: ['2', 'two'] }
];

const triviaCooldowns = new Map();          // userId -> timestamp
const activeTriviaChannels = new Set();     // one question at a time per channel
const recentTriviaQuestions = new Map();    // channelId -> [recent question text]

// Kaleia's trivia messages (question, "Correct!", "Time's up!"). Replying to one of these pings Kaleia,
// but it's an answer to the game, not a question for her, so it shouldn't open an answer thread.
const triviaMessageIds = new Set();
const TRIVIA_MESSAGE_MEMORY = 500;
function rememberTriviaMessage(msg) {
    if (!msg?.id) return;
    triviaMessageIds.add(msg.id);
    if (triviaMessageIds.size > TRIVIA_MESSAGE_MEMORY) triviaMessageIds.delete(triviaMessageIds.values().next().value);
}
// Matches trivia messages after a restart too (when the list above has been wiped)
const TRIVIA_TEXT_PATTERN = /🧠 \*\*.+\*\* \*\(.+ coins\)\*|🎉 \*\*Correct!\*\* The answer was|⏰ Time's up! The answer was/;

// True when `message` is a Discord reply to one of Kaleia's trivia messages
async function isReplyToTrivia(message) {
    const refId = message.reference?.messageId;
    if (!refId || message.mentions.repliedUser?.id !== message.client.user.id) return false;
    if (triviaMessageIds.has(refId)) return true;
    const original = message.channel.messages.cache.get(refId)
        || await message.channel.messages.fetch(refId).catch(() => null);
    return Boolean(original && original.author.id === message.client.user.id && TRIVIA_TEXT_PATTERN.test(original.content));
}

// `!trivia star wars hard` -> { topic: 'star wars', difficulty: 'hard' }
function parseTriviaArgs(args) {
    const words = [...args];
    let difficulty = 'medium';
    const last = words[words.length - 1]?.toLowerCase();
    if (last && TRIVIA_DIFFICULTIES[last]) {
        difficulty = last;
        words.pop();
    }
    const topic = words.join(' ').trim().slice(0, 60) || null;
    return { topic, difficulty };
}

// Returns a message explaining why trivia can't start, or null if it's fine
function triviaStartProblem(channelId, userId) {
    if (activeTriviaChannels.has(channelId)) {
        return '🧠 There\'s already a trivia question running here. Answer that one first!';
    }
    const waitSecs = checkCooldown(triviaCooldowns, userId, TRIVIA_COOLDOWN_MS);
    if (waitSecs) return `⏳ Trivia is on cooldown for you. Try again in ${waitSecs}s.`;
    return null;
}

const isTriviaRunning = (channelId) => activeTriviaChannels.has(channelId);

// Lowercase, no accents/punctuation, no leading "the/a/an", so "The Pacific Ocean!" matches "pacific ocean"
function normalizeAnswer(text) {
    return String(text)
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(the|a|an) /, '');
}

function isCorrectTriviaAnswer(guess, answers) {
    const g = normalizeAnswer(guess);
    return g.length > 0 && answers.some(a => normalizeAnswer(a) === g);
}

// Gemini sometimes wraps JSON in ```json fences even when asked not to
function parseJsonLoose(text) {
    const cleaned = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    return JSON.parse(cleaned);
}

// Asks Gemini for one question. Returns { question, answers, display, fact } or null if the reply was unusable.
async function generateTriviaQuestion({ topic, difficulty, avoid = [] }) {
    const prompt =
        `Write one ${difficulty} trivia question for a Discord trivia game. Topic: "${topic}".\n` +
        'Rules:\n' +
        '- The answer must be short (1 to 3 words, or a number) so people can type it quickly.\n' +
        '- There must be exactly one correct answer. No trick questions, opinions, or facts that change over time.\n' +
        '- Do not include the answer in the question.\n' +
        (avoid.length ? `- Do not reuse any of these recent questions:\n${avoid.map(q => `  * ${q}`).join('\n')}\n` : '') +
        'Reply with only JSON in this exact shape:\n' +
        '{"question": "...", "answer": "...", "alternatives": ["other accepted answers, like a short form, a spelled-out number, or another name"], "fact": "one short fun fact about the answer"}';

    const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: 'application/json' }
    });

    const data = parseJsonLoose(response.text);
    const question = typeof data.question === 'string' ? data.question.trim() : '';
    const answer = typeof data.answer === 'string' ? data.answer.trim() : String(data.answer ?? '').trim();
    if (!question || !answer || question.length > 300 || answer.length > 60) return null;

    const alternatives = Array.isArray(data.alternatives)
        ? data.alternatives.map(a => String(a).trim()).filter(a => a && a.length <= 60)
        : [];
    const fact = typeof data.fact === 'string' ? data.fact.trim().slice(0, 300) : '';
    return { question, answers: [answer, ...alternatives].slice(0, 8), display: answer, fact };
}

// "20 seconds", "1 hour", "45 minutes"
function answerWindow(seconds) {
    const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    if (seconds < 120) return plural(seconds, 'second');
    if (seconds % 3600 === 0) return plural(seconds / 3600, 'hour');
    return plural(Math.round(seconds / 60), 'minute');
}

// Picks a topic, has Gemini write a question (or falls back to a classic one), and remembers it so `memoryKey`
// (a channel, or a chat on the family website) doesn't get repeats. Returns { q, topicLabel, difficulty }.
async function makeTriviaQuestion({ topic = null, difficulty = 'medium', memoryKey }) {
    if (!TRIVIA_DIFFICULTIES[difficulty]) difficulty = 'medium';
    const chosenTopic = topic || TRIVIA_RANDOM_TOPICS[Math.floor(Math.random() * TRIVIA_RANDOM_TOPICS.length)];
    const recent = recentTriviaQuestions.get(memoryKey) || [];
    let q = null;
    try {
        q = await generateTriviaQuestion({ topic: chosenTopic, difficulty, avoid: recent });
    } catch (err) {
        console.error('Trivia generation error:', err.message);
    }
    let topicLabel = chosenTopic;
    if (!q) {
        // Gemini couldn't help, so use a classic question at medium difficulty
        const backup = TRIVIA_QUESTIONS[Math.floor(Math.random() * TRIVIA_QUESTIONS.length)];
        q = { question: backup.question, answers: backup.answers, display: backup.answers[0], fact: '' };
        topicLabel = 'classic';
        difficulty = 'medium';
    }
    recentTriviaQuestions.set(memoryKey, [...recent, q.question].slice(-TRIVIA_RECENT_MEMORY));
    return { q, topicLabel, difficulty };
}

// ----------------------------------------------------
// 🔠 MULTIPLE CHOICE (the arcade on the family website)
// ----------------------------------------------------
const TRIVIA_AI_TIMEOUT_MS = 15 * 1000; // someone is looking at the page: after this, a classic question will do

// Classic questions for when Gemini can't write one: [question, right answer, three wrong ones]
const CHOICE_QUESTIONS = [
    ['Which planet is known as the Red Planet?', 'Mars', 'Venus', 'Jupiter', 'Mercury'],
    ['How many legs does a spider have?', '8', '6', '10', '12'],
    ['What is the largest ocean on Earth?', 'Pacific', 'Atlantic', 'Indian', 'Arctic'],
    ['What is the capital city of Japan?', 'Tokyo', 'Kyoto', 'Osaka', 'Seoul'],
    ['What gas do plants take in from the air to make food?', 'Carbon dioxide', 'Oxygen', 'Helium', 'Hydrogen'],
    ['In what year did the Titanic sink?', '1912', '1905', '1923', '1898'],
    ['What is the hardest natural substance on Earth?', 'Diamond', 'Quartz', 'Granite', 'Gold'],
    ['Which is the only bird that can fly backwards?', 'Hummingbird', 'Owl', 'Parrot', 'Swallow'],
    ['How many sides does an octagon have?', '8', '6', '7', '10'],
    ['What is the chemical symbol for gold?', 'Au', 'Go', 'Ag', 'Gd'],
    ['Which animal is the tallest in the world?', 'Giraffe', 'Elephant', 'Ostrich', 'Moose'],
    ['How many hearts does an octopus have?', '3', '1', '2', '4'],
    ['What is the smallest country in the world?', 'Vatican City', 'Monaco', 'Malta', 'Liechtenstein'],
    ['Which instrument has 88 keys?', 'Piano', 'Accordion', 'Organ', 'Harpsichord'],
    ['What do bees collect to make honey?', 'Nectar', 'Water', 'Sap', 'Leaves'],
    ['How many players does a soccer team have on the field?', '11', '9', '10', '12'],
    ['What is the longest bone in the human body?', 'Thigh bone', 'Shin bone', 'Upper arm bone', 'Backbone'],
    ['Which country gave the United States the Statue of Liberty?', 'France', 'England', 'Italy', 'Spain'],
    ['What is frozen carbon dioxide called?', 'Dry ice', 'Black ice', 'Slush', 'Frost'],
    ['Which planet has the most visible rings?', 'Saturn', 'Uranus', 'Neptune', 'Jupiter'],
    ['What kind of animal is a Komodo dragon?', 'A lizard', 'A snake', 'A crocodile', 'A turtle'],
    ['Which spice is the most expensive by weight?', 'Saffron', 'Cinnamon', 'Vanilla', 'Cardamom'],
    ['How many strings does a standard violin have?', '4', '5', '6', '3'],
    ['On which continent is the Sahara Desert?', 'Africa', 'Asia', 'Australia', 'South America']
];

// Four choices in a random order, or null when they aren't four different ones. Returns { question, choices, correct, fact }.
function asChoices({ question, answer, wrong, fact = '' }) {
    const text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    const list = [answer, ...(Array.isArray(wrong) ? wrong : []).slice(0, 3)].map(c => text(c, 90));
    if (!text(question, 300) || list.length !== 4 || list.some(c => !c) || new Set(list.map(c => c.toLowerCase())).size !== 4) return null;
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = crypto.randomInt(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    return { question: text(question, 300), choices: order.map(i => list[i]), correct: order.indexOf(0), fact: text(fact, 300) };
}

async function generateTriviaChoice({ topic, difficulty, avoid = [] }) {
    const prompt =
        `Write one ${difficulty} multiple-choice trivia question for a family game. Topic: "${topic.replace(/"/g, '\'')}".\n` +
        'Rules:\n' +
        '- Exactly one choice is correct. No trick questions, opinions, or facts that change over time.\n' +
        '- The three wrong choices must be clearly wrong but believable: the same kind of thing as the answer, and about as long.\n' +
        '- Do not include the answer in the question. Keep every choice under 60 characters.\n' +
        '- Kids play too, so keep it clean. If the topic isn\'t suitable, ask about animals instead.\n' +
        (avoid.length ? `- Do not reuse any of these recent questions:\n${avoid.map(q => `  * ${q}`).join('\n')}\n` : '') +
        'Reply with only JSON in this exact shape:\n' +
        '{"question": "...", "answer": "...", "wrong": ["...", "...", "..."], "fact": "one short fun fact about the answer"}';
    const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: 'application/json', abortSignal: AbortSignal.timeout(TRIVIA_AI_TIMEOUT_MS) }
    });
    return asChoices(parseJsonLoose(response.text));
}

// One multiple-choice question that `memoryKey` (a person) hasn't had lately. `useAi: false` goes straight to the classic ones.
// Returns { question, choices: [4], correct: 0-3, fact, topicLabel, difficulty, ai }.
async function makeTriviaChoice({ topic = null, difficulty = 'medium', memoryKey, useAi = true }) {
    if (!TRIVIA_DIFFICULTIES[difficulty]) difficulty = 'medium';
    const chosenTopic = topic || TRIVIA_RANDOM_TOPICS[Math.floor(Math.random() * TRIVIA_RANDOM_TOPICS.length)];
    const recent = recentTriviaQuestions.get(memoryKey) || [];
    let q = null;
    if (useAi) {
        try { q = await generateTriviaChoice({ topic: chosenTopic, difficulty, avoid: recent }); } catch (err) { console.error('Trivia generation error:', err.message); }
    }
    const made = Boolean(q);
    if (!q) {
        const fresh = CHOICE_QUESTIONS.filter(([question]) => !recent.includes(question));
        const [question, answer, ...wrong] = (fresh.length ? fresh : CHOICE_QUESTIONS)[Math.floor(Math.random() * (fresh.length || CHOICE_QUESTIONS.length))];
        q = asChoices({ question, answer, wrong });
    }
    recentTriviaQuestions.set(memoryKey, [...recent, q.question].slice(-TRIVIA_RECENT_MEMORY));
    return { ...q, topicLabel: made ? chosenTopic : 'classic', difficulty: made ? difficulty : 'medium', ai: made };
}

// Runs one round of trivia in `channel`. `send(payload)` posts the question (used by both the ! and / versions).
// Scheduled trivia passes `seconds`, `reward`, and `title` to run a longer round with a bigger prize.
async function runTrivia(channel, { topic = null, difficulty = 'medium', seconds: secondsOverride = null, reward: rewardOverride = null, title = 'Trivia Time!' }, send) {
    activeTriviaChannels.add(channel.id);

    try {
        const made = await makeTriviaQuestion({ topic, difficulty, memoryKey: channel.id });
        const { q, topicLabel } = made;
        difficulty = made.difficulty;

        const reward = rewardOverride ?? TRIVIA_DIFFICULTIES[difficulty].reward;
        const seconds = secondsOverride ?? TRIVIA_DIFFICULTIES[difficulty].seconds;
        const questionMessage = await send({
            content: `🧠 **${title}** *(${topicLabel} · ${difficulty} · ${reward} coins)*\nYou have **${answerWindow(seconds)}** to answer in chat:\n> **${q.question}**`,
            allowedMentions: { parse: [] }
        });
        rememberTriviaMessage(questionMessage);

        const factLine = q.fact ? `\n💡 ${q.fact}` : '';
        const collector = channel.createMessageCollector({ filter: m => !m.author.bot, time: seconds * 1000 });
        let winner = null;

        collector.on('collect', (m) => {
            if (winner || !isCorrectTriviaAnswer(m.content, q.answers)) return;
            winner = m.author;
            collector.stop('answered');
            initUser(m.author.id);
            userData[m.author.id].balance += reward;
            saveData();
            m.reply({ content: `🎉 **Correct!** The answer was **${q.display}**. You won **${reward} coins**! 🪙${factLine}`, allowedMentions: { parse: [], repliedUser: true } }).then(rememberTriviaMessage).catch(() => {});
        });

        collector.on('end', () => {
            activeTriviaChannels.delete(channel.id);
            if (!winner) {
                channel.send({ content: `⏰ Time's up! The answer was **${q.display}**.${factLine}`, allowedMentions: { parse: [] } }).then(rememberTriviaMessage).catch(() => {});
            }
        });
    } catch (err) {
        // Something broke before the collector started, so free the channel for the next round
        activeTriviaChannels.delete(channel.id);
        console.error('Trivia error:', err);
    }
}

module.exports = { TRIVIA_DIFFICULTIES, answerWindow, isCorrectTriviaAnswer, isReplyToTrivia, isTriviaRunning, makeTriviaChoice, makeTriviaQuestion, parseTriviaArgs, runTrivia, triviaStartProblem };
