// Blackjack with Hit / Stand / Double Down buttons
const { ButtonStyle, ComponentType } = require('discord.js');
const { saveData, userData } = require('../storage');
const { EPHEMERAL } = require('../utils');

// ====================================================
// 🃏 BLACKJACK (Hit / Stand / Double Down buttons)
// ====================================================
// A single 52-card deck is shuffled for every hand. The dealer stands on all 17s.
// Blackjack pays 3:2, wins pay 1:1, ties push. Your bet is held when the hand starts and paid out when it ends.
const BJ_IDLE_MS = 60 * 1000; // if you stop clicking for a minute, Kaleia stands for you
const BJ_RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const BJ_SUITS = ['♠️', '♥️', '♦️', '♣️'];
const activeBlackjackGames = new Set(); // userIds with a hand in progress

function newBlackjackDeck() {
    const deck = [];
    for (const suit of BJ_SUITS) {
        for (const rank of BJ_RANKS) deck.push({ rank, suit });
    }
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

// Best total for a hand: aces count as 11 until that would bust, then 1
function blackjackValue(hand) {
    let total = 0;
    let aces = 0;
    for (const card of hand) {
        if (card.rank === 'A') {
            total += 11;
            aces++;
        } else if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J') {
            total += 10;
        } else {
            total += parseInt(card.rank, 10);
        }
    }
    while (total > 21 && aces > 0) {
        total -= 10;
        aces--;
    }
    return total;
}

const showHand = (hand) => hand.map(c => `\`${c.rank}${c.suit}\``).join(' ');

function blackjackEmbed(game, { reveal = false, result = null } = {}) {
    const playerTotal = blackjackValue(game.player);
    const dealerTotal = blackjackValue(reveal ? game.dealer : [game.dealer[0]]);

    return {
        color: result ? result.color : 0x3498db,
        title: '🃏 Blackjack',
        description: result ? result.text : `Your move, **${game.username}**! Hit, Stand, or Double Down.`,
        fields: [
            { name: `Your hand (${playerTotal})`, value: showHand(game.player), inline: true },
            {
                name: reveal ? `Dealer's hand (${dealerTotal})` : `Dealer's hand (showing ${dealerTotal})`,
                value: reveal ? showHand(game.dealer) : `${showHand([game.dealer[0]])} 🎴`,
                inline: true
            }
        ],
        footer: {
            text: result
                ? `${result.net >= 0 ? '+' : ''}${result.net} coins · Balance: ${userData[game.userId].balance} coins`
                : `Bet: ${game.bet} coins${game.doubled ? ' (doubled)' : ''}`
        }
    };
}

function blackjackButtons(canDouble) {
    const buttons = [
        { type: ComponentType.Button, style: ButtonStyle.Success, label: 'Hit', custom_id: 'bj_hit' },
        { type: ComponentType.Button, style: ButtonStyle.Primary, label: 'Stand', custom_id: 'bj_stand' }
    ];
    if (canDouble) {
        buttons.push({ type: ComponentType.Button, style: ButtonStyle.Secondary, label: 'Double Down', custom_id: 'bj_double' });
    }
    return [{ type: ComponentType.ActionRow, components: buttons }];
}

// Pays out a finished hand and returns what to show. game.bet is the total committed (doubled if they doubled).
function settleBlackjack(game, outcome) {
    let payout = 0;
    let text = '';
    let color = 0xe74c3c;

    switch (outcome) {
        case 'blackjack':
            payout = game.bet + Math.floor(game.bet * 1.5);
            text = '🎉 **BLACKJACK!** Pays 3:2!';
            color = 0x2ecc71;
            break;
        case 'win':
            payout = game.bet * 2;
            text = '🎉 **You win!**';
            color = 0x2ecc71;
            break;
        case 'dealer_bust':
            payout = game.bet * 2;
            text = '💥 **Dealer busts. You win!**';
            color = 0x2ecc71;
            break;
        case 'push':
            payout = game.bet;
            text = '🤝 **Push.** Your bet is returned.';
            color = 0xf1c40f;
            break;
        case 'bust':
            text = '💥 **You bust!**';
            break;
        default:
            text = '💔 **Dealer wins.**';
    }

    userData[game.userId].balance += payout;
    saveData();
    game.finished = true;
    activeBlackjackGames.delete(game.userId);
    return { text, color, net: payout - game.bet };
}

// Dealer draws to 17 and the hand is settled
function playDealerAndSettle(game) {
    while (blackjackValue(game.dealer) < 17) game.dealer.push(game.deck.pop());
    const player = blackjackValue(game.player);
    const dealer = blackjackValue(game.dealer);

    let outcome = 'lose';
    if (dealer > 21) outcome = 'dealer_bust';
    else if (player > dealer) outcome = 'win';
    else if (player === dealer) outcome = 'push';
    return settleBlackjack(game, outcome);
}

// Returns a message explaining why a hand can't start, or null if it's fine
function blackjackStartProblem(userId, bet) {
    if (activeBlackjackGames.has(userId)) {
        return '🃏 You already have a blackjack hand in progress! Finish it first (or give it a minute and I\'ll stand for you).';
    }
    if (userData[userId].balance < bet) return '❌ You do not have enough coins to place that bet.';
    return null;
}

// Runs one hand. `send(payload)` must post a message and return it (used by both the ! and / versions).
// deckOverride lets tests deal a fixed hand.
async function startBlackjack(user, bet, send, deckOverride = null) {
    const game = {
        userId: user.id,
        username: user.username,
        bet,
        doubled: false,
        finished: false,
        deck: deckOverride || newBlackjackDeck(),
        player: [],
        dealer: []
    };

    // The bet is held until the hand ends
    userData[user.id].balance -= bet;
    saveData();
    activeBlackjackGames.add(user.id);

    try {
        game.player.push(game.deck.pop(), game.deck.pop());
        game.dealer.push(game.deck.pop(), game.deck.pop());

        // Naturals are settled immediately
        const playerNatural = blackjackValue(game.player) === 21;
        const dealerNatural = blackjackValue(game.dealer) === 21;
        if (playerNatural || dealerNatural) {
            const outcome = playerNatural && dealerNatural ? 'push' : (playerNatural ? 'blackjack' : 'lose');
            const result = settleBlackjack(game, outcome);
            await send({ embeds: [blackjackEmbed(game, { reveal: true, result })] });
            return;
        }

        const canDouble = userData[user.id].balance >= game.bet;
        const msg = await send({ embeds: [blackjackEmbed(game)], components: blackjackButtons(canDouble) });

        const collector = msg.createMessageComponentCollector({
            componentType: ComponentType.Button,
            idle: BJ_IDLE_MS,
            filter: (i) => {
                if (i.user.id !== game.userId) {
                    i.reply({ content: "🃏 This isn't your hand! Start your own with `/blackjack`.", flags: EPHEMERAL }).catch(() => {});
                    return false;
                }
                return true;
            }
        });

        collector.on('collect', async (i) => {
            try {
                if (game.finished) return;
                let result = null;

                if (i.customId === 'bj_hit') {
                    game.player.push(game.deck.pop());
                    const total = blackjackValue(game.player);
                    if (total > 21) result = settleBlackjack(game, 'bust');
                    else if (total === 21) result = playDealerAndSettle(game); // 21 can't improve, so stand automatically
                } else if (i.customId === 'bj_stand') {
                    result = playDealerAndSettle(game);
                } else if (i.customId === 'bj_double') {
                    if (game.player.length !== 2 || userData[game.userId].balance < game.bet) {
                        return i.reply({ content: "🃏 You can't double down right now.", flags: EPHEMERAL });
                    }
                    userData[game.userId].balance -= game.bet; // second bet, held with the first
                    game.bet *= 2;
                    game.doubled = true;
                    game.player.push(game.deck.pop()); // exactly one more card
                    result = blackjackValue(game.player) > 21 ? settleBlackjack(game, 'bust') : playDealerAndSettle(game);
                }

                if (result) {
                    collector.stop('finished');
                    await i.update({ embeds: [blackjackEmbed(game, { reveal: true, result })], components: [] });
                } else {
                    await i.update({ embeds: [blackjackEmbed(game)], components: blackjackButtons(false) });
                }
            } catch (err) {
                console.error('Blackjack button error:', err);
            }
        });

        collector.on('end', async () => {
            if (game.finished) return;
            // They stopped clicking (or the message was deleted): stand for them so the bet is always settled
            const result = playDealerAndSettle(game);
            result.text = `⏰ Time's up, so I stood for you.\n${result.text}`;
            await msg.edit({ embeds: [blackjackEmbed(game, { reveal: true, result })], components: [] }).catch(() => {});
        });
    } catch (err) {
        // Something went wrong before the hand got going: give the bet back so nobody loses coins to a bug
        console.error('Blackjack error:', err);
        if (!game.finished) {
            game.finished = true;
            userData[user.id].balance += game.bet;
            saveData();
            activeBlackjackGames.delete(user.id);
        }
    }
}

module.exports = { blackjackStartProblem, startBlackjack };
