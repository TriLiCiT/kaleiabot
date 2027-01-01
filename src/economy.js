// Daily rewards, streaks, /work, /weekly, /gift, and the rank card
const { initUser, saveData, userData } = require('./storage');

// ====================================================
// 🔥 DAILY REWARD & STREAKS
// ====================================================
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;   // how often you can claim
const STREAK_GRACE_MS = 48 * 60 * 60 * 1000;     // claim within this long of your last claim to keep your streak
const DAILY_BASE_REWARD = 100;
const STREAK_BONUS_PER_DAY = 10;                 // extra coins for each streak day after the first...
const STREAK_BONUS_MAX_DAYS = 10;                // ...for up to this many days (bonus tops out at +100)
const STREAK_MILESTONE_EVERY = 7;                // every 7th day of a streak...
const STREAK_MILESTONE_BONUS = 250;              // ...pays this extra

// Bonus coins for reaching a given streak day
function streakRewardFor(streakDay) {
    const streakBonus = Math.min(streakDay - 1, STREAK_BONUS_MAX_DAYS) * STREAK_BONUS_PER_DAY;
    const milestoneBonus = streakDay % STREAK_MILESTONE_EVERY === 0 ? STREAK_MILESTONE_BONUS : 0;
    return { streakBonus, milestoneBonus, total: DAILY_BASE_REWARD + streakBonus + milestoneBonus };
}

// The streak a user could still keep: 0 if they went more than 48 hours without claiming
function activeStreak(user, now = Date.now()) {
    const last = user.lastDaily || 0;
    return last && now - last <= STREAK_GRACE_MS ? (user.streak || 0) : 0;
}

// Text for the rank embeds, e.g. "🔥 3 days (best 7)"
function streakText(user, now = Date.now()) {
    const current = activeStreak(user, now);
    const best = Math.max(user.bestStreak || 0, current);
    if (current === 0) return best > 0 ? `No active streak (best ${best})` : 'No streak yet. Try /daily!';
    return `🔥 ${current} day${current === 1 ? '' : 's'} (best ${best})`;
}

// Tries to claim the daily reward. `now` can be passed in for testing.
const claimDaily = (userId, now = Date.now()) => claimDailyOn(userData[userId], saveData, now);

// The same for any record with a balance: the family website keeps wallets of its own for people who aren't on Discord.
function claimDailyOn(user, save, now = Date.now()) {
    const last = user.lastDaily || 0;
    const streak = user.streak || 0;

    if (last && now - last < DAILY_COOLDOWN_MS) {
        return { claimed: false, nextClaimAt: last + DAILY_COOLDOWN_MS, streakDeadline: last + STREAK_GRACE_MS, streak: activeStreak(user, now) };
    }

    const keptStreak = last !== 0 && now - last <= STREAK_GRACE_MS;
    const newStreak = keptStreak ? streak + 1 : 1;
    const { streakBonus, milestoneBonus, total } = streakRewardFor(newStreak);

    user.balance += total;
    user.lastDaily = now;
    user.streak = newStreak;
    user.bestStreak = Math.max(user.bestStreak || 0, newStreak);
    save();

    return {
        claimed: true,
        reward: total,
        base: DAILY_BASE_REWARD,
        streakBonus,
        milestoneBonus,
        streak: newStreak,
        bestStreak: user.bestStreak,
        broken: !keptStreak && streak > 1,
        previousStreak: streak,
        balance: user.balance,
        tomorrow: streakRewardFor(newStreak + 1).total
    };
}

// The rank card used by !rank, /rank, and !rank in DMs
function buildRankEmbed(user, stats, title = `📊 Rank & Level Info for ${user.username}`) {
    return {
        color: 0x9b59b6,
        title,
        fields: [
            { name: 'Level', value: `\`${stats.level}\``, inline: true },
            { name: 'XP Progression', value: `\`${stats.xp} / ${stats.level * 100} XP\``, inline: true },
            { name: 'Coin Balance', value: `\`${stats.balance} coins\``, inline: true },
            { name: 'Daily Streak', value: streakText(stats), inline: true }
        ],
        thumbnail: { url: user.displayAvatarURL({ size: 256 }) }
    };
}

// Message shown when someone tries to claim too early
function dailyCooldownMessage(result) {
    const next = Math.floor(result.nextClaimAt / 1000);
    const deadline = Math.floor(result.streakDeadline / 1000);
    let text = `⏰ You've already claimed your daily reward! You can claim again <t:${next}:R>.`;
    if (result.streak > 0) text += `\n🔥 Your **${result.streak}-day streak** stays alive if you claim before <t:${deadline}:f>.`;
    return text;
}

// Embed shown after a successful claim
function dailyClaimEmbed(result) {
    let breakdown = `**+${result.reward} coins**\n${result.base} base`;
    if (result.streakBonus) breakdown += ` + ${result.streakBonus} streak bonus`;
    if (result.milestoneBonus) breakdown += ` + ${result.milestoneBonus} for hitting ${result.streak} days 🎉`;

    let description = `🔥 **Day ${result.streak} streak!**`;
    if (result.broken) description += `\nYour ${result.previousStreak}-day streak ended since a day was missed, so you're starting fresh.`;

    return {
        color: 0xf1c40f,
        title: '🪙 Daily Reward Claimed!',
        description,
        fields: [
            { name: 'Reward', value: breakdown },
            { name: 'Balance', value: `${result.balance} coins`, inline: true },
            { name: 'Best Streak', value: `${result.bestStreak} day${result.bestStreak === 1 ? '' : 's'}`, inline: true }
        ],
        footer: { text: `Come back within 48 hours to keep your streak. Tomorrow's reward: ${result.tomorrow} coins` }
    };
}

// ====================================================
// 💼 WORK, 📅 WEEKLY & 🎁 GIFTS
// ====================================================
const WORK_COOLDOWN_MS = 60 * 60 * 1000;          // /work once an hour
const WORK_MIN_REWARD = 50;
const WORK_MAX_REWARD = 150;
const WEEKLY_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const WEEKLY_REWARD = 750;
const GIFT_NOTE_MAX = 200;

// Random jobs for /work. Add your own! {coins} is replaced with the pay.
const WORK_JOBS = [
    'You walked a very enthusiastic dog around the block and earned **{coins} coins**. 🐕',
    'You fixed a bug in production at 3 AM. Nobody noticed, but you got **{coins} coins**. 🐛',
    'You delivered pizzas in the rain and got **{coins} coins** in tips. 🍕',
    'You streamed for 4 hours to 2 viewers. One of them tipped **{coins} coins**. 🎥',
    'You sold lemonade with suspiciously high profit margins: **{coins} coins**. 🍋',
    'You helped someone set up their Discord server and got **{coins} coins**. 🛠️',
    'You farmed gold in an MMO and sold it for **{coins} coins**. ⚔️',
    'You mowed three lawns and earned **{coins} coins**. 🌱',
    'You won a pub quiz on a question about penguins. Prize: **{coins} coins**. 🐧',
    'You reorganized the server\'s emoji list. The staff paid you **{coins} coins**. 😎'
];

// Shared cooldown claim for /work and /weekly. Returns { claimed: false, nextAt } or { claimed: true, reward, balance }.
function claimTimedReward(userId, field, cooldownMs, reward, now = Date.now()) {
    const user = userData[userId];
    const last = user[field] || 0;
    if (last && now - last < cooldownMs) return { claimed: false, nextAt: last + cooldownMs };
    user[field] = now;
    user.balance += reward;
    saveData();
    return { claimed: true, reward, balance: user.balance };
}

function doWork(userId, now = Date.now()) {
    const reward = WORK_MIN_REWARD + Math.floor(Math.random() * (WORK_MAX_REWARD - WORK_MIN_REWARD + 1));
    const result = claimTimedReward(userId, 'lastWork', WORK_COOLDOWN_MS, reward, now);
    if (!result.claimed) return `💼 You're still tired from your last shift. You can work again <t:${Math.floor(result.nextAt / 1000)}:R>.`;
    const job = WORK_JOBS[Math.floor(Math.random() * WORK_JOBS.length)].replace('{coins}', reward);
    return `💼 ${job}\nBalance: **${result.balance} coins**.`;
}

function claimWeekly(userId, now = Date.now()) {
    const result = claimTimedReward(userId, 'lastWeekly', WEEKLY_COOLDOWN_MS, WEEKLY_REWARD, now);
    if (!result.claimed) return `📅 You already claimed this week's reward. Come back <t:${Math.floor(result.nextAt / 1000)}:R>.`;
    return `📅 **Weekly reward claimed!** +**${WEEKLY_REWARD} coins**. Balance: **${result.balance} coins**.`;
}

// Sends coins with an optional note, and DMs the recipient about it. Returns { text } or { error }.
async function giftCoins(fromUser, toUser, amount, note) {
    if (!toUser || toUser.bot || toUser.id === fromUser.id) return { error: '❌ Pick another (non-bot) member to gift coins to.' };
    if (!Number.isInteger(amount) || amount <= 0) return { error: '❌ Gifts need a positive whole number of coins.' };
    initUser(fromUser.id);
    if (userData[fromUser.id].balance < amount) return { error: '❌ You do not have enough coins for that gift.' };

    initUser(toUser.id);
    userData[fromUser.id].balance -= amount;
    userData[toUser.id].balance += amount;
    saveData();

    note = (note || '').trim().slice(0, GIFT_NOTE_MAX);
    const noteLine = note ? `\n> ${note.replace(/\n/g, ' ')}` : '';
    await toUser.send(`🎁 **${fromUser.username}** sent you a gift of **${amount} coins**!${noteLine}\nYour balance is now **${userData[toUser.id].balance} coins**.`).catch(() => {});
    return { text: `🎁 **${fromUser.username}** gifted **${amount} coins** to **${toUser.username}**!${noteLine}` };
}

module.exports = { DAILY_COOLDOWN_MS, activeStreak, buildRankEmbed, claimDaily, claimDailyOn, claimWeekly, dailyClaimEmbed, dailyCooldownMessage, doWork, giftCoins, streakRewardFor };
