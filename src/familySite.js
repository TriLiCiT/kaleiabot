// Family site bridge: posts what happens on the family website (trilicit.live) into Discord, and says so in an alert
// channel if the site goes down or reports a problem.
//
// It turns itself on when these Railway Variables are set (never put them in the code):
//   FAMILY_SITE_TOKEN        the same long random value as BOT_FEED_TOKEN on the site (hPanel)
//   FAMILY_FEED_CHANNEL_ID   channel for family posts: new photos, events, birthdays, family feed posts, polls
//   FAMILY_ALERT_CHANNEL_ID  channel for problems: site down / back up, errors, failed backups, storage filling up
//                            (falls back to the feed channel if not set)
// Optional:
//   FAMILY_SITE_URL          default https://trilicit.live
//   FAMILY_ALERT_PING        a user ID to @mention on problems (yours)
//
// Every minute it opens the site's /healthz (which also keeps the site awake so its nightly jobs run on time) and
// fetches new items from /api/bot/feed. After 3 failed checks in a row it posts that the site is down, and when the
// site answers again, how long it was down.
const path = require('path');
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { client } = require('./client');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');

const STATE_FILE = path.join(DATA_DIR, 'familysite.json');
const CHECK_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 20 * 1000;
const DOWN_AFTER = 3; // failed checks in a row before "the site is down"
// feed: a post in the site's family feed (it replaced the forum in December 2026; 'forum' stays for any old items).
const COLORS = { files: 0x2fd27a, event: 0x22d3ee, birthday: 0xff7ab6, feed: 0xa3e635, forum: 0xff7a1a, poll: 0xa78bfa, everyone: 0xfacc15, problem: 0xff3d5a };
const LABELS = { files: '🖼️ New photos', event: '📅 New event', birthday: '🎂 Today', feed: '📰 Feed', forum: '🗂️ Forum', poll: '📊 Poll', everyone: '📣 Ping', problem: '⚠️ Problem' };

// familysite.json: { lastId, primed, down: { since, alerted } }
const state = readJsonFile(STATE_FILE, null) || { lastId: 0, primed: false, down: null };
const save = () => writeJsonFile(STATE_FILE, state);

const settings = () => ({
    url: String(process.env.FAMILY_SITE_URL || 'https://trilicit.live').replace(/\/+$/, ''),
    token: String(process.env.FAMILY_SITE_TOKEN || '').trim(),
    feed: String(process.env.FAMILY_FEED_CHANNEL_ID || '').trim(),
    alert: String(process.env.FAMILY_ALERT_CHANNEL_ID || process.env.FAMILY_FEED_CHANNEL_ID || '').trim(),
    ping: String(process.env.FAMILY_ALERT_PING || '').trim()
});

async function channelFor(id) {
    if (!/^\d{15,25}$/.test(id)) return null;
    const ch = client.channels.cache.get(id) || await client.channels.fetch(id).catch(() => null);
    if (!ch?.isTextBased?.()) return null;
    const me = ch.guild?.members?.me;
    if (me && !ch.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) return null;
    return ch;
}

let warned = '';
const warnOnce = (msg) => { if (warned !== msg) { warned = msg; console.error(`Family site: ${msg}`); } };

async function post(kind, embed, { ping = false } = {}) {
    const s = settings();
    const ch = await channelFor(kind === 'problem' || kind === 'down' || kind === 'up' ? s.alert : s.feed);
    if (!ch) { warnOnce('I can\'t post in the family channel. Check the channel IDs and that I can send messages and embeds there.'); return false; }
    const content = ping && /^\d{15,25}$/.test(s.ping) ? `<@${s.ping}>` : undefined;
    await ch.send({ content, embeds: [embed], allowedMentions: { users: content ? [s.ping] : [] } });
    return true;
}

const clip = (t, n) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const safeUrl = (u, base) => { try { const x = new URL(u); return x.origin === new URL(base).origin ? x.href : undefined; } catch { return undefined; } };

async function checkHealth(s) {
    let ok = false; let why = '';
    try {
        const res = await fetch(`${s.url}/healthz`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'KaleiaBot family-site check' } });
        ok = res.ok; if (!ok) why = `it answered ${res.status}`;
    } catch (err) { why = err.name === 'TimeoutError' ? 'it did not answer within 20 seconds' : 'it could not be reached'; }
    if (ok) {
        if (state.down?.alerted) {
            const mins = Math.max(1, Math.round((Date.now() - state.down.since) / 60000));
            await post('up', new EmbedBuilder().setColor(0x2fd27a).setTitle('🟢 The family site is back up').setDescription(`It was down for about ${mins} minute${mins === 1 ? '' : 's'}.`).setURL(s.url).setTimestamp())
                .catch((e) => console.error('Family site: back-up message failed:', e.message));
        }
        if (state.down) { state.down = null; save(); }
        return true;
    }
    if (!state.down) state.down = { since: Date.now(), fails: 0, alerted: false };
    state.down.fails = (state.down.fails || 0) + 1;
    if (state.down.fails >= DOWN_AFTER && !state.down.alerted) {
        const sent = await post('down', new EmbedBuilder().setColor(0xff3d5a).setTitle('🔴 The family site is down').setDescription(`${s.url} isn't working: ${why}. I'll say when it's back.`).setURL(s.url).setTimestamp(), { ping: true })
            .catch((e) => { console.error('Family site: down message failed:', e.message); return false; });
        if (sent) state.down.alerted = true;
    }
    save();
    return false;
}

async function checkFeed(s) {
    const res = await fetch(`${s.url}/api/bot/feed?after=${state.lastId}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Authorization: `Bearer ${s.token}`, 'User-Agent': 'KaleiaBot family-site feed' }
    });
    if (res.status === 401) return warnOnce('the site refused the token. FAMILY_SITE_TOKEN must match BOT_FEED_TOKEN in hPanel.');
    if (res.status === 404) return warnOnce('the site has no feed yet: set BOT_FEED_TOKEN in hPanel (24 characters or more) and restart the site.');
    if (!res.ok) return;
    const data = await res.json();
    // The first time, start from now instead of posting two weeks of history.
    if (!state.primed) { state.lastId = data.latest || 0; state.primed = true; save(); return; }
    for (const item of data.items || []) {
        const embed = new EmbedBuilder()
            .setColor(COLORS[item.kind] || 0xff7a1a)
            .setTitle(clip(item.title, 250))
            .setTimestamp(new Date(item.at || Date.now()))
            .setFooter({ text: LABELS[item.kind] || 'Family site' });
        if (item.body) embed.setDescription(clip(item.body, 1500));
        const link = safeUrl(item.url, s.url); if (link) embed.setURL(link);
        if (item.author) embed.setAuthor({ name: clip(item.author, 80) });
        try { await post(item.kind, embed, { ping: item.kind === 'problem' }); } catch (e) { console.error('Family site: post failed:', e.message); return; } // try again next minute
        state.lastId = item.id; save();
    }
}

let busy = false;
async function tick() {
    const s = settings();
    if (!s.token || busy) return;
    busy = true;
    try {
        if (await checkHealth(s)) await checkFeed(s);
    } catch (err) {
        console.error('Family site check failed:', err.message);
    } finally { busy = false; }
}

function startFamilySiteLoop() {
    const s = settings();
    if (!s.token) return; // not set up: nothing to do
    if (s.token.length < 24) { console.error('Family site: FAMILY_SITE_TOKEN is too short (24 characters or more).'); return; }
    if (!s.feed) console.error('Family site: FAMILY_FEED_CHANNEL_ID is not set, so there is nowhere to post.');
    console.log(`🏡 Family site bridge on for ${s.url}`);
    setTimeout(tick, 10 * 1000);
    setInterval(tick, CHECK_MS);
}

module.exports = { startFamilySiteLoop, _test: { tick, state, settings } };
