// Number guessing game state
// Active game states for temporary mini-games
const activeGuessGames = new Map(); // userId -> { target, attempts, startedAt }
const GUESS_GAME_TTL_MS = 10 * 60 * 1000; // an abandoned guessing game ends after 10 minutes

// Returns the user's guessing game, or null if they don't have one (or it expired)
function getGuessGame(userId) {
    const game = activeGuessGames.get(userId);
    if (!game) return null;
    if (Date.now() - game.startedAt > GUESS_GAME_TTL_MS) {
        activeGuessGames.delete(userId);
        return null;
    }
    return game;
}

module.exports = { activeGuessGames, getGuessGame };
