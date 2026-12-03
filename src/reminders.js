// Reminders: saving, listing, and delivering them on time
const fs = require('fs');
const path = require('path');
const { client } = require('./client');
const { DATA_DIR, writeJsonFile } = require('./storage');

// ====================================================
// ⏰ REMINDERS & 📝 SUMMARIES
// ====================================================
// Reminders are saved to reminders.json (on the Railway volume), so they survive redeploys.
const REMINDERS_FILE = path.join(DATA_DIR, 'reminders.json');
const MAX_REMINDERS_PER_USER = 10;
const MIN_REMINDER_MS = 30 * 1000;                  // 30 seconds
const MAX_REMINDER_MS = 90 * 24 * 60 * 60 * 1000;   // 90 days
const REMINDER_CHECK_MS = 15 * 1000;                // how often we look for due reminders
const reminders = []; // { id, userId, channelId, message, createdAt, dueAt, dm } (always updated in place)

function loadReminders() {
    try {
        if (fs.existsSync(REMINDERS_FILE)) {
            reminders.splice(0, reminders.length, ...JSON.parse(fs.readFileSync(REMINDERS_FILE, 'utf8')));
        }
    } catch (err) {
        console.error('Error loading reminders.json:', err);
        reminders.length = 0;
    }
}

function saveReminders() {
    writeJsonFile(REMINDERS_FILE, reminders); // temp file + swap, so a crash mid-save can't corrupt it
}

loadReminders();

// Removes every reminder matching `predicate` and saves (edits the array in place so every file sees the change)
function removeReminders(predicate) {
    const keep = reminders.filter(r => !predicate(r));
    reminders.splice(0, reminders.length, ...keep);
    saveReminders();
}

// Returns an error message if the reminder isn't allowed, or null if it's fine
function reminderProblem(userId, durationMs, message) {
    if (durationMs === null) return '⏱️ I couldn\'t read that time. Try something like `30m`, `2h`, `1d`, or `1h30m`.';
    if (durationMs < MIN_REMINDER_MS) return '⏱️ Reminders have to be at least 30 seconds out.';
    if (durationMs > MAX_REMINDER_MS) return '⏱️ I can only set reminders up to 90 days ahead.';
    if (!message || message.length > 500) return '📝 Your reminder needs a message (500 characters max).';
    if (reminders.filter(r => r.userId === userId).length >= MAX_REMINDERS_PER_USER) {
        return `📋 You already have ${MAX_REMINDERS_PER_USER} pending reminders. Cancel one first with \`/cancelreminder\`.`;
    }
    return null;
}

function addReminder({ userId, channelId, message, durationMs, dm }) {
    const now = Date.now();
    const reminder = {
        id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        userId,
        channelId,
        message,
        createdAt: now,
        dueAt: now + durationMs,
        dm: !!dm
    };
    reminders.push(reminder);
    saveReminders();
    return reminder;
}

// A user's pending reminders, soonest first (the numbers shown in /reminders)
function userReminders(userId) {
    return reminders.filter(r => r.userId === userId).sort((a, b) => a.dueAt - b.dueAt);
}

// Sends a due reminder. Tries the DM first for private reminders, then the original channel, then a DM as a last resort.
async function deliverReminder(r) {
    const overdueMs = Date.now() - r.dueAt;
    const late = overdueMs > 5 * 60 * 1000 ? ' *(delayed, I was offline when this was due)*' : '';
    const payload = { content: `⏰ <@${r.userId}>, reminder: ${r.message}${late}`, allowedMentions: { users: [r.userId] } };

    const sendDM = async () => (await client.users.fetch(r.userId)).send(payload);
    const sendChannel = async () => (await client.channels.fetch(r.channelId)).send(payload);
    const attempts = r.dm ? [sendDM, sendChannel] : [sendChannel, sendDM];

    for (const attempt of attempts) {
        try {
            await attempt();
            return true;
        } catch (err) {
            // try the next option
        }
    }
    return false;
}

let reminderLoopBusy = false;
async function checkDueReminders() {
    if (reminderLoopBusy) return;
    reminderLoopBusy = true;
    try {
        const now = Date.now();
        const due = reminders.filter(r => r.dueAt <= now);
        if (due.length === 0) return;

        // Remove them first so a crash mid-delivery can never send the same reminder twice
        removeReminders(r => r.dueAt <= now);

        for (const r of due) {
            const delivered = await deliverReminder(r);
            if (!delivered) console.error(`Could not deliver reminder ${r.id} to user ${r.userId}`);
        }
    } catch (err) {
        console.error('Reminder check error:', err);
    } finally {
        reminderLoopBusy = false;
    }
}

function startReminderLoop() {
    checkDueReminders(); // deliver anything that came due while the bot was offline
    setInterval(checkDueReminders, REMINDER_CHECK_MS);
}

module.exports = { addReminder, reminderProblem, removeReminders, startReminderLoop, userReminders };
