// 🎰 The arcade on the family website (trilicit.live/arcade): slots, multiple-choice trivia and daily coins.
//
// The site only shows the page. Every move (a spin, an answer, "my daily coins") arrives in Kaleia's site inbox
// (siteBridge.js) as a job. She plays it here, changes the coins, and sends back what came of it, with the player's coins
// and everyone's balances for the site's board. They're the same coins as in her chat games, and the same as on Discord
// for people who linked their accounts.
//
//   job:     { id, game: 'state' | 'slots' | 'daily' | 'trivia' | 'answer', user: { id, name, username }, ...bet, level, topic, round, choice }
//   answer:  POST /api/bot/arcade/<id>  { result | error, me: { balance, linked, daily }, coins: { siteUserId: balance } }
//
// The site hands out each job once. The right answer to a trivia question stays here until someone answers it.
const crypto = require('crypto');
const { DAILY_COOLDOWN_MS, activeStreak, claimDailyOn, streakRewardFor } = require('./economy');
const { rollSlots } = require('./games/slots');
const { makeTriviaChoice } = require('./games/trivia');

// ----------------------------------------------------
// ⚙️ SETTINGS
// ----------------------------------------------------
const MAX_BET = 100;                                         // the biggest chip on the page
const TRIVIA_REWARDS = { easy: 10, medium: 15, hard: 25 };   // less than in chat: here it's one of four, and anyone can play alone
const TRIVIA_STREAK_BONUS = 5;                               // extra for each right answer in a row after the first...
const TRIVIA_STREAK_MAX = 5;                                 // ...up to this many times
const TRIVIA_SECONDS = 30;
const TRIVIA_GRACE_MS = 5 * 1000;                            // for the trip between the page and here
const TRIVIA_PER_DAY = 50;                                   // questions per person
const TRIVIA_AI_PER_DAY = 400;                               // questions Gemini writes for everyone together; after that, the classic ones

const dayKey = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/Chicago' });

// walletOf(siteUserId) -> { linked, balance, add(n), record, save }; allCoins() -> { siteUserId: balance }; post(id, body) -> true when it arrived
function createSiteArcade({ walletOf, allCoins, post }) {
    const rounds = new Map();   // siteUserId -> the question they're on: { round, q, level, topic, reward, endsAt }
    const streaks = new Map();  // siteUserId -> right answers in a row
    const ready = new Map();    // siteUserId -> { key, promise }: their next question, written while they read the last answer
    const played = new Set();   // jobs already played (never twice, whatever happens on the way)
    let today = { day: '', asked: new Map(), ai: 0 };
    const count = () => { if (today.day !== dayKey()) today = { day: dayKey(), asked: new Map(), ai: 0 }; return today; };
    const left = (uid) => Math.max(0, TRIVIA_PER_DAY - (count().asked.get(uid) || 0));
    const streakBonus = (streak) => Math.min(Math.max(streak - 1, 0), TRIVIA_STREAK_MAX) * TRIVIA_STREAK_BONUS;

    // The player's own coins, for the top of the page
    function meOf(uid, now = Date.now()) {
        const w = walletOf(uid);
        const last = w.record.lastDaily || 0;
        const streak = activeStreak(w.record, now);
        return { balance: w.balance, linked: w.linked, daily: { ready: !last || now - last >= DAILY_COOLDOWN_MS, nextAt: last ? last + DAILY_COOLDOWN_MS : 0, streak, reward: streakRewardFor(streak + 1).total } };
    }

    // ---- trivia ----
    function writeQuestion(uid, level, topic) {
        const c = count();
        const useAi = c.ai < TRIVIA_AI_PER_DAY;
        if (useAi) c.ai += 1;
        return makeTriviaChoice({ topic: topic || null, difficulty: level, memoryKey: `arcade:${uid}`, useAi });
    }
    const roundOut = (uid, r, now = Date.now()) => ({
        round: r.round, question: r.q.question, choices: r.q.choices, seconds: TRIVIA_SECONDS, left: Math.max(1, Math.ceil((r.endsAt - now) / 1000)),
        level: r.level, topic: r.topic, reward: r.reward, streak: streaks.get(uid) || 0
    });
    // The question someone is still on (they reloaded the page). One that ran out counts as a miss.
    function openRound(uid, now = Date.now()) {
        const r = rounds.get(uid);
        if (r && now < r.endsAt) return r;
        if (r && now > r.endsAt + TRIVIA_GRACE_MS) { rounds.delete(uid); streaks.set(uid, 0); }
        return null;
    }

    const PLAY = {
        state(job) {
            const r = openRound(job.user.id);
            return { result: { round: r ? roundOut(job.user.id, r) : null, trivia: { rewards: TRIVIA_REWARDS, bonus: TRIVIA_STREAK_BONUS, left: left(job.user.id) } } };
        },
        slots(job) {
            const bet = Number(job.bet);
            if (!Number.isInteger(bet) || bet < 1 || bet > MAX_BET) return { error: 'That bet doesn\'t work. Pick one of the chips.' };
            const w = walletOf(job.user.id);
            if (w.balance < bet) return { error: `You only have ${w.balance} coins.` };
            const { reels, net } = rollSlots(bet);
            w.add(net);
            return { result: { reels, bet, net, jackpot: new Set(reels).size === 1 } };
        },
        daily(job) {
            const w = walletOf(job.user.id);
            const r = claimDailyOn(w.record, w.save);
            if (!r.claimed) return { error: 'You already got your coins for today.' };
            return { result: { claimed: true, reward: r.reward, streak: r.streak, bonus: r.streakBonus + r.milestoneBonus } };
        },
        async trivia(job) {
            const uid = job.user.id;
            const open = openRound(uid);
            if (open) return { result: roundOut(uid, open) };
            if (!left(uid)) return { error: `That's ${TRIVIA_PER_DAY} questions today! New ones tomorrow.` };
            const level = TRIVIA_REWARDS[job.level] ? job.level : 'medium';
            const topic = String(job.topic || '').trim().slice(0, 60);
            const key = `${level}|${topic.toLowerCase()}`;
            const waiting = ready.get(uid);
            ready.delete(uid);
            const q = await (waiting?.key === key ? waiting.promise : writeQuestion(uid, level, topic));
            const c = count();
            c.asked.set(uid, (c.asked.get(uid) || 0) + 1);
            const r = { round: crypto.randomUUID(), q, level: q.difficulty, topic: q.topicLabel, asked: { level, topic, key }, reward: TRIVIA_REWARDS[q.difficulty], endsAt: Date.now() + TRIVIA_SECONDS * 1000 };
            rounds.set(uid, r);
            return { result: roundOut(uid, r) };
        },
        answer(job) {
            const uid = job.user.id;
            const r = rounds.get(uid);
            if (!r || r.round !== job.round) return { error: 'That question is gone. Ask me for a new one!', gone: true };
            rounds.delete(uid);
            const late = job.choice < 0 || Date.now() > r.endsAt + TRIVIA_GRACE_MS;
            const right = !late && Number(job.choice) === r.q.correct;
            const streak = right ? (streaks.get(uid) || 0) + 1 : 0;
            streaks.set(uid, streak);
            const bonus = right ? streakBonus(streak) : 0;
            const won = right ? r.reward + bonus : 0;
            if (won) walletOf(uid).add(won);
            // The next one is written while they read this answer, so "Next question" doesn't keep them waiting
            if (left(uid)) { const promise = writeQuestion(uid, r.asked.level, r.asked.topic); promise.catch(() => ready.delete(uid)); ready.set(uid, { key: r.asked.key, promise }); }
            return { result: { right, late, answer: r.q.correct, fact: r.q.fact, won, bonus, streak, left: left(uid) } };
        }
    };

    async function play(job) {
        if (!job?.id || !job.user?.id || played.has(job.id)) return;
        played.add(job.id);
        if (played.size > 500) played.delete(played.values().next().value);
        let out;
        try {
            out = Object.hasOwn(PLAY, job.game) ? await PLAY[job.game](job) : { error: 'I don\'t know that game yet.' };
        } catch (err) {
            console.error(`Site arcade (${job.game}):`, err);
            out = { error: 'Something went wrong on my side. Try again!' };
        }
        const body = { ...out, me: meOf(job.user.id), coins: allCoins() };
        for (let i = 0; i < 3; i++) {
            if (await post(job.id, body)) return;
            await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        }
    }

    return { play, _test: { meOf, rounds, streaks, ready, left } };
}

module.exports = { createSiteArcade };
