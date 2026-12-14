// Slot machine
const { saveData, userData } = require('../storage');

// --- SLOTS ---
// Two of a kind returns your bet, three of a kind pays 10x your bet in profit.
// With 5 symbols that's roughly an 8% house edge, so slots can't be farmed for free coins.
const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '💎', '7️⃣'];
const SLOTS_JACKPOT_MULTIPLIER = 10;

// Spins the reels. Returns { reels, net, resultMsg } (net is the coins won or lost). Used here and on the family website.
function rollSlots(bet) {
    const reels = [0, 1, 2].map(() => SLOT_SYMBOLS[Math.floor(Math.random() * SLOT_SYMBOLS.length)]);
    const [r1, r2, r3] = reels;

    let net = 0;
    let resultMsg = '';
    if (r1 === r2 && r2 === r3) {
        net = bet * SLOTS_JACKPOT_MULTIPLIER;
        resultMsg = `🎉 **JACKPOT!** Three of a kind won you **${net} coins**!`;
    } else if (r1 === r2 || r2 === r3 || r1 === r3) {
        net = 0;
        resultMsg = '😮‍💨 **Two of a kind.** Close one! Your bet is returned.';
    } else {
        net = -bet;
        resultMsg = `💔 You lost **${bet} coins**. Better luck next time!`;
    }
    return { reels, net, resultMsg };
}

// Spins the reels, updates the balance, and returns the embed to show
function spinSlots(userId, bet) {
    const { reels, net, resultMsg } = rollSlots(bet);

    userData[userId].balance += net;
    saveData();

    return {
        color: net > 0 ? 0x2ecc71 : net === 0 ? 0xf1c40f : 0xe74c3c,
        title: '🎰 Slot Machine',
        description: `[ ${reels.join(' | ')} ]\n\n${resultMsg}`,
        footer: { text: `New Balance: ${userData[userId].balance} coins` }
    };
}

module.exports = { SLOT_SYMBOLS, rollSlots, spinSlots };
