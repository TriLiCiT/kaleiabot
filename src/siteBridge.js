// Kaleia on the family website (trilicit.live): she chats there like she does here.
//
//   💬 @kaleia in the site's chat: she answers in a thread under the question and keeps answering follow-ups there
//      (in a private chat with her, she just answers). Same Gemini brain, site-friendly plain text.
//   📷 Photos: a photo sent with the @kaleia (or picked with "🤖 Ask @Kaleia" in the site's right-click menu) comes
//      with a short-lived picture address from the site, so she can look at it, like on Discord.
//   🎮 !trivia, !slots, !guess, !balance, !daily, !link in the site's chat. Coins are shared with Discord once
//      someone links their accounts (/linksite here gives a code, `!link CODE` on the site uses it).
//   🎰 The Arcade page on the site: slots, trivia and daily coins, played here with the same coins (siteArcade.js).
//   📅 Questions about what's coming up, birthdays, who's going or bringing what: she gets the family calendar with them
//      (siteCalendar.js). Only for answers on the site itself, never for the public front page or Discord.
//   🔁 Mirror (optional): one Discord channel and one site chat copy messages both ways.
//   🌐 The "Ask Kaleia" bubble on the site's public front page: she answers visitors using only public info.
//   📰 @kaleia in the site's family feed (a post, a comment, or a reply to one of her comments): she answers with a
//      comment in the same conversation. She gets the post, the comments around the question, a photo from the post,
//      and, on her own forecast or headlines posts, what they said.
//   ✨ "Catch me up" in the site's chat: someone who missed a lot asks for the short version, and she writes a summary
//      that only they see (it's never posted). The site sends only chats she can already read, with spoilers hidden.
//
// It talks to the site's side door (kaleia.js on the site) with the same token as the photo feed (familySite.js).
// Railway Variables:
//   FAMILY_SITE_TOKEN        (already set for the photo feed) turns this on. Must match BOT_FEED_TOKEN on the site.
//   FAMILY_SITE_URL          optional, default https://trilicit.live
//   SITE_CHAT                optional: set to off to keep Kaleia out of the site's chat and front page
//   SITE_MIRROR_CHANNEL_ID   optional: the Discord channel to copy both ways
//   SITE_MIRROR_ROOM         optional: which site chat it pairs with: 0 = Family chat (default), or a room's number
//                            (the number after ?room= in the site's address bar; add Kaleia to that room first)
const path = require('path');
const crypto = require('crypto');
const { PermissionFlagsBits } = require('discord.js');
const { SEARCH_BY_DEFAULT, askGemini, checkAskCooldown } = require('./ai');
const { client } = require('./client');
const { activeStreak, claimDailyOn } = require('./economy');
const { rollSlots } = require('./games/slots');
const { TRIVIA_DIFFICULTIES, answerWindow, isCorrectTriviaAnswer, makeTriviaQuestion, parseTriviaArgs } = require('./games/trivia');
const { createSiteArcade } = require('./siteArcade');
const { createSiteCalendar } = require('./siteCalendar');
const { DATA_DIR, initUser, readJsonFile, saveData, userData, writeJsonFile } = require('./storage');

// ----------------------------------------------------
// ⚙️ SETTINGS
// ----------------------------------------------------
const WAIT_SECONDS = 25;               // the site holds each request open this long when nothing is new
const SITE_TRIVIA_EXTRA_SECONDS = 15;  // site chat is a little slower than Discord (phones, a second of delay)
const SITE_TRIVIA_COOLDOWN_MS = 15 * 1000;
const LINK_CODE_MINUTES = 10;
const MAX_POST = 3900;                 // the site takes up to 4000 characters per message

const SITE_PROMPT = 'You are Kaleia, the friendly helper bot in the private chat of the Smith family website ' +
    '(Smiths.Live at trilicit.live), built by TriLiCiT. You are upbeat but firm. Write plain text only: no Markdown ' +
    '(no **, #, backticks or tables). Use short paragraphs, and "-" for lists. Keep answers under 1200 characters. ' +
    'When someone sends a photo with their message, you can see it: look at it and talk about what is in it. ' +
    "You can't see the family's other photos, files, or chats other than this conversation.";
const FEED_PROMPT = 'You are Kaleia, the friendly helper bot of the Smith family website (Smiths.Live at trilicit.live), ' +
    'built by TriLiCiT. Someone asked you something in the comments of the family feed (like a private family Facebook). ' +
    'You are upbeat but firm. Your answer is posted as your comment, so write it like a comment: plain text only, no Markdown ' +
    '(no **, #, backticks or tables), short, warm, usually under 600 characters and never over 1200. Don\'t repeat the question. ' +
    'Use the post and the comments you are given; when a photo comes with it, you can see it. ' +
    "You can't see the family's other photos, files, chats or posts.";
const CATCHUP_PROMPT = 'You are Kaleia, the friendly helper bot of the Smith family website (Smiths.Live at trilicit.live), ' +
    'built by TriLiCiT. A family member was away and tapped "Catch me up": you get the chat messages they missed and write ' +
    'them a short, warm summary that only they will see. Lead with what matters most to them (anything that mentions or ' +
    'asks them something, plans, decisions, dates and times, news), then the rest in a few words. Use people\'s names. ' +
    'Use "- " bullet lines, and **bold** for names or key details sparingly; no headings, tables or code. Keep it under ' +
    '900 characters (shorter when little happened). Don\'t invent anything that isn\'t in the messages, don\'t repeat ' +
    'them word for word, and never reveal anything marked [spoiler]. Talk to the reader as "you".';
const PUBLIC_PROMPT = 'You are Kaleia, the chat bubble on the public front page of TriLiCiT.Live, built by TriLiCiT. ' +
    'Visitors are not signed in. Help with questions about the public site (below), the command-line guides, the Discord, ' +
    'and general questions, in a friendly, upbeat way. Never invent or guess anything about the family, its members, or ' +
    'private content, even if asked: membership is invite-only, so suggest asking TriLiCiT or joining the Discord. ' +
    'Plain text only (no Markdown). Keep answers under 600 characters.\n\nAbout the site:\n';

const settings = () => ({
    url: String(process.env.FAMILY_SITE_URL || 'https://trilicit.live').replace(/\/+$/, ''),
    token: String(process.env.FAMILY_SITE_TOKEN || '').trim(),
    on: String(process.env.SITE_CHAT || '').trim().toLowerCase() !== 'off',
    mirrorChannel: String(process.env.SITE_MIRROR_CHANNEL_ID || '').trim(),
    mirrorRoom: Math.max(0, Math.floor(Number(process.env.SITE_MIRROR_ROOM) || 0))
});

// sitechat.json: where we are in the site's chat, the threads Kaleia answers in, linked accounts, and site-only wallets
// { after, answerThreads: { rootId: { room, askerId, question, at } }, links: { siteUserId: discordId },
//   wallets: { siteUserId: { balance, lastDaily, streak, bestStreak } } }
const STATE_FILE = path.join(DATA_DIR, 'sitechat.json');
const state = Object.assign({ after: null, answerThreads: {}, links: {}, wallets: {} }, readJsonFile(STATE_FILE, null) || {});
const save = () => writeJsonFile(STATE_FILE, state);

let me = null; // Kaleia's account on the site: { id, username, name }
let warned = '';
const warnOnce = (msg) => { if (warned !== msg) { warned = msg; console.error(`Site chat: ${msg}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (t, n) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const locOf = (item) => `${item.room}:${item.thread_root || 0}`;

// Gemini writes Discord-style Markdown; the site shows plain text, so take the marks out.
function toPlain(text) {
    return String(text || '')
        .replace(/\[([^\]]+)\]\(<?(https?:\/\/[^)>\s]+)>?\)/g, '$1: $2')
        .replace(/```[a-z0-9]*\n?/gi, '')
        .replace(/`([^`\n]+)`/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^-#\s*/gm, '')
        .replace(/^>\s?/gm, '')
        .replace(/\*\*(.+?)\*\*/gs, '$1')
        .replace(/__(.+?)__/gs, '$1')
        .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?:;]|$)/gm, '$1$2')
        .replace(/^(\s*)\*\s+/gm, '$1- ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// ----------------------------------------------------
// 🌐 TALKING TO THE SITE
// ----------------------------------------------------
async function siteFetch(p, { body = null, timeout = 20000 } = {}) {
    const s = settings();
    const res = await fetch(`${s.url}${p}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${s.token}`, 'User-Agent': 'KaleiaBot site chat', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout)
    });
    return res;
}

// Posts in the site's chat as Kaleia. Returns { id, url } or null.
async function sitePost({ room = 0, threadRoot = 0, replyTo = 0, body, kind = 'answer', ping = [], viaName = '', threadTitle = '' }) {
    try {
        const res = await siteFetch('/api/bot/chat', { body: { room, thread_root: threadRoot || undefined, reply_to: replyTo || undefined, body: clip(body, MAX_POST), kind, ping, via_name: viaName || undefined, thread_title: threadTitle || undefined } });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { console.error(`Site chat: posting failed (${res.status}): ${data.error || ''}`); return null; }
        return data;
    } catch (err) {
        console.error('Site chat: posting failed:', err.message);
        return null;
    }
}
// Answers a message in the same place (same chat, same thread)
const replyHere = (item, body, kind = 'game', ping = []) => sitePost({ room: item.room, threadRoot: item.thread_root, replyTo: item.id, body, kind, ping });

// ----------------------------------------------------
// 💰 COINS: linked site accounts share the Discord balance; others get a site-only wallet
// ----------------------------------------------------
function walletOf(siteUserId) {
    const discordId = state.links[siteUserId];
    if (discordId) {
        initUser(discordId);
        return { linked: true, discordId, get record() { return userData[discordId]; }, save: saveData, get balance() { return userData[discordId].balance; }, add(n) { userData[discordId].balance += n; saveData(); } };
    }
    if (!state.wallets[siteUserId]) { state.wallets[siteUserId] = { balance: 100 }; save(); }
    const w = state.wallets[siteUserId];
    return { linked: false, record: w, save, get balance() { return w.balance; }, add(n) { w.balance += n; save(); } };
}
// Everyone's coins, for the board on the site's Arcade page: { siteUserId: coins }
function allCoins() {
    const out = {};
    for (const [id, w] of Object.entries(state.wallets)) out[id] = w.balance;
    for (const [id, discordId] of Object.entries(state.links)) if (userData[discordId]) out[id] = userData[discordId].balance;
    return out;
}

// What the site's Arcade page sends her, and the family calendar for her answers
const arcade = createSiteArcade({
    walletOf, allCoins,
    post: async (id, body) => {
        try {
            const res = await siteFetch(`/api/bot/arcade/${id}`, { body, timeout: 8000 });
            if (!res.ok && res.status !== 404) console.error(`Site arcade: the site answered ${res.status}`);
            return res.ok || res.status === 404; // (404: the page gave up waiting, so there is nobody to tell)
        } catch (err) { console.error('Site arcade:', err.message); return false; }
    }
});
const calendar = createSiteCalendar({ siteFetch });
let siteHasArcade = false; // the site says so by sending a list of moves, even an empty one

// Link codes: /linksite (or !linksite) on Discord makes one, `!link CODE` on the site uses it
const linkCodes = new Map(); // code -> { discordId, expires }
const linkTries = new Map(); // siteUserId -> [times of wrong codes]
function createLinkCode(discordId) {
    for (const [code, v] of linkCodes) if (v.discordId === discordId || v.expires < Date.now()) linkCodes.delete(code);
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += letters[crypto.randomInt(letters.length)];
    linkCodes.set(code, { discordId, expires: Date.now() + LINK_CODE_MINUTES * 60 * 1000 });
    return { code, minutes: LINK_CODE_MINUTES };
}
// Text for /linksite and !linksite
function linkCodeText(discordId) {
    if (!siteChatOn()) return '🏡 The family website link isn\'t set up on this bot yet.';
    const { code, minutes } = createLinkCode(discordId);
    const linkedTo = Object.entries(state.links).find(([, d]) => d === discordId);
    return `🔗 Your code is **${code}** (works for ${minutes} minutes).\nOn the family website, type \`!link ${code}\` in any chat Kaleia is in. Your coins will be shared between Discord and the site.` +
        (linkedTo ? '\n-# You\'re already linked to a site account; using the code again moves the link to the new one.' : '') +
        '\n-# Keep the code to yourself: whoever types it gets linked to your Discord coins.';
}

// ----------------------------------------------------
// 🎮 GAMES IN THE SITE'S CHAT
// ----------------------------------------------------
const siteTrivia = new Map();      // location -> { q, reward, questionId, timer }
const triviaStarting = new Set();  // locations where a question is being written right now
const triviaCooldowns = new Map(); // siteUserId -> time
const siteGuess = new Map();       // siteUserId -> { target, attempts, startedAt, loc }

async function startTrivia(item, args) {
    const loc = locOf(item);
    if (siteTrivia.has(loc) || triviaStarting.has(loc)) return replyHere(item, '🧠 There\'s already a trivia question running here. Answer that one first!');
    const last = triviaCooldowns.get(item.author.id) || 0;
    if (Date.now() - last < SITE_TRIVIA_COOLDOWN_MS) return replyHere(item, `⏳ Trivia is on cooldown for you. Try again in ${Math.ceil((SITE_TRIVIA_COOLDOWN_MS - (Date.now() - last)) / 1000)}s.`);
    triviaCooldowns.set(item.author.id, Date.now());
    triviaStarting.add(loc);
    try {
        const { topic, difficulty: asked } = parseTriviaArgs(args);
        const { q, topicLabel, difficulty } = await makeTriviaQuestion({ topic, difficulty: asked, memoryKey: `site:${loc}` });
        const reward = TRIVIA_DIFFICULTIES[difficulty].reward;
        const seconds = TRIVIA_DIFFICULTIES[difficulty].seconds + SITE_TRIVIA_EXTRA_SECONDS;
        const posted = await sitePost({ room: item.room, threadRoot: item.thread_root, body: `🧠 Trivia time! (${topicLabel} · ${difficulty} · ${reward} coins)\nYou have ${answerWindow(seconds)} to answer in chat:\n❓ ${q.question}`, kind: 'game' });
        if (!posted) return;
        const timer = setTimeout(() => {
            siteTrivia.delete(loc);
            sitePost({ room: item.room, threadRoot: item.thread_root, replyTo: posted.id, body: `⏰ Time's up! The answer was ${q.display}.${q.fact ? `\n💡 ${q.fact}` : ''}`, kind: 'game' });
        }, seconds * 1000);
        timer.unref?.();
        siteTrivia.set(loc, { q, reward, questionId: posted.id, timer });
    } finally { triviaStarting.delete(loc); }
}

// True if the message answered a running trivia question here
function checkTriviaAnswer(item) {
    const game = siteTrivia.get(locOf(item));
    if (!game || !isCorrectTriviaAnswer(item.body, game.q.answers)) return false;
    clearTimeout(game.timer);
    siteTrivia.delete(locOf(item));
    const wallet = walletOf(item.author.id);
    wallet.add(game.reward);
    replyHere(item, `🎉 Correct, @${item.author.username}! The answer was ${game.q.display}. You won ${game.reward} coins! 🪙${game.q.fact ? `\n💡 ${game.q.fact}` : ''}`, 'game', [item.author.username]);
    return true;
}

// The number guessing game: !guess starts it, then numbers in the same chat are guesses
function checkGuess(item) {
    const game = siteGuess.get(item.author.id);
    if (!game || game.loc !== locOf(item) || !/^\d{1,3}$/.test(item.body.trim())) return false;
    if (Date.now() - game.startedAt > 10 * 60 * 1000) { siteGuess.delete(item.author.id); return false; }
    const n = parseInt(item.body.trim(), 10);
    game.attempts += 1;
    if (n === game.target) {
        const reward = Math.max(100 - (game.attempts - 1) * 15, 25);
        walletOf(item.author.id).add(reward);
        siteGuess.delete(item.author.id);
        replyHere(item, `🎉 Correct! The secret number was ${game.target}. You got it in ${game.attempts} tr${game.attempts === 1 ? 'y' : 'ies'} and won ${reward} coins! 🪙`);
    } else if (game.attempts >= 6) {
        siteGuess.delete(item.author.id);
        replyHere(item, `💥 Out of tries! The number was ${game.target}. Better luck next time!`);
    } else {
        replyHere(item, `${n < game.target ? '📈 Higher!' : '📉 Lower!'} (try ${game.attempts}/6)`);
    }
    return true;
}

const SITE_HELP = '🤖 Hi, I\'m Kaleia! Here\'s what I can do in chat:\n' +
    '- @{me} followed by a question: I answer in a thread and keep answering follow-ups there\n' +
    '- !trivia [topic] [easy|medium|hard]: a trivia question for coins\n' +
    '- !slots <bet>: spin the slot machine\n' +
    '- !guess: guess my number from 1 to 100 in 6 tries\n' +
    '- !balance: your coins · !daily: daily coins\n' +
    '- !link CODE: share coins with your Discord account (get a code with /linksite in Discord)\n' +
    '- Ask me what\'s coming up on the family calendar, too: whose birthday is next, who\'s bringing what';

// Starts a reply without waiting for it, and says the command was handled
const done = (promise) => { promise?.catch?.((err) => console.error('Site chat: command failed:', err)); return true; };

async function handleCommand(item) {
    const args = item.body.trim().split(/\s+/);
    const command = args.shift().toLowerCase();
    const uid = item.author.id;

    if (command === '!help' || command === '!kaleia') return done(replyHere(item, SITE_HELP.replace('{me}', me.username) + (siteHasArcade ? `\n- There's an Arcade page with slots, trivia and the coin board: ${settings().url}/arcade` : ''), 'info'));
    if (command === '!ask') return done(startAnswer({ ...item, body: args.join(' '), mentions_kaleia: true }));
    if (command === '!trivia') return done(startTrivia(item, args));
    if (command === '!balance' || command === '!bal') {
        const w = walletOf(uid);
        return done(replyHere(item, `💰 ${item.author.name}, you have ${w.balance} coins${w.linked ? ' (shared with Discord)' : '. Type !link with a code from /linksite in Discord to share coins with Discord'}.`));
    }
    if (command === '!slots') {
        const bet = parseInt(args[0], 10);
        if (!Number.isInteger(bet) || bet <= 0) return done(replyHere(item, '🎰 Usage: !slots <amount> (more than 0)'));
        const w = walletOf(uid);
        if (w.balance < bet) return done(replyHere(item, `🎰 You only have ${w.balance} coins.`));
        const { reels, net, resultMsg } = rollSlots(bet);
        w.add(net);
        return done(replyHere(item, `🎰 [ ${reels.join(' | ')} ]\n${toPlain(resultMsg)}\nBalance: ${w.balance} coins`));
    }
    if (command === '!guess') {
        if (siteGuess.has(uid) && Date.now() - siteGuess.get(uid).startedAt < 10 * 60 * 1000) return done(replyHere(item, '🔢 You already have a game going! Send a number from 1 to 100.'));
        siteGuess.set(uid, { target: crypto.randomInt(1, 101), attempts: 0, startedAt: Date.now(), loc: locOf(item) });
        return done(replyHere(item, '🔢 I\'m thinking of a number from 1 to 100. You have 6 tries: send a number!'));
    }
    if (command === '!daily') {
        const w = walletOf(uid);
        const r = claimDailyOn(w.record, w.save);
        if (!r.claimed) return done(replyHere(item, `⏰ You already claimed today. Come back in about ${Math.ceil((r.nextClaimAt - Date.now()) / 3600000)} hour(s).`));
        return done(replyHere(item, `📅 +${r.reward} coins! 🔥 ${r.streak}-day streak. Balance: ${r.balance} coins.`));
    }
    if (command === '!link') {
        const tries = (linkTries.get(uid) || []).filter(t => Date.now() - t < 10 * 60 * 1000);
        if (tries.length >= 5) return done(replyHere(item, '⏳ Too many wrong codes. Wait 10 minutes and try again.'));
        const code = String(args[0] || '').toUpperCase();
        const entry = linkCodes.get(code);
        if (!entry || entry.expires < Date.now()) {
            linkTries.set(uid, [...tries, Date.now()]);
            return done(replyHere(item, '🔗 That code didn\'t work. Use /linksite in Discord to get a fresh one, then type !link CODE here.'));
        }
        linkCodes.delete(code);
        for (const [siteId, d] of Object.entries(state.links)) if (d === entry.discordId) delete state.links[siteId]; // one site account per Discord account
        // Coins won on the site (above the 100 everyone starts with) move over to Discord
        const siteWallet = state.wallets[uid];
        const moved = siteWallet ? Math.max(0, siteWallet.balance - 100) : 0;
        delete state.wallets[uid];
        state.links[uid] = entry.discordId;
        save();
        initUser(entry.discordId);
        const onDiscord = userData[entry.discordId];
        onDiscord.balance += moved;
        if ((siteWallet?.lastDaily || 0) > (onDiscord.lastDaily || 0)) { // daily coins already taken here today count there too
            onDiscord.streak = Math.max(activeStreak(onDiscord), activeStreak(siteWallet));
            onDiscord.bestStreak = Math.max(onDiscord.bestStreak || 0, onDiscord.streak);
            onDiscord.lastDaily = siteWallet.lastDaily;
        }
        saveData();
        const user = await client.users.fetch(entry.discordId).catch(() => null);
        return done(replyHere(item, `✅ Linked to ${user ? user.username : 'your Discord account'}! Your coins are shared now${moved ? ` (moved ${moved} coins you won here)` : ''}. Balance: ${userData[entry.discordId].balance} coins.`));
    }
    if (command === '!unlink') {
        if (!state.links[uid]) return done(replyHere(item, '🔗 Your site account isn\'t linked to Discord.'));
        state.wallets[uid] = { balance: 100, lastDaily: userData[state.links[uid]]?.lastDaily || 0 }; // (no second daily coins the same day)
        delete state.links[uid]; save();
        return done(replyHere(item, '🔓 Unlinked. Your Discord coins stay on Discord; you start fresh here with 100 coins.'));
    }
    return false; // not one of Kaleia's commands
}

// ----------------------------------------------------
// 💬 ANSWERS
// ----------------------------------------------------
// Should Kaleia answer this message? (She never answers people clearly talking to someone else.)
function isQuestionForKaleia(item) {
    if (item.room_kind === 'dm') return true; // a private chat with Kaleia: everything is for her
    if (item.mentions_kaleia) return true;
    if (item.reply_to?.kaleia && ['answer', 'info'].includes(item.reply_to.kind)) return true; // a reply to one of her answers
    // Follow-ups in a thread she's answering in
    if (item.thread_root && state.answerThreads[item.thread_root]) {
        if (item.reply_to && !item.reply_to.kaleia) return false; // replying to another person
        if (item.mentions_others.length) return false;              // @-ing another person
        return true;
    }
    return false;
}

function startAnswer(item) {
    answer(item).catch((err) => console.error('Site chat: answer failed:', err));
}

async function answer(item) {
    const mention = new RegExp(`@​?${me.username.replace(/[.]/g, '\\.')}\\b`, 'gi');
    // A photo comes with an address the site signed for her (it works for 15 minutes)
    const images = item.file?.image ? [{ url: item.file.image, mimeType: 'image/jpeg' }] : [];
    let question = item.body.replace(mention, '').trim();
    if (!question && images.length) question = 'Take a look at this photo and tell me what you see.';
    if (!question) {
        const nudge = item.file ? '📎 I can look at photos, but not videos or other files. Ask me in words!' : 'Hit me with a question! Example: @' + me.username + ' how do I convert C to F?';
        return replyHere(item, nudge, 'info');
    }
    const waitSecs = checkAskCooldown(`site:${item.author.id}`);
    if (waitSecs) return replyHere(item, `⏳ Slow down! Try again in ${waitSecs}s.`, 'info');

    // Where the answer goes: the same private chat, the thread it was asked in, or a new thread under the question
    const dm = item.room_kind === 'dm';
    const threadRoot = dm ? item.thread_root : (item.thread_root || item.id);
    const newThread = !dm && !item.thread_root;
    if (!dm && !state.answerThreads[threadRoot]) {
        state.answerThreads[threadRoot] = { room: item.room, askerId: item.author.id, question: clip(question, 500), at: Date.now() };
        save();
    }
    const info = state.answerThreads[threadRoot];
    if (info) { info.at = Date.now(); save(); }
    const historyKey = dm ? `site:dm:${item.room}` : `site:thread:${threadRoot}`;
    let prompt = !info || info.askerId === item.author.id || dm ? question : `${item.author.name} asks: ${question}`;
    if (!newThread && info?.question && info.askerId !== item.author.id) prompt = `(This thread started with the question: "${info.question}")\n${prompt}`;

    const systemPrompt = SITE_PROMPT + await calendar.partFor(question, historyKey);
    let text;
    try {
        try {
            text = toPlain(await askGemini({ prompt, images, useSearch: SEARCH_BY_DEFAULT, historyKey, systemPrompt }));
        } catch (err) {
            if (!images.length) throw err;
            // The photo didn't load (an old link, or the site was busy): answer in words, and say so
            console.error('Site chat: the photo did not load:', err.message);
            text = toPlain(await askGemini({ prompt: `(The photo they sent didn't load for you, so say you couldn't see it.)\n${prompt}`, useSearch: SEARCH_BY_DEFAULT, historyKey, systemPrompt }));
        }
    } catch (err) {
        console.error('Gemini API Error (site chat):', err.message);
        return sitePost({ room: item.room, threadRoot: dm ? item.thread_root : threadRoot, replyTo: item.id, body: '⚠️ Sorry, I ran into an issue connecting to my AI brain. Please try again in a moment!', kind: 'info' });
    }
    if (!text) text = '🤔 I couldn\'t come up with a response to that one. Try rephrasing it!';
    if (newThread) {
        return sitePost({ room: item.room, threadRoot, body: `@${item.author.username} ${text}`, ping: [item.author.username], kind: 'answer', threadTitle: clip(`${images.length ? '📷' : '❓'} ${question.replace(/\s+/g, ' ')}`, 80) });
    }
    return sitePost({ room: item.room, threadRoot: dm ? item.thread_root : threadRoot, replyTo: item.id, body: text, kind: 'answer' });
}

// ----------------------------------------------------
// 📰 THE FAMILY FEED: @kaleia in a post or comment
// ----------------------------------------------------
const feedBusy = new Set(); // questions being answered right now (the site hands one out again after 3 minutes)

// The words Kaleia gets: the post, what it's about, the conversation so far, and the question.
function feedPrompt(f) {
    const mention = me ? new RegExp(`@\u200b?${me.username.replace(/[.]/g, '\\.')}\\b`, 'gi') : null;
    const question = (mention ? f.ask.text.replace(mention, '') : f.ask.text).replace(/[ \t]{2,}/g, ' ').trim();
    const p = f.post;
    const lines = [];
    if (p.by_kaleia) lines.push(p.about);
    else {
        const extras = [p.photos ? `${p.photos} photo${p.photos === 1 ? '' : 's'}` : '', p.videos ? `${p.videos} video${p.videos === 1 ? '' : 's'}` : '', p.songs?.length ? `songs: ${p.songs.join(', ')}` : '', p.place ? `at ${p.place}` : '', p.feeling ? `feeling ${p.feeling}` : ''].filter(Boolean);
        if (f.ask.comment_id) lines.push(`The post, by ${p.author}${extras.length ? ` (${extras.join(', ')})` : ''}: ${p.text || '(no words)'}`);
        else if (extras.length) lines.push(`${p.author}'s post has ${extras.join(', ')}.`);
        if (p.about) lines.push(p.about);
    }
    if (f.thread?.length) lines.push('The comments before this one:\n' + f.thread.map((t) => `- ${t.kaleia ? 'You (Kaleia)' : t.name}: ${t.text}`).join('\n'));
    lines.push(`${f.ask.by.name} ${f.ask.comment_id ? 'comments' : 'posts'}: ${question || (f.ask.gif ? '(a GIF)' : '(just your name)')}`);
    if (!question && !p.image) lines.push('(They only said your name: say hi and ask what they\'d like to know.)');
    else if (!question && p.image) lines.push('(They only said your name: take a look at the photo and say something about it.)');
    return lines.filter(Boolean).join('\n\n');
}

async function answerFeed(f) {
    if (feedBusy.has(f.ask.id)) return;
    feedBusy.add(f.ask.id);
    try {
        // A busy asker waits out the cooldown instead of being told off: the feed isn't a live chat.
        const waitSecs = checkAskCooldown(`site:${f.ask.by.id}`);
        if (waitSecs) await sleep(Math.min(waitSecs, 60) * 1000);
        const images = f.post.image ? [{ url: f.post.image, mimeType: 'image/jpeg' }] : [];
        const historyKey = `site:feed:${f.post.id}:${f.conversation || `p${f.ask.id}`}`;
        const prompt = feedPrompt(f);
        const systemPrompt = FEED_PROMPT + await calendar.partFor(f.ask.text, historyKey);
        let text = '';
        try {
            try {
                text = toPlain(await askGemini({ prompt, images, useSearch: SEARCH_BY_DEFAULT, historyKey, systemPrompt }));
            } catch (err) {
                if (!images.length) throw err;
                console.error('Site feed: the photo did not load:', err.message);
                text = toPlain(await askGemini({ prompt: `(The photo in the post didn't load for you, so don't describe it.)\n${prompt}`, useSearch: SEARCH_BY_DEFAULT, historyKey, systemPrompt }));
            }
        } catch (err) {
            console.error('Gemini API Error (site feed):', err.message);
            text = '⚠️ Sorry, I ran into an issue connecting to my AI brain. Ask me again in a little while!';
        }
        if (!text) text = '🤔 I couldn\'t come up with an answer to that one. Try asking another way!';
        // A question asked in a post gets a comment that starts with @them (so they hear about it like a reply)
        if (!f.ask.comment_id) text = `@${f.ask.by.username} ${text}`;
        const res = await siteFetch(`/api/bot/feed/${f.ask.id}`, { body: { answer: clip(text, 1900) } });
        if (!res.ok && res.status !== 409) {
            const data = await res.json().catch(() => ({}));
            console.error(`Site feed: answering failed (${res.status}): ${data.error || ''}`);
        }
    } catch (err) {
        console.error('Site feed: answering failed:', err.message);
    } finally {
        setTimeout(() => feedBusy.delete(f.ask.id), 10 * 60 * 1000).unref?.();
    }
}

// ----------------------------------------------------
// ✨ CATCH ME UP: a summary of what someone missed in a site chat, only for them
// ----------------------------------------------------
const catchupBusy = new Set(); // requests being written right now (the site hands one out again after a minute)
function catchupPrompt(c) {
    const lines = c.messages.map((m) => {
        const t = new Date(m.at).toLocaleString('en-US', { timeZone: process.env.TZ || 'America/Chicago', weekday: 'short', hour: 'numeric', minute: '2-digit' });
        return `[${t}] ${m.author}${m.thread ? ` (in the thread "${m.thread}")` : ''}${m.forwarded_from ? ` (forwarded from ${m.forwarded_from})` : ''}: ${m.text}`;
    });
    return `${c.asker.name} missed these ${c.messages.length} messages in ${c.room_name}. Sum them up for ${c.asker.name}:\n\n${lines.join('\n')}`;
}
async function answerCatchup(c) {
    if (catchupBusy.has(c.id) || !c.messages?.length) return;
    catchupBusy.add(c.id);
    let text = '';
    try {
        // No history: each catch-up stands on its own.
        text = await askGemini({ prompt: catchupPrompt(c), systemPrompt: CATCHUP_PROMPT });
        text = clip(String(text || '').replace(/^#{1,6}\s+/gm, '').trim(), 2900);
    } catch (err) {
        console.error('Gemini API Error (site catch-up):', err.message);
    }
    try {
        const res = await siteFetch(`/api/bot/catchup/${c.id}`, { body: { answer: text } });
        if (!res.ok && res.status !== 409) console.error(`Site catch-up: answering failed (${res.status})`);
    } catch (err) {
        console.error('Site catch-up: answering failed:', err.message);
    } finally {
        setTimeout(() => catchupBusy.delete(c.id), 5 * 60 * 1000).unref?.();
    }
}

// ----------------------------------------------------
// 🔁 MIRROR: one Discord channel <-> one site chat
// ----------------------------------------------------
let mirrorHook = null;
async function mirrorChannel() {
    const id = settings().mirrorChannel;
    if (!/^\d{15,25}$/.test(id)) return null;
    const ch = client.channels.cache.get(id) || await client.channels.fetch(id).catch(() => null);
    return ch?.isTextBased?.() && !ch.isThread?.() && ch.guild ? ch : null;
}
async function getMirrorHook(ch) {
    if (mirrorHook?.channelId === ch.id) return mirrorHook;
    if (!ch.permissionsFor(ch.guild.members.me)?.has(PermissionFlagsBits.ManageWebhooks)) return null;
    try {
        const hooks = await ch.fetchWebhooks();
        mirrorHook = hooks.find(h => h.owner?.id === client.user.id && h.name === 'Kaleia site mirror')
            || await ch.createWebhook({ name: 'Kaleia site mirror', reason: 'Copies the family website chat into this channel' });
        return mirrorHook;
    } catch (err) {
        console.error('Site chat: could not set up the mirror webhook:', err.message);
        return null;
    }
}

async function mirrorToDiscord(item) {
    const ch = await mirrorChannel();
    if (!ch) return warnOnce('SITE_MIRROR_CHANNEL_ID is not a text channel I can see.');
    const extras = [];
    if (item.file) extras.push(`${item.file.kind === 'photo' ? '📷 a photo' : item.file.kind === 'video' ? '🎬 a video' : item.voice ? '🎤 a voice message' : `📎 ${item.file.name}`} (on the site: <${item.url}>)`);
    if (item.gif) extras.push(`🎞️ a GIF (<${item.url}>)`);
    if (item.poll) extras.push(`📊 a poll (<${item.url}>)`);
    const reply = item.reply_to?.author ? `↩️ *replying to ${item.reply_to.author}*\n` : '';
    const content = clip(`${reply}${item.body}${item.body && extras.length ? '\n' : ''}${extras.join('\n')}`, 2000);
    if (!content.trim()) return;
    const name = clip(`${item.author.name} (site)`.replace(/discord|clyde/gi, (w) => w.replace(/[oy]/i, '0')), 80);
    const hook = await getMirrorHook(ch);
    try {
        if (hook) await hook.send({ content, username: name, allowedMentions: { parse: [] } });
        else await ch.send({ content: clip(`**${item.author.name}** (site): ${content}`, 2000), allowedMentions: { parse: [] } });
    } catch (err) {
        if (hook && err.code === 10015) mirrorHook = null; // webhook was deleted: make a new one next time
        console.error('Site chat: copying to Discord failed:', err.message);
    }
}

// Discord -> site
client.on('messageCreate', async (message) => {
    const s = settings();
    if (!s.mirrorChannel || message.channelId !== s.mirrorChannel || !siteChatOn() || !me) return;
    if (message.author.bot || message.webhookId || message.system) return;
    const text = message.cleanContent.trim();
    if (text.startsWith('!')) return; // commands stay on Discord
    const files = [...message.attachments.values()].map(a => `📎 ${a.name}: ${a.url}`);
    const sticker = message.stickers.size ? `🏷️ sticker: ${message.stickers.first().name}` : '';
    let reply = '';
    if (message.reference?.messageId) {
        const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
        if (ref) reply = `↩️ replying to ${ref.webhookId ? ref.author.username.replace(/ \(site\)$/, '') : ref.member?.displayName || ref.author.username}: `;
    }
    const body = [reply + text, ...files, sticker].filter(Boolean).join('\n').trim();
    if (!body) return;
    await sitePost({ room: s.mirrorRoom, body, kind: 'mirror', viaName: message.member?.displayName || message.author.globalName || message.author.username });
});

// ----------------------------------------------------
// 🌐 THE PUBLIC FRONT PAGE
// ----------------------------------------------------
let about = { text: '', at: 0 };
async function aboutTheSite() {
    if (Date.now() - about.at < 60 * 60 * 1000 && about.text) return about.text;
    try {
        const res = await fetch(`${settings().url}/llms.txt`, { signal: AbortSignal.timeout(10000) });
        if (res.ok) about = { text: clip(await res.text(), 4000), at: Date.now() };
    } catch { /* keep the last copy */ }
    return about.text || 'TriLiCiT.Live is TriLiCiT\'s personal site. It hosts a private, invite-only family space, free command-line guides at /learn, and links to the Discord.';
}

async function answerPublic(p) {
    let answerText = '';
    try {
        const text = await askGemini({ prompt: p.question, historyKey: `site-public:${p.conversation}`, systemPrompt: PUBLIC_PROMPT + await aboutTheSite() });
        answerText = clip(toPlain(text), 1500);
    } catch (err) {
        console.error('Gemini API Error (site front page):', err.message);
    }
    await siteFetch(`/api/bot/public/${p.id}`, { body: { answer: answerText } }).catch((err) => console.error('Site chat: public answer failed:', err.message));
}

// ----------------------------------------------------
// 📬 THE LOOP
// ----------------------------------------------------
async function handleItem(item) {
    const s = settings();
    const isCommand = item.body.trim().startsWith('!');
    // Game moves (trivia guesses, guess-the-number tries) and ! commands stay on the site; everything else
    // said at the top of the mirrored chat is copied to Discord.
    const gameMove = siteTrivia.has(locOf(item)) || (siteGuess.get(item.author.id)?.loc === locOf(item) && /^\d{1,3}$/.test(item.body.trim()));
    if (s.mirrorChannel && item.room === s.mirrorRoom && !item.thread_root && !isCommand && !gameMove) await mirrorToDiscord(item);
    if (checkTriviaAnswer(item)) return;
    if (checkGuess(item)) return;
    // While a trivia question is up, other messages here are guesses, not questions for Kaleia
    if (siteTrivia.has(locOf(item)) && !item.mentions_kaleia && !isCommand) return;
    if (isCommand && await handleCommand(item)) return;
    if (isQuestionForKaleia(item)) startAnswer(item);
}

function tidy() {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    let changed = false;
    for (const [root, info] of Object.entries(state.answerThreads)) if ((info.at || 0) < weekAgo) { delete state.answerThreads[root]; changed = true; }
    if (changed) save();
}

const siteChatOn = () => {
    const s = settings();
    return s.on && s.token.length >= 24;
};

async function loop() {
    let backoff = 5000;
    let waitSeconds = WAIT_SECONDS; // shortened if the host cuts long requests off
    for (;;) {
        const startedAt = Date.now();
        try {
            const after = state.after == null ? '' : `&after=${state.after}`;
            const res = await siteFetch(`/api/bot/inbox?wait=${waitSeconds}${after}&catchup=1&arcade=1`, { timeout: (waitSeconds + 15) * 1000 }); // catchup=1: she writes "✨ Catch me up" summaries; arcade=1: she runs the Arcade page
            if (res.status === 401) { warnOnce('the site refused the token. FAMILY_SITE_TOKEN must match BOT_FEED_TOKEN on the site.'); await sleep(60000); continue; }
            if (res.status === 404) { warnOnce('the site doesn\'t have Kaleia\'s chat yet (update the site, and set BOT_FEED_TOKEN there).'); await sleep(5 * 60000); continue; }
            if (!res.ok) throw new Error(`the site answered ${res.status}`);
            const data = await res.json();
            if (!me) console.log(`🏡 Kaleia is in the site's chat as @${data.me.username}`);
            me = data.me;
            warned = '';
            if (data.off) { state.after = data.after; save(); await sleep(30000); continue; }
            siteHasArcade = Array.isArray(data.arcade);
            for (const job of data.arcade || []) arcade.play(job).catch((err) => console.error('Site arcade failed:', err)); // (first: someone is watching the reels)
            for (const item of data.chat || []) {
                try { await handleItem(item); } catch (err) { console.error('Site chat: message failed:', err); }
            }
            if (state.after !== data.after) { state.after = data.after; save(); }
            for (const p of data.public || []) answerPublic(p).catch(() => {});
            for (const f of data.feed || []) answerFeed(f).catch(() => {});
            for (const c of data.catchup || []) answerCatchup(c).catch(() => {});
            backoff = 5000;
        } catch (err) {
            // Failing only after waiting a while usually means the host closes long requests: wait less next time
            if (Date.now() - startedAt > waitSeconds * 600 && waitSeconds > 5) {
                waitSeconds = Math.max(5, Math.floor(waitSeconds / 2));
                console.log(`Site chat: the site cut a waiting request short, so I'll wait ${waitSeconds}s per request now.`);
                await sleep(1000);
                continue;
            }
            warnOnce(`can't reach the site (${err.name === 'TimeoutError' ? 'it took too long' : err.message}). Trying again.`);
            await sleep(backoff);
            backoff = Math.min(backoff * 2, 60000);
        }
    }
}

let started = false;
function startSiteChatLoop() {
    if (started || !siteChatOn()) return;
    started = true;
    console.log(`🏡 Site chat bridge starting for ${settings().url}${settings().mirrorChannel ? ` (mirroring Discord channel ${settings().mirrorChannel} with site chat ${settings().mirrorRoom || 'Family'})` : ''}`);
    setInterval(tidy, 6 * 60 * 60 * 1000).unref();
    loop();
}

module.exports = { linkCodeText, siteChatOn, startSiteChatLoop, _test: { toPlain, handleItem, isQuestionForKaleia, feedPrompt, catchupPrompt, state, arcade, calendar, walletOf, setMe: (m) => { me = m; } } };
