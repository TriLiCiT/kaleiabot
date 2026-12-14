// Gemini AI: settings, image input, conversation memory, and the shared askGemini() helper
const { GoogleGenAI } = require('@google/genai');

// Initialize Gemini Client
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// --- GEMINI SETTINGS ---
// Personality + length limit sent with every !ask / @mention
const KALEIA_SYSTEM_PROMPT = "You are Kaleia, a professional, upbeat but firm Discord bot built by TriLiCiT. Keep answers concise and under 2000 characters. Use Discord-friendly formatting.";
const ASK_COOLDOWN_MS = 5000; // milliseconds between AI questions per user (5000 = 5 seconds)
const askCooldowns = new Map(); // userId -> timestamp of last question

// --- GEMINI HELPERS (shared by !ask, !search, @mentions, and /ask) ---
const GEMINI_MODEL = 'gemini-3.8-flash';

// Google Search grounding is billed per search the model runs (Gemini 3 models), so it's opt-in:
// `/ask search:True` or `!search <question>`. Change to true to search on every question.
const SEARCH_BY_DEFAULT = true;

// AI replies can never ping @everyone/@here/roles (the person being replied to still gets pinged)
const AI_ALLOWED_MENTIONS = { parse: [], repliedUser: true };

// Image input limits
const SUPPORTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_IMAGES_PER_QUESTION = 3;

// Returns 0 if the user can ask now (and starts their cooldown), otherwise the seconds left to wait
function checkAskCooldown(userId) {
    const now = Date.now();
    const last = askCooldowns.get(userId) || 0;
    if (now - last < ASK_COOLDOWN_MS) {
        return Math.ceil((ASK_COOLDOWN_MS - (now - last)) / 1000);
    }
    askCooldowns.set(userId, now);
    return 0;
}

// Picks the usable images out of a list of Discord attachments.
// `problem` is only set when there were attachments but none of them were usable images.
function getImageParts(attachments) {
    const images = [];
    const problems = [];
    for (const a of attachments) {
        const type = (a.contentType || '').split(';')[0].trim().toLowerCase();
        if (!SUPPORTED_IMAGE_TYPES.includes(type)) {
            problems.push('🖼️ I can only look at PNG, JPEG, WEBP, or HEIC images with TriLiCiTs current code.');
        } else if (a.size > MAX_IMAGE_BYTES) {
            problems.push('🖼️ Image too big — please keep it under 10 MB.');
        } else {
            images.push({ url: a.url, mimeType: type });
        }
    }
    return {
        images: images.slice(0, MAX_IMAGES_PER_QUESTION),
        problem: images.length === 0 ? (problems[0] || null) : null
    };
}

// --- CONVERSATION MEMORY ---
// Kaleia remembers the last few messages of each person's conversation (per channel) so follow-up
// questions work. It's kept in memory only, so it resets on restart/redeploy or after 30 idle minutes.
const MAX_HISTORY_MESSAGES = 10; // 10 messages = 5 back-and-forth exchanges
const HISTORY_TTL_MS = 30 * 60 * 1000;
const conversationHistory = new Map(); // "channelId:userId" -> { messages: [{ role, text }], lastUsed }

function getHistory(key) {
    const entry = conversationHistory.get(key);
    if (!entry) return [];
    if (Date.now() - entry.lastUsed > HISTORY_TTL_MS) {
        conversationHistory.delete(key);
        return [];
    }
    return entry.messages;
}

// Stores one question + answer pair (always added as a pair so the history starts with a user turn)
function addToHistory(key, userText, modelText) {
    const messages = [
        ...getHistory(key),
        { role: 'user', text: userText.slice(0, 2000) },
        { role: 'model', text: modelText.slice(0, 2000) }
    ].slice(-MAX_HISTORY_MESSAGES);
    conversationHistory.set(key, { messages, lastUsed: Date.now() });
}

// True if there's a live (not expired) conversation stored under this key
const hasHistory = (key) => getHistory(key).length > 0;

// Wipes a stored conversation. Returns true if there was something to forget.
function clearHistory(key) {
    const hadHistory = getHistory(key).length > 0;
    conversationHistory.delete(key);
    return hadHistory;
}

// Sweep out conversations nobody has touched in a while
setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of conversationHistory) {
        if (now - entry.lastUsed > HISTORY_TTL_MS) conversationHistory.delete(key);
    }
}, 10 * 60 * 1000).unref();

// Sends a question (plus optional images, optional Google Search, optional conversation memory) to Gemini
// and returns the reply text. Pass a historyKey to remember/continue that conversation.
// `systemPrompt` swaps Kaleia's Discord personality for another one (the family website uses its own).
async function askGemini({ prompt, images = [], useSearch = false, historyKey = null, systemPrompt = KALEIA_SYSTEM_PROMPT }) {
    // Image parts go first, then the text prompt
    const parts = [];
    for (const img of images) {
        const res = await fetch(img.url, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(`Image download failed (${res.status})`);
        const data = Buffer.from(await res.arrayBuffer()).toString('base64');
        parts.push({ inlineData: { mimeType: img.mimeType, data } });
    }
    parts.push({ text: prompt });

    const config = { systemInstruction: systemPrompt };
    if (useSearch) config.tools = [{ googleSearch: {} }];

    // Earlier turns of this conversation (text only), then the new question
    const history = historyKey ? getHistory(historyKey) : [];
    const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
            ...history.map(h => ({ role: h.role, parts: [{ text: h.text }] })),
            { role: 'user', parts }
        ],
        config,
    });

    // Gemini can return empty text (e.g. a blocked response), so callers should handle ''
    let text = (response.text || '').trim();
    if (!text) return '';

    // Remember this exchange (images aren't stored, just a note that one was attached)
    if (historyKey) {
        const imageNote = images.length ? ` [attached ${images.length} image${images.length > 1 ? 's' : ''}]` : '';
        addToHistory(historyKey, prompt + imageNote, text);
    }

    // When Search was used, show what was searched and link the top sources
    if (useSearch) {
        const meta = response.candidates?.[0]?.groundingMetadata;
        const queries = (meta?.webSearchQueries || []).slice(0, 3);
        const sources = (meta?.groundingChunks || []).map(c => c.web).filter(w => w?.uri).slice(0, 3);
        if (queries.length) text += `\n\n🔎 *Searched:* ${queries.join(' • ')}`;
        if (sources.length) text += `\n${sources.map(s => `[${s.title || 'Source'}](<${s.uri}>)`).join(' • ')}`;
    }
    return text;
}

module.exports = { AI_ALLOWED_MENTIONS, GEMINI_MODEL, SEARCH_BY_DEFAULT, ai, askGemini, checkAskCooldown, clearHistory, getImageParts, hasHistory };
