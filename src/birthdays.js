// Birthdays: saving, viewing, and the daily announcement + coin reward
const path = require('path');
const { PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { DATA_DIR, initUser, readJsonFile, saveData, userData, writeJsonFile } = require('./storage');
const { EPHEMERAL } = require('./utils');

// ====================================================
// 🎂 BIRTHDAYS
// ====================================================
// Birthdays are announced once a day at BIRTHDAY_ANNOUNCE_HOUR (in BIRTHDAY_TIMEZONE) in #birthdays,
// or the server's system channel if there's no #birthdays. Each person gets bonus coins once per year.
const BIRTHDAYS_FILE = path.join(DATA_DIR, 'birthdays.json');
const BIRTHDAY_CHANNEL_NAME = 'birthdays';
const BIRTHDAY_TIMEZONE = 'America/Chicago';
const BIRTHDAY_ANNOUNCE_HOUR = 9;   // 9 AM
const BIRTHDAY_COINS = 500;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let birthdayData = readJsonFile(BIRTHDAYS_FILE, null);
if (!birthdayData || typeof birthdayData.users !== 'object') birthdayData = { lastRun: null, users: {} };
// users: userId -> { month, day, guildId, lastPaidYear }
const saveBirthdays = () => writeJsonFile(BIRTHDAYS_FILE, birthdayData);

const isLeapYear = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // Feb 29 allowed
const formatBirthday = (b) => `${MONTH_NAMES[b.month - 1]} ${b.day}`;

// Today's date and hour in a timezone, e.g. { year: 2026, month: 12, day: 2, hour: 17 }
function zonedNow(timeZone, date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date);
    const get = (type) => parseInt(parts.find(p => p.type === type).value, 10);
    return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') };
}

// Feb 29 birthdays are celebrated on Feb 28 in non-leap years
function birthdayDayIn(b, year) {
    return b.month === 2 && b.day === 29 && !isLeapYear(year) ? 28 : b.day;
}

function isBirthdayToday(b, today) {
    return b.month === today.month && birthdayDayIn(b, today.year) === today.day;
}

// Days until someone's next birthday (0 = today)
function daysUntilBirthday(b, today) {
    const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
    let next = Date.UTC(today.year, b.month - 1, birthdayDayIn(b, today.year));
    if (next < todayUtc) next = Date.UTC(today.year + 1, b.month - 1, birthdayDayIn(b, today.year + 1));
    return Math.round((next - todayUtc) / 86400000);
}

function birthdayChannelFor(guild) {
    const canSend = (c) => c?.isTextBased() && c.permissionsFor(guild.members.me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);
    const named = guild.channels.cache.find(c => c.name === BIRTHDAY_CHANNEL_NAME && canSend(c));
    if (named) return named;
    return canSend(guild.systemChannel) ? guild.systemChannel : null;
}

let birthdayCheckBusy = false;
async function checkBirthdays() {
    if (birthdayCheckBusy) return;
    const now = zonedNow(BIRTHDAY_TIMEZONE);
    const todayKey = `${now.year}-${now.month}-${now.day}`;
    if (now.hour < BIRTHDAY_ANNOUNCE_HOUR || birthdayData.lastRun === todayKey) return;

    birthdayCheckBusy = true;
    try {
        // Mark today as done first so a restart can't announce twice
        birthdayData.lastRun = todayKey;
        saveBirthdays();

        const byGuild = new Map();
        for (const [userId, b] of Object.entries(birthdayData.users)) {
            if (!isBirthdayToday(b, now)) continue;
            if (!byGuild.has(b.guildId)) byGuild.set(b.guildId, []);
            byGuild.get(b.guildId).push(userId);
        }

        for (const [guildId, userIds] of byGuild) {
            const guild = client.guilds.cache.get(guildId);
            if (!guild) continue;

            const celebrating = [];
            for (const userId of userIds) {
                const member = await guild.members.fetch(userId).catch(() => null);
                if (!member) continue; // they left the server
                const b = birthdayData.users[userId];
                if (b.lastPaidYear !== now.year) {
                    initUser(userId);
                    userData[userId].balance += BIRTHDAY_COINS;
                    b.lastPaidYear = now.year;
                }
                celebrating.push(userId);
            }
            saveData();
            saveBirthdays();
            if (celebrating.length === 0) continue;

            const channel = birthdayChannelFor(guild);
            if (!channel) {
                console.error(`No channel to announce birthdays in ${guild.name}. Create #${BIRTHDAY_CHANNEL_NAME}.`);
                continue;
            }
            const names = celebrating.map(id => `<@${id}>`).join(', ');
            await channel.send({
                content: `🎂🎉 **Happy birthday** ${names}! 🎉🎂\nHope your day is amazing! Here's **${BIRTHDAY_COINS} coins** 🪙 from Kaleia${celebrating.length > 1 ? ' for each of you' : ''}.`,
                allowedMentions: { users: celebrating }
            }).catch(err => console.error('Birthday announcement error:', err.message));
        }
    } catch (err) {
        console.error('Birthday check error:', err);
    } finally {
        birthdayCheckBusy = false;
    }
}

function startBirthdayLoop() {
    checkBirthdays();
    setInterval(checkBirthdays, 60 * 1000);
}

// Text for /birthday view and !birthday
function birthdayViewText(user, isSelf) {
    const b = birthdayData.users[user.id];
    if (!b) return isSelf ? '🎂 You haven\'t set your birthday yet. Use `/birthday set`!' : `🎂 **${user.username}** hasn't set a birthday.`;
    const days = daysUntilBirthday(b, zonedNow(BIRTHDAY_TIMEZONE));
    const when = days === 0 ? '**today!** 🎉' : `in **${days}** day${days === 1 ? '' : 's'}`;
    return `🎂 ${isSelf ? 'Your' : `**${user.username}**'s`} birthday is **${formatBirthday(b)}**, ${when}`;
}

const birthdaySubcommands = {
    async set(interaction) {
        const month = interaction.options.getInteger('month', true);
        const day = interaction.options.getInteger('day', true);
        if (day > DAYS_IN_MONTH[month - 1]) {
            return interaction.reply({ content: `📅 ${MONTH_NAMES[month - 1]} only has ${DAYS_IN_MONTH[month - 1]} days.`, flags: EPHEMERAL });
        }
        const existing = birthdayData.users[interaction.user.id];
        birthdayData.users[interaction.user.id] = { month, day, guildId: interaction.guildId, lastPaidYear: existing?.lastPaidYear ?? null };
        saveBirthdays();
        return interaction.reply({ content: `🎂 Got it! Your birthday is **${MONTH_NAMES[month - 1]} ${day}**. I'll celebrate with you here (plus ${BIRTHDAY_COINS} coins).`, flags: EPHEMERAL });
    },

    async remove(interaction) {
        if (!birthdayData.users[interaction.user.id]) {
            return interaction.reply({ content: '🎂 You don\'t have a birthday saved.', flags: EPHEMERAL });
        }
        delete birthdayData.users[interaction.user.id];
        saveBirthdays();
        return interaction.reply({ content: '🗑️ Your birthday has been removed.', flags: EPHEMERAL });
    },

    async view(interaction) {
        const target = interaction.options.getUser('user') || interaction.user;
        return interaction.reply({ content: birthdayViewText(target, target.id === interaction.user.id), allowedMentions: { parse: [] } });
    },

    async upcoming(interaction) {
        const today = zonedNow(BIRTHDAY_TIMEZONE);
        const upcoming = Object.entries(birthdayData.users)
            .filter(([, b]) => b.guildId === interaction.guildId)
            .map(([userId, b]) => ({ userId, b, days: daysUntilBirthday(b, today) }))
            .sort((a, b) => a.days - b.days)
            .slice(0, 10);

        if (upcoming.length === 0) {
            return interaction.reply('🎂 Nobody has set a birthday yet. Be the first with `/birthday set`!');
        }
        const lines = upcoming.map(({ userId, b, days }) =>
            `• <@${userId}>: **${formatBirthday(b)}** ${days === 0 ? '🎉 **today!**' : `(in ${days} day${days === 1 ? '' : 's'})`}`);
        return interaction.reply({ content: `🎂 **Upcoming birthdays**\n${lines.join('\n')}`, allowedMentions: { parse: [] } });
    }
};

module.exports = { BIRTHDAY_COINS, MONTH_NAMES, birthdaySubcommands, birthdayViewText, startBirthdayLoop };
