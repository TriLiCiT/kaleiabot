// Small shared helpers: message splitting, cooldowns, durations, timeouts
const { MessageFlags } = require('discord.js');

// Splits long text into Discord-safe chunks (breaks on newlines/spaces when possible)
function splitMessage(text, maxLength = 1900) {
    const chunks = [];
    let remaining = text;
    while (remaining.length > maxLength) {
        let cut = remaining.lastIndexOf('\n', maxLength);
        if (cut < maxLength / 2) cut = remaining.lastIndexOf(' ', maxLength);
        if (cut < maxLength / 2) cut = maxLength;
        chunks.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut).trimStart();
    }
    if (remaining.length) chunks.push(remaining);
    return chunks;
}

// Turns "90m", "2h", "1d", "1h30m", "1w" into milliseconds (null if it isn't a valid duration)
function parseDuration(input) {
    const cleaned = String(input).toLowerCase().replace(/\s+/g, '');
    const match = cleaned.match(/^(?:(\d+)w)?(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    if (!match || match.slice(1).every(v => v === undefined)) return null;
    const [w, d, h, m, s] = match.slice(1).map(v => parseInt(v || '0', 10));
    const minutes = ((w * 7 + d) * 24 + h) * 60 + m;
    return minutes * 60 * 1000 + s * 1000;
}

// Runs a Discord call but stops waiting after `ms` (renames are rate limited to 2 per 10 minutes, and Discord queues the rest)
async function withTimeout(promise, ms) {
    let timer;
    const tracked = promise.then(() => 'done', (err) => ({ err }));
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), ms); });
    try {
        return await Promise.race([tracked, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

// Generic per-user cooldown. Returns 0 if they can go now (and starts the cooldown), otherwise seconds left.
function checkCooldown(map, userId, ms) {
    const now = Date.now();
    const last = map.get(userId) || 0;
    if (now - last < ms) return Math.ceil((ms - (now - last)) / 1000);
    map.set(userId, now);
    return 0;
}

// 5400000 -> "1h 30m"
function formatDuration(ms) {
    const units = [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000]];
    const parts = [];
    let left = ms;
    for (const [label, size] of units) {
        const n = Math.floor(left / size);
        if (n) parts.push(`${n}${label}`);
        left -= n * size;
    }
    return parts.join(' ') || '0s';
}

const EPHEMERAL = MessageFlags.Ephemeral;

module.exports = { EPHEMERAL, checkCooldown, formatDuration, parseDuration, splitMessage, withTimeout };
