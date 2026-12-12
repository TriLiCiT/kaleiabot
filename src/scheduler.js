// Scheduled posts: staff schedule a message or auto content (leaderboard, trivia, recap, weather), once or on repeat
const crypto = require('crypto');
const path = require('path');
const { ComponentType, PermissionFlagsBits, TextInputStyle } = require('discord.js');
const { postAutoContent, recapChannels } = require('./autoContent');
const { client } = require('./client');
const { getModLogChannel } = require('./moderation');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, splitMessage } = require('./utils');

// ====================================================
// 📅 SCHEDULED POSTS & AUTO CONTENT
// ====================================================
// /schedule posts a message, or auto content (leaderboard, trivia, a Gemini recap, weather), in a channel,
// once or on repeat. Times are in SCHEDULE_TIMEZONE. After downtime, Kaleia still posts anything that came due
// within SCHEDULE_LATE_GRACE_MS. Anything older is skipped and noted in the mod log, so a "game night tonight!"
// post never shows up days late.
const SCHEDULES_FILE = path.join(DATA_DIR, 'schedules.json');
const SCHEDULE_TIMEZONE = 'America/Chicago';
const SCHEDULE_CHECK_MS = 30 * 1000;               // how often Kaleia looks for posts that are due
const SCHEDULE_LATE_GRACE_MS = 60 * 60 * 1000;     // after downtime, still post things up to 1 hour late
const MAX_SCHEDULES_PER_SERVER = 50;
const SCHEDULE_MODAL_PREFIX = 'schedule:';
const MODAL_EXPIRY_MS = 15 * 60 * 1000;            // how long the "type your message" box stays valid

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const REPEAT_CHOICES = [
    { name: 'Once', value: 'once' },
    { name: 'Every 8 hours', value: 'every8h' },
    { name: 'Every day', value: 'daily' },
    { name: 'Every weekday (Mon–Fri)', value: 'weekdays' },
    { name: 'Every week', value: 'weekly' },
    { name: 'Every month', value: 'monthly' }
];
// What each kind is called, and how often it repeats unless staff pick something else
const SCHEDULE_KINDS = {
    message: { label: '📣 Message', repeat: 'once' },
    leaderboard: { label: '🏆 Leaderboard', repeat: 'weekly', weekday: 0 },
    trivia: { label: '🧠 Trivia', repeat: 'daily' },
    recap: { label: '📰 Recap', repeat: 'weekly', weekday: 0 },
    weather: { label: '🌤️ Weather', repeat: 'daily' }
};

// schedules.json: { counters: { guildId -> last id }, items: { guildId -> { id -> entry } } }
// entry = { id, guildId, channelId, kind, repeat, hour, minute, weekday, monthDay, date, nextRun, lastRun,
//           text, pingRoleId, topic, difficulty, sourceChannelId, location, xpSnapshot, createdBy, createdAt }
const scheduleData = readJsonFile(SCHEDULES_FILE, null) || { counters: {}, items: {} };
const saveSchedules = () => writeJsonFile(SCHEDULES_FILE, scheduleData);
const pendingMessages = new Map(); // modal token -> { guildId, draft, expires } while someone types a long message

// --- Time helpers (all in SCHEDULE_TIMEZONE, daylight saving included) ---

// The wall-clock date and time at `ms` in a timezone
function zonedParts(ms, timeZone = SCHEDULE_TIMEZONE) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', hourCycle: 'h23'
    }).formatToParts(new Date(ms));
    const get = (type) => parts.find(p => p.type === type).value;
    return { year: +get('year'), month: +get('month'), day: +get('day'), hour: +get('hour'), minute: +get('minute'), second: +get('second'), weekday: SHORT_WEEKDAYS[get('weekday')] };
}

// The moment (ms) when it's that date and time in a timezone
function zonedToUtc({ year, month, day, hour, minute }, timeZone = SCHEDULE_TIMEZONE) {
    const asUtc = Date.UTC(year, month - 1, day, hour, minute);
    const offsetAt = (ms) => {
        const p = zonedParts(ms, timeZone);
        return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
    };
    // Twice, in case daylight saving starts or ends between the guess and the answer
    const first = asUtc - offsetAt(asUtc);
    const second = asUtc - offsetAt(first);
    const matches = (ms) => { const p = zonedParts(ms, timeZone); return p.day === day && p.hour === hour && p.minute === minute; };
    if (matches(second)) return second;
    if (matches(first)) return first;
    return Math.max(first, second); // that time doesn't exist (clocks jump ahead), so use the moment after the jump
}

function addDays({ year, month, day }, n) {
    const d = new Date(Date.UTC(year, month - 1, day + n));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
const weekdayOf = ({ year, month, day }) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();
const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const ymd = ({ year, month, day }) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const parseYmd = (s) => { const [year, month, day] = s.split('-').map(Number); return { year, month, day }; };

// "CT" for America/Chicago
function timezoneLabel(timeZone) {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName').value;
    } catch {
        return timeZone;
    }
}
const TIMEZONE_LABEL = timezoneLabel(SCHEDULE_TIMEZONE);

// "7pm", "7:30 PM", "19:00", "1900", "noon" -> { hour, minute }, or null if it isn't a time
function parseTime(input) {
    const s = String(input || '').trim().toLowerCase().replace(/\./g, '');
    if (s === 'noon') return { hour: 12, minute: 0 };
    if (s === 'midnight') return { hour: 0, minute: 0 };
    const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/);
    if (!m) return null;
    let hour = parseInt(m[1], 10);
    const minute = m[2] ? parseInt(m[2], 10) : 0;
    if (minute > 59) return null;
    if (m[3]) {
        if (hour < 1 || hour > 12) return null;
        if (m[3].startsWith('p') && hour !== 12) hour += 12;
        if (m[3].startsWith('a') && hour === 12) hour = 0;
    } else if (hour > 23) {
        return null;
    }
    return { hour, minute };
}

// "12/25", "12/25/2026", "2026-12-25", "today", "tomorrow" -> { year, month, day }, or null if it isn't a date.
// Without a year, it's the next time that date comes around.
function parseDate(input, today) {
    const s = String(input || '').trim().toLowerCase();
    if (s === 'today') return { year: today.year, month: today.month, day: today.day };
    if (s === 'tomorrow') return addDays(today, 1);
    let year = null;
    let month;
    let day;
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (m) {
        [year, month, day] = [+m[1], +m[2], +m[3]];
    } else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/))) {
        [month, day] = [+m[1], +m[2]];
        if (m[3]) year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    } else {
        return null;
    }
    if (month < 1 || month > 12 || day < 1) return null;
    if (year === null) {
        year = today.year;
        if (month < today.month || (month === today.month && day < today.day)) year += 1;
    }
    if (day > daysInMonth(year, month)) return null;
    return { year, month, day };
}

// The next time a schedule should post, strictly after `after` (ms). null = never again.
function nextRunAfter(timing, after) {
    const today = zonedParts(after);
    const at = (date) => zonedToUtc({ ...date, hour: timing.hour, minute: timing.minute });
    if (timing.repeat === 'once') {
        const t = at(parseYmd(timing.date));
        return t > after ? t : null;
    }
    if (timing.repeat === 'monthly') {
        for (let i = 0; i <= 2; i++) {
            const first = new Date(Date.UTC(today.year, today.month - 1 + i, 1));
            const year = first.getUTCFullYear();
            const month = first.getUTCMonth() + 1;
            const t = at({ year, month, day: Math.min(timing.monthDay, daysInMonth(year, month)) });
            if (t > after) return t;
        }
        return null;
    }
    if (timing.repeat === 'every8h') {
        // Three posts a day: the chosen time, 8 hours later, and 16 hours later (so 6am gives 6am, 2pm, 10pm)
        const hours = [0, 8, 16].map(offset => (timing.hour + offset) % 24);
        for (let i = 0; i <= 2; i++) {
            const date = addDays(today, i);
            const times = hours.map(hour => zonedToUtc({ ...date, hour, minute: timing.minute })).sort((a, b) => a - b);
            const next = times.find(t => t > after);
            if (next) return next;
        }
        return null;
    }
    for (let i = 0; i <= 8; i++) {
        const date = addDays(today, i);
        const weekday = weekdayOf(date);
        if (timing.repeat === 'weekdays' && (weekday === 0 || weekday === 6)) continue;
        if (timing.repeat === 'weekly' && weekday !== timing.weekday) continue;
        const t = at(date);
        if (t > after) return t;
    }
    return null;
}

// --- Describing schedules ---
function formatClock(hour, minute) {
    const h = hour % 12 || 12;
    return `${h}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}
// Sorts "6:00 AM"-style clock strings by time of day
function clockOrder(text) {
    const m = text.match(/^(\d+):(\d+) (AM|PM)$/);
    return ((parseInt(m[1], 10) % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + parseInt(m[2], 10);
}
function ordinal(n) {
    const tens = n % 100;
    if (tens >= 11 && tens <= 13) return `${n}th`;
    return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}
function describeTiming(e) {
    const at = `at ${formatClock(e.hour, e.minute)} ${TIMEZONE_LABEL}`;
    switch (e.repeat) {
        case 'every8h': {
            const clocks = [0, 8, 16].map(offset => formatClock((e.hour + offset) % 24, e.minute)).sort((a, b) => clockOrder(a) - clockOrder(b));
            return `every 8 hours (${clocks.join(', ')} ${TIMEZONE_LABEL})`;
        }
        case 'daily': return `every day ${at}`;
        case 'weekdays': return `every weekday (Mon–Fri) ${at}`;
        case 'weekly': return `every ${WEEKDAYS[e.weekday]} ${at}`;
        case 'monthly': return `every month on the ${ordinal(e.monthDay)} ${at}`;
        default: {
            const d = parseYmd(e.date);
            const label = new Date(Date.UTC(d.year, d.month - 1, d.day)).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
            return `once, ${label} ${at}`;
        }
    }
}
const discordTime = (ms, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;

// Turns the /schedule options into the timing part of an entry. Returns { timing } or { error }.
function buildTiming(interaction, kind, now = Date.now()) {
    const defaults = SCHEDULE_KINDS[kind];
    const time = parseTime(interaction.options.getString('time', true));
    if (!time) return { error: '⏰ I couldn\'t read that time. Try `7pm`, `7:30 PM`, `19:00`, or `noon`.' };
    const repeat = interaction.options.getString('repeat') || defaults.repeat;
    const dayOption = interaction.options.getInteger('day');
    const dateOption = interaction.options.getString('date');
    const today = zonedParts(now);
    const timing = { repeat, hour: time.hour, minute: time.minute, weekday: null, monthDay: null, date: null };

    if (repeat === 'once') {
        let date = null;
        if (dateOption) {
            date = parseDate(dateOption, today);
            if (!date) return { error: '📅 I couldn\'t read that date. Try `12/25`, `12/25/2026`, `2026-12-25`, `today`, or `tomorrow`.' };
        } else {
            // The next time this clock time (on the chosen day of the week, if any) comes around
            for (let i = 0; i <= 7 && !date; i++) {
                const d = addDays(today, i);
                if (dayOption !== null && weekdayOf(d) !== dayOption) continue;
                if (zonedToUtc({ ...d, ...time }) > now) date = d;
            }
        }
        timing.date = ymd(date);
    } else if (repeat === 'weekly') {
        timing.weekday = dayOption ?? defaults.weekday ?? today.weekday;
    } else if (repeat === 'monthly') {
        timing.monthDay = today.day;
        if (dateOption) {
            const plain = dateOption.trim().toLowerCase().match(/^(\d{1,2})(st|nd|rd|th)?$/);
            const n = plain ? parseInt(plain[1], 10) : parseDate(dateOption, today)?.day;
            if (!n || n < 1 || n > 31) return { error: '📅 For a monthly post, put the day of the month in `date`, like `15`.' };
            timing.monthDay = n;
        }
    }

    timing.nextRun = nextRunAfter(timing, now);
    if (!timing.nextRun) return { error: '⏰ That time has already passed. Pick one in the future.' };
    return { timing };
}

// --- Posting ---

// The ping text for a post, plus allowedMentions that ping exactly that role (or @everyone)
function pingFor(guild, roleId) {
    if (!roleId) return { text: '', allowedMentions: { parse: [] } };
    if (roleId === guild.id) return { text: '@everyone', allowedMentions: { parse: ['everyone'] } };
    return { text: `<@&${roleId}>`, allowedMentions: { parse: [], roles: [roleId] } };
}

// Discord only lets people with "Mention @everyone" ping @everyone or a role that isn't pingable,
// so Kaleia holds staff to the same rule instead of pinging on their behalf. Returns a message, or null if it's fine.
function pingPermissionProblem(interaction, role) {
    if (!role) return null;
    const isEveryone = role.id === interaction.guildId;
    if (!isEveryone && role.mentionable) return null;
    if (interaction.memberPermissions?.has(PermissionFlagsBits.MentionEveryone)) return null;
    return `🔕 You need the **Mention @everyone** permission to have Kaleia ping ${isEveryone ? '@everyone' : `<@&${role.id}>`}.`;
}

// Posts one schedule now. Returns { ok }, { skipped: reason }, or { error, remove } (remove = its channel is gone).
async function runSchedule(entry) {
    const guild = client.guilds.cache.get(entry.guildId);
    if (!guild) return { error: 'Kaleia isn\'t in that server anymore.' };
    const channel = guild.channels.cache.get(entry.channelId) || await guild.channels.fetch(entry.channelId).catch(() => null);
    if (!channel?.isTextBased?.()) return { error: 'its channel was deleted', remove: true };

    const ping = pingFor(guild, entry.pingRoleId);
    try {
        if (entry.kind === 'message') {
            await channel.send({ content: [ping.text, entry.text].filter(Boolean).join('\n'), allowedMentions: ping.allowedMentions });
            return { ok: true };
        }
        const result = await postAutoContent(entry, channel, ping);
        return result?.skipped ? { skipped: result.skipped } : { ok: true };
    } catch (err) {
        console.error(`Scheduled post #${entry.id} (${entry.kind}) failed:`, err.message);
        return { error: err.message };
    }
}

// A short note in the mod log (skipped or failed posts)
async function noteInModLog(guild, text) {
    const channel = await getModLogChannel(guild).catch(() => null);
    await channel?.send({ embeds: [{ color: 0x95a5a6, description: text, timestamp: new Date().toISOString() }], allowedMentions: { parse: [] } }).catch(() => {});
}

let scheduleCheckBusy = false;
async function checkSchedules() {
    if (scheduleCheckBusy) return;
    scheduleCheckBusy = true;
    try {
        const now = Date.now();
        for (const entries of Object.values(scheduleData.items)) {
            for (const entry of Object.values(entries)) {
                if (!entry.nextRun || entry.nextRun > now) continue;
                const dueAt = entry.nextRun;
                const label = `${SCHEDULE_KINDS[entry.kind]?.label || entry.kind} **#${entry.id}**`;

                // Move it to its next time (or remove a one-time post) BEFORE posting, so a crash can't post it twice
                const next = entry.repeat === 'once' ? null : nextRunAfter(entry, now);
                if (next) entry.nextRun = next;
                else delete entries[entry.id];
                saveSchedules();

                const guild = client.guilds.cache.get(entry.guildId);
                if (!guild) continue;
                const nextText = next ? `Next: ${discordTime(next)}.` : 'It was a one-time post, so it\'s been removed.';
                if (now - dueAt > SCHEDULE_LATE_GRACE_MS) {
                    await noteInModLog(guild, `⏭️ Skipped ${label} in <#${entry.channelId}>, due ${discordTime(dueAt)}, because Kaleia was offline. ${nextText}`);
                    continue;
                }

                const result = await runSchedule(entry);
                if (result.ok) {
                    entry.lastRun = now;
                    saveSchedules();
                } else if (result.remove) {
                    delete entries[entry.id];
                    saveSchedules();
                    await noteInModLog(guild, `🗑️ Removed ${label}: ${result.error}.`);
                } else if (result.error) {
                    await noteInModLog(guild, `⚠️ ${label} in <#${entry.channelId}> didn't post: ${result.error}. ${nextText}`);
                } else if (result.skipped) {
                    await noteInModLog(guild, `⏭️ Skipped ${label} in <#${entry.channelId}>: ${result.skipped}. ${nextText}`);
                }
            }
        }
    } catch (err) {
        console.error('Schedule check error:', err);
    } finally {
        scheduleCheckBusy = false;
    }
}

function startScheduler() {
    checkSchedules();
    setInterval(checkSchedules, SCHEDULE_CHECK_MS);
}

// --- /schedule ---

function saveNewSchedule(guildId, draft) {
    const id = (scheduleData.counters[guildId] || 0) + 1;
    scheduleData.counters[guildId] = id;
    const entry = { id, guildId, lastRun: null, createdAt: Date.now(), ...draft };
    (scheduleData.items[guildId] ||= {})[id] = entry;
    saveSchedules();
    return entry;
}

function confirmation(entry) {
    const ping = entry.pingRoleId ? ` It pings <@&${entry.pingRoleId}>.` : '';
    return `📅 Scheduled ${SCHEDULE_KINDS[entry.kind].label} **#${entry.id}** in <#${entry.channelId}>, ${describeTiming(entry)}.${ping}\n` +
        `First post: ${discordTime(entry.nextRun, 'F')} (${discordTime(entry.nextRun, 'R')}). Remove it with \`/schedule remove id:${entry.id}\`.`;
}

// "Line one\nLine two" typed in a slash option becomes two lines
const withNewLines = (text) => text.replace(/\\n/g, '\n').trim();

async function addSchedule(interaction, kind) {
    const guildId = interaction.guildId;
    if (Object.keys(scheduleData.items[guildId] || {}).length >= MAX_SCHEDULES_PER_SERVER) {
        return interaction.reply({ content: `📅 This server already has ${MAX_SCHEDULES_PER_SERVER} scheduled posts. Remove one first with \`/schedule remove\`.`, flags: EPHEMERAL });
    }
    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const me = interaction.guild.members.me;
    if (!channel?.isTextBased?.() || (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))) {
        return interaction.reply({ content: `❌ I can't post in ${channel ? `<#${channel.id}>` : 'that channel'}. Pick another channel or check my permissions there.`, flags: EPHEMERAL });
    }
    const { timing, error } = buildTiming(interaction, kind);
    if (error) return interaction.reply({ content: error, flags: EPHEMERAL });

    const pingProblem = pingPermissionProblem(interaction, interaction.options.getRole('ping'));
    if (pingProblem) return interaction.reply({ content: pingProblem, flags: EPHEMERAL, allowedMentions: { parse: [] } });

    const draft = { kind, channelId: channel.id, ...timing, pingRoleId: interaction.options.getRole('ping')?.id || null, createdBy: interaction.user.id };
    if (kind === 'trivia') {
        draft.topic = interaction.options.getString('topic')?.trim().slice(0, 60) || null;
        draft.difficulty = interaction.options.getString('difficulty') || 'medium';
    }
    if (kind === 'recap') {
        const from = interaction.options.getChannel('from');
        if (from && !recapChannels(channel, from.id).length) {
            return interaction.reply({ content: `🔒 I won't recap <#${from.id}> in <#${channel.id}>: some people who can see <#${channel.id}> can't see <#${from.id}> (or it's NSFW, or I can't read it). Pick a channel they can all see.`, flags: EPHEMERAL });
        }
        draft.sourceChannelId = from?.id || null;
    }
    if (kind === 'weather') draft.location = interaction.options.getString('location')?.trim() || null;
    if (kind === 'message') {
        const text = interaction.options.getString('text');
        if (!text) return showMessageBox(interaction, draft); // a box with room for a longer, multi-line message
        draft.text = withNewLines(text);
    }

    const entry = saveNewSchedule(guildId, draft);
    return interaction.reply({ content: confirmation(entry), flags: EPHEMERAL, allowedMentions: { parse: [] } });
}

function showMessageBox(interaction, draft) {
    const now = Date.now();
    for (const [token, pending] of pendingMessages) if (pending.expires < now) pendingMessages.delete(token);
    const token = crypto.randomBytes(8).toString('hex');
    pendingMessages.set(token, { guildId: interaction.guildId, draft, expires: now + MODAL_EXPIRY_MS });
    return interaction.showModal({
        customId: `${SCHEDULE_MODAL_PREFIX}${token}`,
        title: 'Scheduled message',
        components: [{
            type: ComponentType.ActionRow,
            components: [{
                type: ComponentType.TextInput,
                customId: 'text',
                label: 'What should Kaleia post?',
                style: TextInputStyle.Paragraph,
                maxLength: 1900,
                required: true,
                placeholder: 'Game night starts in an hour! 🎮'
            }]
        }]
    });
}

// The message box from /schedule message was submitted
async function handleScheduleModal(interaction) {
    const token = interaction.customId.slice(SCHEDULE_MODAL_PREFIX.length);
    const pending = pendingMessages.get(token);
    pendingMessages.delete(token);
    if (!pending || pending.expires < Date.now()) {
        return interaction.reply({ content: '⌛ That box expired. Run `/schedule message` again.', flags: EPHEMERAL });
    }
    const text = interaction.fields.getTextInputValue('text').trim();
    if (!text) return interaction.reply({ content: '📣 The message can\'t be empty.', flags: EPHEMERAL });
    const entry = saveNewSchedule(pending.guildId, { ...pending.draft, text });
    return interaction.reply({ content: confirmation(entry), flags: EPHEMERAL, allowedMentions: { parse: [] } });
}

function getEntry(interaction) {
    return scheduleData.items[interaction.guildId]?.[interaction.options.getInteger('id', true)] || null;
}

const scheduleSubcommands = {
    message: (interaction) => addSchedule(interaction, 'message'),
    leaderboard: (interaction) => addSchedule(interaction, 'leaderboard'),
    trivia: (interaction) => addSchedule(interaction, 'trivia'),
    recap: (interaction) => addSchedule(interaction, 'recap'),
    weather: (interaction) => addSchedule(interaction, 'weather'),

    async list(interaction) {
        const entries = Object.values(scheduleData.items[interaction.guildId] || {}).sort((a, b) => a.nextRun - b.nextRun);
        if (!entries.length) {
            return interaction.reply({ content: '📅 Nothing is scheduled yet. Start with `/schedule message`, `/schedule leaderboard`, `/schedule trivia`, `/schedule recap`, or `/schedule weather`.', flags: EPHEMERAL });
        }
        const lines = entries.map((e) => {
            const preview = e.kind === 'message' ? `\n> ${e.text.replace(/\s+/g, ' ').slice(0, 80)}${e.text.length > 80 ? '…' : ''}` : '';
            const extra = e.kind === 'trivia' && e.topic ? ` · topic: ${e.topic}` : e.kind === 'recap' && e.sourceChannelId ? ` · from <#${e.sourceChannelId}>` : e.kind === 'weather' && e.location ? ` · ${e.location}` : '';
            return `**#${e.id}** ${SCHEDULE_KINDS[e.kind]?.label || e.kind} in <#${e.channelId}>, ${describeTiming(e)}${extra}${e.pingRoleId ? ` · pings <@&${e.pingRoleId}>` : ''}\n   Next: ${discordTime(e.nextRun)} (${discordTime(e.nextRun, 'R')})${preview}`;
        });
        const chunks = splitMessage(`📅 **Scheduled posts** (${entries.length})\n${lines.join('\n')}`);
        await interaction.reply({ content: chunks[0], flags: EPHEMERAL, allowedMentions: { parse: [] } });
        for (const chunk of chunks.slice(1)) await interaction.followUp({ content: chunk, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    async remove(interaction) {
        const entry = getEntry(interaction);
        if (!entry) return interaction.reply({ content: '❌ There\'s no scheduled post with that number. Check `/schedule list`.', flags: EPHEMERAL });
        delete scheduleData.items[interaction.guildId][entry.id];
        saveSchedules();
        return interaction.reply({ content: `🗑️ Removed ${SCHEDULE_KINDS[entry.kind]?.label || entry.kind} **#${entry.id}** (${describeTiming(entry)} in <#${entry.channelId}>).`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    async run(interaction) {
        const entry = getEntry(interaction);
        if (!entry) return interaction.reply({ content: '❌ There\'s no scheduled post with that number. Check `/schedule list`.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL }); // recaps can take a little while
        const result = await runSchedule(entry);
        if (result.ok) {
            entry.lastRun = Date.now();
            saveSchedules();
            return interaction.editReply(`✅ Posted **#${entry.id}** in <#${entry.channelId}>. Its schedule hasn't changed (next: ${discordTime(entry.nextRun)}).`);
        }
        return interaction.editReply(`⚠️ **#${entry.id}** didn't post: ${result.skipped || result.error}.`);
    }
};

module.exports = {
    REPEAT_CHOICES,
    SCHEDULE_MODAL_PREFIX,
    SCHEDULE_TIMEZONE,
    TIMEZONE_LABEL,
    WEEKDAYS,
    checkSchedules,
    handleScheduleModal,
    nextRunAfter,
    parseDate,
    parseTime,
    pingFor,
    pingPermissionProblem,
    scheduleSubcommands,
    startScheduler,
    zonedParts,
    zonedToUtc
};
