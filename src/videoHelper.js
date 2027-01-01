// Videos on the family website (trilicit.live) that play everywhere.
//
// iPhones can film in a format (HEVC, often in HDR) that many computers and some Android phones can't play in the
// browser. The website has no video tools of its own, so Kaleia does the work here: once a minute she asks the site if a
// video is waiting, fetches it, makes a copy that plays everywhere (H.264, up to 1080p, normal colors) with ffmpeg, and
// sends it back. One at a time, and the copies on this side are deleted right after. The site keeps the original, and it
// never hands out password-protected files or anything sent in private chats.
//
// It uses the same token as the rest of the family site bridge. Railway Variables:
//   FAMILY_SITE_TOKEN   (already set for the photo feed) turns this on
//   FAMILY_SITE_URL     optional, default https://trilicit.live
//   SITE_VIDEOS         optional: set to off to stop making copies
//   FFMPEG_PATH         optional: use this ffmpeg instead of the one that comes with the ffmpeg-static package
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

// ----------------------------------------------------
// ⚙️ SETTINGS
// ----------------------------------------------------
const CHECK_MS = 60 * 1000;            // how often to ask when nothing is waiting
const NOT_THERE_MS = 30 * 60 * 1000;   // the site is older than this feature, or refused: ask again much later
const PIECE_BYTES = 8 * 1024 * 1024;   // the copy goes back in pieces this big, so no proxy on the way turns it down
const MAX_MINUTES = 4 * 60;            // give up on one video after this long
const LONG_SIDE = 1920;                // 1080p
const MIN_MEMORY_MB = 900;             // with less than this, converting could take the whole bot down: don't

const settings = () => ({
    url: String(process.env.FAMILY_SITE_URL || 'https://trilicit.live').replace(/\/+$/, ''),
    token: String(process.env.FAMILY_SITE_TOKEN || '').trim(),
    on: String(process.env.SITE_VIDEOS || '').trim().toLowerCase() !== 'off'
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clip = (t, n) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

// ----------------------------------------------------
// 🔧 FFMPEG
// ----------------------------------------------------
// Runs a program and resolves with { code, err } (the last part of what it printed as errors).
function run(cmd, args, { timeoutMs = 0, gentle = false } = {}) {
    return new Promise((resolve) => {
        let err = '';
        let child;
        try { child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { return resolve({ code: -1, err: e.message }); }
        if (gentle && child.pid) {
            // Kaleia's own work goes first, and if memory ever runs out, this is what gets stopped, not her.
            try { os.setPriority(child.pid, 10); } catch { /* not allowed here */ }
            try { fs.writeFileSync(`/proc/${child.pid}/oom_score_adj`, '1000'); } catch { /* not Linux */ }
        }
        const timer = timeoutMs ? setTimeout(() => { err += '\nit took too long'; child.kill('SIGKILL'); }, timeoutMs) : null;
        child.stderr.on('data', (d) => { err = (err + d).slice(-6000); });
        child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, err: e.message }); });
        child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, err }); });
    });
}

const works = async (cmd) => (await run(cmd, ['-hide_banner', '-version'], { timeoutMs: 20000 })).code === 0;
let ffmpeg = null; // the one to use, or '' when there is none
async function findFfmpeg() {
    if (ffmpeg !== null) return ffmpeg;
    let bundled = '';
    try { bundled = require('ffmpeg-static') || ''; } catch { /* the package isn't installed */ }
    for (const cmd of [process.env.FFMPEG_PATH, bundled, 'ffmpeg'].filter(Boolean)) {
        if (await works(cmd)) { ffmpeg = cmd; return ffmpeg; }
    }
    // The package downloads ffmpeg when it's installed. If that step was skipped, do it now.
    if (bundled) {
        try {
            await run(process.execPath, [path.join(path.dirname(require.resolve('ffmpeg-static')), 'install.js')], { timeoutMs: 5 * 60 * 1000 });
            if (await works(bundled)) { ffmpeg = bundled; return ffmpeg; }
        } catch { /* not today */ }
    }
    ffmpeg = '';
    return ffmpeg;
}

// How much memory this container may use, in MB (Infinity when there's no limit).
function memoryLimitMb() {
    for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
        try {
            const v = Number(fs.readFileSync(f, 'utf8').trim());
            if (v > 0 && v < 2 ** 50) return v / 1024 / 1024;
        } catch { /* try the next one */ }
    }
    return Infinity;
}

// What the video is filmed in: HDR comes in two kinds, and both look washed out if they aren't turned into normal colors.
async function hdrKind(cmd, input) {
    const { err } = await run(cmd, ['-hide_banner', '-protocol_whitelist', 'file', '-i', input], { timeoutMs: 60000 });
    const line = err.split('\n').find((l) => /Stream #.*Video:/.test(l)) || '';
    return line.includes('arib-std-b67') ? 'hlg' : line.includes('smpte2084') ? 'pq' : '';
}

// Makes the copy. Turned the right way up, at most 1080p and 60 pictures a second, in normal colors, with stereo sound,
// and without the details phones write inside (place, phone, date).
async function convert(cmd, input, output, { threads = 2 } = {}) {
    const size = `scale=w='if(gte(iw,ih),min(${LONG_SIDE},iw),-2)':h='if(gte(iw,ih),-2,min(${LONG_SIDE},ih))':flags=bicubic`;
    const even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    const hdr = await hdrKind(cmd, input);
    const normalColors = `zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.6:desat=0:peak=${hdr === 'pq' ? 10 : 4.9},zscale=t=bt709:m=bt709:r=tv`;
    const args = (filters) => ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-threads', String(threads), '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', [size, even, ...filters, 'format=yuv420p'].join(','), '-fpsmax', '60',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', '8M', '-bufsize', '16M', '-profile:v', 'high', '-threads', String(threads),
        ...(hdr ? ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'] : []),
        '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', '+faststart', output];
    const opts = { timeoutMs: MAX_MINUTES * 60 * 1000, gentle: true };
    let r = await run(cmd, args(hdr ? [normalColors] : []), opts);
    // An ffmpeg without the color tools, or odd color notes in the file: better a slightly flat picture than none.
    if (r.code !== 0 && hdr) r = await run(cmd, args([]), opts);
    if (r.code !== 0 || !fs.existsSync(output) || !fs.statSync(output).size) throw new Error(r.err.trim().split('\n').pop() || `ffmpeg stopped (${r.code})`);
}

// ----------------------------------------------------
// 🌐 TALKING TO THE SITE
// ----------------------------------------------------
async function siteFetch(p, { method = 'GET', json = null, raw = null, timeout = 30000 } = {}) {
    const s = settings();
    return fetch(`${s.url}${p}`, {
        method,
        headers: { Authorization: `Bearer ${s.token}`, 'User-Agent': 'KaleiaBot site videos', ...(json ? { 'Content-Type': 'application/json' } : raw ? { 'Content-Type': 'application/octet-stream' } : {}) },
        body: json ? JSON.stringify(json) : raw || undefined,
        signal: AbortSignal.timeout(timeout)
    });
}

async function download(video, file) {
    const res = await siteFetch(`/api/bot/video/${video.id}`, { timeout: 60 * 60 * 1000 });
    if (!res.ok || !res.body) throw new Error(`the site answered ${res.status} for the video`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
    const got = fs.statSync(file).size;
    if (got !== video.size) throw new Error(`only ${got} of ${video.size} bytes of the video arrived`);
}

async function upload(video, file) {
    const size = fs.statSync(file).size;
    const of = Math.max(1, Math.ceil(size / PIECE_BYTES));
    const fd = fs.openSync(file, 'r');
    try {
        let restarts = 0;
        for (let n = 0; n < of; n++) {
            const buf = Buffer.alloc(Math.min(PIECE_BYTES, size - n * PIECE_BYTES));
            fs.readSync(fd, buf, 0, buf.length, n * PIECE_BYTES);
            let res = null;
            for (let i = 0; i < 4; i++) {
                res = await siteFetch(`/api/bot/video/${video.id}/piece?n=${n}&of=${of}`, { method: 'POST', raw: buf, timeout: 5 * 60 * 1000 }).catch((err) => { console.error('Site videos: a piece did not get through:', err.message); return null; });
                if (res && res.status < 500) break;
                await sleep(3000 * (i + 1));
            }
            if (res?.status === 409 && restarts < 2) { restarts += 1; n = -1; continue; } // the site lost its place (a restart): from the top
            if (!res?.ok) { const d = await res?.json().catch(() => ({})); throw new Error(d?.error || `the site answered ${res ? res.status : 'nothing'} for the copy`); }
        }
    } finally { fs.closeSync(fd); }
}

// ----------------------------------------------------
// 🎞️ ONE VIDEO AT A TIME
// ----------------------------------------------------
// Returns 'done', 'failed', 'idle' (nothing waiting) or 'later' (the site doesn't do this, or can't be reached).
async function makeOne(cmd, { threads = 2 } = {}) {
    const res = await siteFetch('/api/bot/video/next');
    if (!res.ok) return 'later';
    const data = await res.json().catch(() => null);
    if (!data || !('video' in data)) return 'later';
    const video = data.video;
    if (!video) return 'idle';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaleia-video-'));
    // Tells the site she's still at it, so nobody else's turn comes up halfway.
    const beat = setInterval(() => siteFetch(`/api/bot/video/${video.id}/alive`, { method: 'POST', json: {} }).catch(() => {}), 3 * 60 * 1000);
    const started = Date.now();
    try {
        const input = path.join(dir, 'in.mov');
        const output = path.join(dir, 'out.mp4');
        const disk = fs.statfsSync(dir);
        if (disk.bavail * disk.bsize < video.size * 2 + 200 * 1024 * 1024) throw new Error('there is not enough free space here for it');
        await download(video, input);
        await convert(cmd, input, output, { threads });
        fs.rmSync(input, { force: true });
        await upload(video, output);
        console.log(`🎞️ Site videos: made a copy of video ${video.id} that plays everywhere (${Math.round(video.seconds || 0)} s of video in ${Math.round((Date.now() - started) / 1000)} s).`);
        return 'done';
    } catch (err) {
        console.error(`Site videos: video ${video.id} did not work out:`, err.message);
        await siteFetch(`/api/bot/video/${video.id}/failed`, { method: 'POST', json: { error: clip(err.message, 250) } }).catch(() => {});
        return 'failed';
    } finally {
        clearInterval(beat);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

const videosOn = () => { const s = settings(); return s.on && s.token.length >= 24; };

let started = false;
async function startVideoHelper() {
    if (started || !videosOn()) return;
    started = true;
    const memory = memoryLimitMb();
    if (memory < MIN_MEMORY_MB) { console.log(`🎞️ Site videos: this service only has ${Math.round(memory)} MB of memory, which is too little to convert videos safely, so I'll leave them alone.`); return; }
    const cmd = await findFfmpeg();
    if (!cmd) { console.log('🎞️ Site videos: there is no ffmpeg here, so iPhone videos on the site won\'t get copies.'); return; }
    console.log(`🎞️ Site videos: ready to make copies that play everywhere for ${settings().url}`);
    const threads = memory < 1600 ? 1 : 2;
    for (;;) {
        let r = 'later';
        try { r = await makeOne(cmd, { threads }); } catch (err) { r = 'idle'; console.error('Site videos: could not ask the site:', err.message); }
        await sleep(r === 'done' ? 1000 : r === 'later' ? NOT_THERE_MS : CHECK_MS);
    }
}

module.exports = { startVideoHelper, _test: { convert, findFfmpeg, makeOne, memoryLimitMb } };
