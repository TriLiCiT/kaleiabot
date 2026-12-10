// Feeds: announce new YouTube videos and Twitch streams in a channel
const path = require('path');
const { PermissionFlagsBits, escapeMarkdown } = require('discord.js');
const { client } = require('./client');
const { getModLogChannel } = require('./moderation');
const { pingFor, pingPermissionProblem } = require('./scheduler');
const { DATA_DIR, readJsonFile, writeJsonFile } = require('./storage');
const { EPHEMERAL, splitMessage } = require('./utils');

// ====================================================
// 📡 FEEDS (YouTube uploads, Twitch go-lives)
// ====================================================
// YouTube needs no setup. Twitch needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in the environment
// (Railway Variables): make a free app at https://dev.twitch.tv/console/apps to get them. Never put them in the code.
const FEEDS_FILE = path.join(DATA_DIR, 'feeds.json');
const YOUTUBE_CHECK_MS = 10 * 60 * 1000;
const TWITCH_CHECK_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15 * 1000;
const MAX_FEEDS_PER_SERVER = 25;
const MAX_POSTS_PER_CHECK = 3;                       // if a creator uploads a pile at once, announce at most this many
const YOUTUBE_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;  // never announce videos older than this
const SEEN_MEMORY = 50;                              // video IDs remembered per YouTube feed
const DEFAULT_TEMPLATES = {
    youtube: '📺 **{name}** just posted a new video!\n**{title}**\n{link}',
    twitch: '🔴 **{name}** is live on Twitch, playing **{game}**!\n> {title}\n{link}'
};
const PLATFORM_LABELS = { youtube: '📺 YouTube', twitch: '🟣 Twitch' };

// feeds.json: { counters: { guildId -> last id }, items: { guildId -> { id -> feed } } }
// feed = { id, guildId, platform, sourceId, name, handle, channelId, pingRoleId, message, seen, lastStreamId, failures, createdBy, createdAt }
const feedData = readJsonFile(FEEDS_FILE, null) || { counters: {}, items: {} };
const saveFeeds = () => writeJsonFile(FEEDS_FILE, feedData);
const allFeeds = (platform) => Object.values(feedData.items).flatMap(entries => Object.values(entries)).filter(f => f.platform === platform);

async function fetchText(url, options = {}) {
    const res = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': 'Mozilla/5.0 (KaleiaBot feeds)', 'Accept-Language': 'en-US,en;q=0.9', ...(options.headers || {}) }
    });
    if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        throw err;
    }
    return res.text();
}

function decodeXml(text) {
    return String(text || '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        .trim();
}

// --- YouTube ---
const YOUTUBE_ID = /^UC[\w-]{22}$/;
const YOUTUBE_HEADERS = { Cookie: 'CONSENT=YES+1; SOCS=CAI' }; // skips YouTube's cookie-consent page outside the US

// "@handle", a youtube.com link, or a UC… channel ID -> { id } or { error }
async function resolveYouTubeChannel(input) {
    const raw = input.trim();
    const direct = raw.match(/(UC[\w-]{22})/);
    if (direct && (YOUTUBE_ID.test(raw) || /youtube\.com\/channel\//i.test(raw))) return { id: direct[1] };

    let pageUrl;
    if (/^@[\w.-]+$/.test(raw)) pageUrl = `https://www.youtube.com/${raw}`;
    else if (/^(https?:\/\/)?(www\.|m\.)?youtube\.com\/(@[\w.-]+|c\/[\w.-]+|user\/[\w.-]+)/i.test(raw)) pageUrl = raw.startsWith('http') ? raw : `https://${raw}`;
    else if (/^[\w.-]{3,30}$/.test(raw)) pageUrl = `https://www.youtube.com/@${raw}`;
    else return { error: '📺 I couldn\'t read that. Use the channel\'s **@handle** (like `@mkbhd`) or paste a link to their channel.' };

    try {
        const html = await fetchText(pageUrl, { headers: YOUTUBE_HEADERS });
        const id = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1]
            || html.match(/"externalId":"(UC[\w-]{22})"/)?.[1]
            || html.match(/"channelId":"(UC[\w-]{22})"/)?.[1];
        if (id) return { id };
    } catch (err) {
        if (err.status === 404) return { error: '📺 YouTube says that channel doesn\'t exist. Check the @handle.' };
        console.error('YouTube channel lookup failed:', err.message);
    }
    return { error: '📺 I couldn\'t find that channel. Paste a link that has `/channel/UC…` in it (on the channel page: **About → Share channel → Copy channel ID**).' };
}

// The channel's recent uploads, newest first: { name, videos: [{ id, title, link, published }] }
async function fetchYouTubeFeed(channelId) {
    const xml = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: YOUTUBE_HEADERS });
    const name = decodeXml(xml.match(/<author>\s*<name>([\s\S]*?)<\/name>/)?.[1] || xml.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
    const videos = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => {
        const id = entry.match(/<yt:videoId>([\s\S]*?)<\/yt:videoId>/)?.[1]?.trim();
        return {
            id,
            title: decodeXml(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]),
            link: decodeXml(entry.match(/<link rel="alternate" href="([^"]+)"/)?.[1]) || `https://www.youtube.com/watch?v=${id}`,
            published: Date.parse(entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '') || 0
        };
    }).filter(v => v.id);
    return { name, videos };
}

// --- Twitch ---
let twitchToken = null; // { value, expiresAt }
const twitchConfigured = () => Boolean(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);

async function getTwitchToken(forceNew = false) {
    if (!forceNew && twitchToken && twitchToken.expiresAt > Date.now() + 60 * 1000) return twitchToken.value;
    const params = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: 'client_credentials' });
    const data = JSON.parse(await fetchText('https://id.twitch.tv/oauth2/token', { method: 'POST', body: params }));
    twitchToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
    return twitchToken.value;
}

async function twitchApi(pathAndQuery) {
    const call = async (token) => JSON.parse(await fetchText(`https://api.twitch.tv/helix/${pathAndQuery}`, {
        headers: { 'Client-Id': process.env.TWITCH_CLIENT_ID, Authorization: `Bearer ${token}` }
    }));
    try {
        return await call(await getTwitchToken());
    } catch (err) {
        if (err.status !== 401) throw err;
        return call(await getTwitchToken(true)); // the token expired early, so get a fresh one and try once more
    }
}

// "name" or a twitch.tv link -> the login name, or null
function twitchLogin(input) {
    const m = input.trim().match(/^(?:(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/)?@?([a-zA-Z0-9_]{3,25})\/?$/);
    return m ? m[1].toLowerCase() : null;
}

// --- Posting ---
function fillTemplate(template, values) {
    return template.replace(/\{(name|title|link|game)\}/g, (_, key) => values[key] ?? '');
}

// Posts one announcement. Returns true, or false if the feed was removed because its channel is gone.
async function announce(feed, values) {
    const guild = client.guilds.cache.get(feed.guildId);
    if (!guild) return true;
    const channel = guild.channels.cache.get(feed.channelId) || await guild.channels.fetch(feed.channelId).catch(() => null);
    if (!channel?.isTextBased?.()) {
        delete feedData.items[feed.guildId]?.[feed.id];
        saveFeeds();
        const log = await getModLogChannel(guild).catch(() => null);
        await log?.send({ embeds: [{ color: 0x95a5a6, description: `🗑️ Removed ${PLATFORM_LABELS[feed.platform]} feed **#${feed.id}** (${escapeMarkdown(feed.name)}): its channel was deleted.` }], allowedMentions: { parse: [] } }).catch(() => {});
        return false;
    }
    const ping = pingFor(guild, feed.pingRoleId);
    const text = fillTemplate(feed.message || DEFAULT_TEMPLATES[feed.platform], values);
    const [first] = splitMessage([ping.text, text].filter(Boolean).join('\n'));
    await channel.send({ content: first, allowedMentions: ping.allowedMentions });
    return true;
}

function noteFailure(feed, err) {
    feed.failures = (feed.failures || 0) + 1;
    // Log the first failure and then every 12th, so a creator's outage doesn't flood the logs
    if (feed.failures === 1 || feed.failures % 12 === 0) console.error(`${feed.platform} feed #${feed.id} (${feed.name}) check failed ${feed.failures}x:`, err.message);
}

async function checkYouTubeFeeds() {
    // Feeds for the same creator in several servers share one download
    const byCreator = new Map();
    for (const feed of allFeeds('youtube')) byCreator.set(feed.sourceId, [...(byCreator.get(feed.sourceId) || []), feed]);
    for (const [sourceId, feeds] of byCreator) {
        let result;
        try {
            result = await fetchYouTubeFeed(sourceId);
        } catch (err) {
            feeds.forEach(feed => noteFailure(feed, err));
            continue;
        }
        for (const feed of feeds) {
            feed.failures = 0;
            if (result.name) feed.name = result.name;
            const seen = new Set(feed.seen || []);
            const fresh = result.videos.filter(v => !seen.has(v.id) && Date.now() - v.published < YOUTUBE_MAX_AGE_MS).reverse().slice(-MAX_POSTS_PER_CHECK);
            // Remember everything in the feed (even old videos), so nothing is announced twice
            feed.seen = [...new Set([...result.videos.map(v => v.id), ...(feed.seen || [])])].slice(0, SEEN_MEMORY);
            saveFeeds();
            for (const video of fresh) {
                try {
                    if (!await announce(feed, { name: escapeMarkdown(feed.name), title: escapeMarkdown(video.title), link: video.link })) break;
                } catch (err) {
                    console.error(`YouTube feed #${feed.id} couldn't post:`, err.message);
                }
            }
        }
    }
}

async function checkTwitchFeeds() {
    if (!twitchConfigured()) return;
    const feeds = allFeeds('twitch');
    const ids = [...new Set(feeds.map(f => f.sourceId))];
    for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100);
        let live;
        try {
            live = (await twitchApi(`streams?${batch.map(id => `user_id=${id}`).join('&')}&first=100`)).data || [];
        } catch (err) {
            feeds.filter(f => batch.includes(f.sourceId)).forEach(feed => noteFailure(feed, err));
            continue;
        }
        const streams = new Map(live.map(s => [s.user_id, s]));
        for (const feed of feeds.filter(f => batch.includes(f.sourceId))) {
            feed.failures = 0;
            const stream = streams.get(feed.sourceId);
            if (!stream || stream.id === feed.lastStreamId) continue;
            feed.lastStreamId = stream.id;
            feed.name = stream.user_name || feed.name;
            saveFeeds();
            try {
                await announce(feed, twitchValues(feed, stream));
            } catch (err) {
                console.error(`Twitch feed #${feed.id} couldn't post:`, err.message);
            }
        }
        saveFeeds();
    }
}

const twitchValues = (feed, stream) => ({
    name: escapeMarkdown(stream.user_name || feed.name),
    title: escapeMarkdown(stream.title || 'Live now'),
    game: escapeMarkdown(stream.game_name || 'something'),
    link: `https://www.twitch.tv/${feed.handle}`
});

// Wraps a check so a slow run can't overlap the next one
function guarded(check, label) {
    let busy = false;
    return async () => {
        if (busy) return;
        busy = true;
        try {
            await check();
        } catch (err) {
            console.error(`${label} feed check error:`, err);
        } finally {
            busy = false;
        }
    };
}

function startFeedLoop() {
    const youtube = guarded(checkYouTubeFeeds, 'YouTube');
    const twitch = guarded(checkTwitchFeeds, 'Twitch');
    youtube();
    twitch();
    setInterval(youtube, YOUTUBE_CHECK_MS);
    setInterval(twitch, TWITCH_CHECK_MS);
}

// --- /feed ---
const withNewLines = (text) => text.replace(/\\n/g, '\n').trim();

// Checks the options every /feed add shares. Returns { channel, pingRoleId, message } or { error }.
function commonOptions(interaction) {
    if (Object.keys(feedData.items[interaction.guildId] || {}).length >= MAX_FEEDS_PER_SERVER) {
        return { error: `📡 This server already has ${MAX_FEEDS_PER_SERVER} feeds. Remove one first with \`/feed remove\`.` };
    }
    const channel = interaction.options.getChannel('post_in') || interaction.channel;
    const me = interaction.guild.members.me;
    if (!channel?.isTextBased?.() || (me && !channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]))) {
        return { error: `❌ I can't post in ${channel ? `<#${channel.id}>` : 'that channel'}. Pick another channel or check my permissions there.` };
    }
    const role = interaction.options.getRole('ping');
    const problem = pingPermissionProblem(interaction, role);
    if (problem) return { error: problem };
    const message = interaction.options.getString('message');
    if (message && !/\{link\}/.test(message)) return { error: '📡 Put `{link}` somewhere in your message so people can click through. You can also use `{name}` and `{title}` (and `{game}` for Twitch).' };
    return { channel, pingRoleId: role?.id || null, message: message ? withNewLines(message) : null };
}

function saveNewFeed(guildId, draft) {
    const id = (feedData.counters[guildId] || 0) + 1;
    feedData.counters[guildId] = id;
    const feed = { id, guildId, failures: 0, createdAt: Date.now(), ...draft };
    (feedData.items[guildId] ||= {})[id] = feed;
    saveFeeds();
    return feed;
}

const sameFeed = (guildId, platform, sourceId, channelId) =>
    Object.values(feedData.items[guildId] || {}).find(f => f.platform === platform && f.sourceId === sourceId && f.channelId === channelId);

const feedSubcommands = {
    async youtube(interaction) {
        const common = commonOptions(interaction);
        if (common.error) return interaction.reply({ content: common.error, flags: EPHEMERAL, allowedMentions: { parse: [] } });
        await interaction.deferReply({ flags: EPHEMERAL });
        const resolved = await resolveYouTubeChannel(interaction.options.getString('creator', true));
        if (resolved.error) return interaction.editReply(resolved.error);
        const existing = sameFeed(interaction.guildId, 'youtube', resolved.id, common.channel.id);
        if (existing) return interaction.editReply(`📺 That channel already has a feed in <#${common.channel.id}> (**#${existing.id}**).`);

        let result;
        try {
            result = await fetchYouTubeFeed(resolved.id);
        } catch (err) {
            return interaction.editReply(`📺 I found the channel but couldn't read its uploads (${err.message}). Try again in a minute.`);
        }
        // Everything already posted counts as seen, so only uploads from now on get announced
        const feed = saveNewFeed(interaction.guildId, {
            platform: 'youtube', sourceId: resolved.id, name: result.name || resolved.id, handle: resolved.id,
            channelId: common.channel.id, pingRoleId: common.pingRoleId, message: common.message,
            seen: result.videos.map(v => v.id).slice(0, SEEN_MEMORY), createdBy: interaction.user.id
        });
        const latest = result.videos[0] ? `\nTheir latest video is **${escapeMarkdown(result.videos[0].title)}**. Try \`/feed test id:${feed.id}\` to see how an announcement looks.` : '';
        return interaction.editReply({ content: `📺 Feed **#${feed.id}**: I'll announce new videos from **${escapeMarkdown(feed.name)}** in <#${common.channel.id}>${common.pingRoleId ? ` and ping <@&${common.pingRoleId}>` : ''}. I check every ${YOUTUBE_CHECK_MS / 60000} minutes.${latest}`, allowedMentions: { parse: [] } });
    },

    async twitch(interaction) {
        if (!twitchConfigured()) {
            return interaction.reply({
                content: '🟣 Twitch feeds need a free Twitch app first:\n1. Go to <https://dev.twitch.tv/console/apps> and register an app (OAuth redirect: `http://localhost`, category: Chat Bot).\n2. Copy its **Client ID**, and make a **Client Secret**.\n3. Add them to the bot\'s environment (on Railway: **Variables**) as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`, then let it redeploy.',
                flags: EPHEMERAL
            });
        }
        const common = commonOptions(interaction);
        if (common.error) return interaction.reply({ content: common.error, flags: EPHEMERAL, allowedMentions: { parse: [] } });
        const login = twitchLogin(interaction.options.getString('streamer', true));
        if (!login) return interaction.reply({ content: '🟣 That doesn\'t look like a Twitch username. Use their name (like `pokimane`) or a twitch.tv link.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });

        let user;
        let live;
        try {
            user = (await twitchApi(`users?login=${encodeURIComponent(login)}`)).data?.[0];
            if (user) live = (await twitchApi(`streams?user_id=${user.id}`)).data?.[0];
        } catch (err) {
            return interaction.editReply(`🟣 Twitch didn't answer (${err.message}). If this keeps happening, check \`TWITCH_CLIENT_ID\` and \`TWITCH_CLIENT_SECRET\`.`);
        }
        if (!user) return interaction.editReply(`🟣 There's no Twitch streamer called **${escapeMarkdown(login)}**.`);
        const existing = sameFeed(interaction.guildId, 'twitch', user.id, common.channel.id);
        if (existing) return interaction.editReply(`🟣 That streamer already has a feed in <#${common.channel.id}> (**#${existing.id}**).`);

        // If they're live right now, this stream counts as already announced
        const feed = saveNewFeed(interaction.guildId, {
            platform: 'twitch', sourceId: user.id, name: user.display_name || user.login, handle: user.login,
            channelId: common.channel.id, pingRoleId: common.pingRoleId, message: common.message,
            lastStreamId: live?.id || null, createdBy: interaction.user.id
        });
        const liveNote = live ? ' They\'re live right now, so I\'ll start with their next stream.' : '';
        return interaction.editReply({ content: `🟣 Feed **#${feed.id}**: I'll announce when **${escapeMarkdown(feed.name)}** goes live, in <#${common.channel.id}>${common.pingRoleId ? ` and ping <@&${common.pingRoleId}>` : ''}. I check every ${TWITCH_CHECK_MS / 60000} minutes.${liveNote}\nTry \`/feed test id:${feed.id}\` to see how an announcement looks.`, allowedMentions: { parse: [] } });
    },

    async list(interaction) {
        const feeds = Object.values(feedData.items[interaction.guildId] || {});
        if (!feeds.length) return interaction.reply({ content: '📡 No feeds yet. Add one with `/feed youtube` or `/feed twitch`.', flags: EPHEMERAL });
        const lines = feeds.map(f => `**#${f.id}** ${PLATFORM_LABELS[f.platform]} · **${escapeMarkdown(f.name)}** → <#${f.channelId}>${f.pingRoleId ? ` · pings <@&${f.pingRoleId}>` : ''}${f.message ? ' · custom message' : ''}${f.failures ? ` · ⚠️ last ${f.failures} check${f.failures === 1 ? '' : 's'} failed` : ''}`);
        if (feeds.some(f => f.platform === 'twitch') && !twitchConfigured()) lines.push('\n⚠️ Twitch feeds are paused: `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` aren\'t set.');
        return interaction.reply({ content: `📡 **Feeds** (${feeds.length})\n${lines.join('\n')}`.slice(0, 2000), flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    async remove(interaction) {
        const feed = feedData.items[interaction.guildId]?.[interaction.options.getInteger('id', true)];
        if (!feed) return interaction.reply({ content: '❌ There\'s no feed with that number. Check `/feed list`.', flags: EPHEMERAL });
        delete feedData.items[interaction.guildId][feed.id];
        saveFeeds();
        return interaction.reply({ content: `🗑️ Removed feed **#${feed.id}** (${PLATFORM_LABELS[feed.platform]} · ${escapeMarkdown(feed.name)}).`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    },

    // Posts a sample announcement in the feed's channel (no ping), so staff can check the message
    async test(interaction) {
        const feed = feedData.items[interaction.guildId]?.[interaction.options.getInteger('id', true)];
        if (!feed) return interaction.reply({ content: '❌ There\'s no feed with that number. Check `/feed list`.', flags: EPHEMERAL });
        await interaction.deferReply({ flags: EPHEMERAL });
        let values;
        try {
            if (feed.platform === 'youtube') {
                const video = (await fetchYouTubeFeed(feed.sourceId)).videos[0];
                if (!video) return interaction.editReply('📺 That channel has no videos to show yet.');
                values = { name: escapeMarkdown(feed.name), title: escapeMarkdown(video.title), link: video.link };
            } else {
                if (!twitchConfigured()) return interaction.editReply('🟣 Twitch isn\'t set up (`TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` are missing).');
                const stream = (await twitchApi(`streams?user_id=${feed.sourceId}`)).data?.[0];
                values = twitchValues(feed, stream || { user_name: feed.name, title: 'Example stream title', game_name: 'Just Chatting' });
            }
        } catch (err) {
            return interaction.editReply(`⚠️ I couldn't reach ${feed.platform === 'youtube' ? 'YouTube' : 'Twitch'} (${err.message}).`);
        }
        const channel = interaction.guild.channels.cache.get(feed.channelId);
        if (!channel) return interaction.editReply('❌ That feed\'s channel is gone. Remove it with `/feed remove`.');
        const text = fillTemplate(feed.message || DEFAULT_TEMPLATES[feed.platform], values);
        await channel.send({ content: splitMessage(`🧪 *Test post for feed #${feed.id}* (the real one${feed.pingRoleId ? ` pings <@&${feed.pingRoleId}>` : ' looks the same'})\n${text}`)[0], allowedMentions: { parse: [] } });
        return interaction.editReply(`✅ Posted a test announcement in <#${feed.channelId}>.`);
    }
};

module.exports = {
    feedSubcommands,
    fetchYouTubeFeed,
    resolveYouTubeChannel,
    startFeedLoop,
    twitchLogin,
    checkTwitchFeeds,
    checkYouTubeFeeds
};
