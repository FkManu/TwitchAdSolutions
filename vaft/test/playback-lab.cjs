const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium, firefox, webkit } = require(process.env.VAFT_LAB_PLAYWRIGHT || 'playwright');

const qualities = new Map([
    [160, { width: 284, height: 160, fps: 30, bitrate: 250000 }],
    [360, { width: 640, height: 360, fps: 30, bitrate: 800000 }],
    [480, { width: 854, height: 480, fps: 30, bitrate: 1400000 }],
    [720, { width: 1280, height: 720, fps: 60, bitrate: 2600000 }],
    [1080, { width: 1920, height: 1080, fps: 60, bitrate: 4500000 }]
]);
const output = resolve(process.env.VAFT_LAB_OUTPUT || join(tmpdir(), 'vaft-playback-lab'));
const requested = (process.env.VAFT_LAB_QUALITIES || '360,1080').split(',').map(Number);
const enabled = new Set((process.env.VAFT_LAB_ENGINES || 'chromium,firefox,webkit').split(','));
const modes = new Set((process.env.VAFT_LAB_MODES || 'matching,limited,steady,allads,unavailable,standby').split(','));
const ffmpeg = process.env.VAFT_LAB_FFMPEG || 'ffmpeg';
const sources = ['vaft-ublock-origin.js', 'vaft.user.js'];
const origin = 'https://www.twitch.tv';
const pageUrl = `${origin}/fixture`;
const masterUrl = `${origin}/api/channel/hls/fixture.m3u8?lab=1`;
const nativeUrl = `${origin}/lab/native.m3u8`;
const blockedUrl = `${origin}/lab/backup-wait.m3u8`;
const backupUrl = `${origin}/lab/backup.m3u8`;
const playerCode = readFileSync(join(__dirname, 'playback-lab-player.js'), 'utf8');
const resultFile = join(output, 'results.ndjson');
const duration = 24;

function prepareTrack(name, input) {
    const directory = join(output, 'media', name);
    mkdirSync(directory, { recursive: true });
    if (existsSync(join(directory, 'init.mp4')) && existsSync(join(directory, `${duration - 1}.m4s`))) return directory;
    const result = spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...input, '-t', String(duration),
        '-f', 'hls', '-hls_time', '1', '-hls_segment_type', 'fmp4', '-hls_playlist_type', 'vod',
        '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', '%d.m4s', 'generated.m3u8'
    ], { cwd: directory, encoding: 'utf8', windowsHide: true });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr);
    return directory;
}

function mediaPlaylist(height, slots, advert = false, segmentTitle = 'live') {
    const entries = slots.map(slot => `#EXTINF:1,${segmentTitle}\n${origin}/lab/video/${height}/${slot}.m4s\n`);
    const start = '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:' + slots[0] + '\n';
    const time = new Date(Date.UTC(2026, 0, 1, 0, 0, slots[0])).toISOString();
    return `${start}#EXT-X-PROGRAM-DATE-TIME:${time}\n${entries.join('')}${advert ? '#EXT-X-DATERANGE:ID="stitched-ad-lab",CLASS="MIDROLL"\n' : ''}`;
}

function masterPlaylist(url, format) {
    return `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=${format.bitrate},RESOLUTION=${format.width}x${format.height},FRAME-RATE=${format.fps},CODECS="${format.codec}"\n${url}\n`;
}

function workerFixture() {
    self.addEventListener('message', async ({ data }) => {
        try {
            if (data.seed) {
                Object.assign(self.StreamInfos.fixture.BackupEncodingsM3U8Cache, data.seed);
                self.BackupPlayerTypes = data.profiles;
                self.PreferLowQualityBackup = false;

                self.postMessage({ id: data.id, result: true });
                return;
            }
            const response = await fetch(data.url);
            if (data.binary) {
                if (!response.ok) throw new Error(`Synthetic segment HTTP ${response.status}`);
                const result = await response.arrayBuffer();
                self.postMessage({ id: data.id, result }, [result]);
                return;
            }
            self.postMessage({ id: data.id, result: await response.text() });
        } catch (error) {
            self.postMessage({ id: data.id, error: error.message });
        }
    });
}

function connectWorker(code) {
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const waiting = new Map();
    let id = 0;
    worker.addEventListener('message', ({ data }) => {
        const request = waiting.get(data.id);
        if (!request) return;
        waiting.delete(data.id);
        if (data.error) request.reject(new Error(data.error));
        else request.resolve(data.result);
    });
    window.askVaft = data => new Promise((resolve, reject) => {
        waiting.set(++id, { resolve, reject });
        worker.postMessage({ ...data, id });
    });
}

async function bounded(promise, operation) {
    const timeout = AbortSignal.timeout(15000);
    const expiration = new Promise((_, reject) => {
        timeout.addEventListener('abort', () => reject(new Error(`Timeout while running ${operation}`)), { once: true });
    });
    return Promise.race([promise, expiration]);
}

function log(row) {
    const line = JSON.stringify(row);
    appendFileSync(resultFile, `${line}\n`);
    console.log(line);
}

async function runCase(browser, engine, file, height, mode) {
    if (!modes.has(mode)) return;
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const messages = [];
    try {
        let script = readFileSync(join(process.env.VAFT_SOURCES || join(__dirname, '..'), file), 'utf8');
        if (file === 'vaft-ublock-origin.js') script = script.slice(script.indexOf('\n') + 1);
        await context.addInitScript({ content: script });
        const page = await context.newPage();
        page.on('pageerror', err => messages.push(err.message));
        page.on('console', message => {
            if (/^(\[AD DEBUG\]|\[VAFT\]|Finished blocking ads|Blocking (midroll )?ads|Keeping original playback during|Reloading Twitch player)/.test(message.text())) messages.push(message.text());
        });
        if (engine !== 'firefox' && engine !== 'webkit' && mode === 'limited') {
            const session = await context.newCDPSession(page);
            await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        }
        const current = qualities.get(height);
        const backupHeight = mode === 'limited' ? 360 : height;
        const reserve = qualities.get(backupHeight);
        const waiting = mode === 'allads' || mode === 'unavailable';
        const advert = mediaPlaylist(height, [3, 4, 5], true, 'ad').replaceAll('/lab/video/', '/lab/advert/');
        let backupRequests = 0, pageRequests = 0, adRequests = 0;
        const available = mediaPlaylist(backupHeight, [3, 4, 5]);
        const liveSlots = Array.from({ length: duration - 5 }, (_, i) => i + 5);
        const live = mediaPlaylist(height, liveSlots);
        let nativePoll = 0, failoverMs = null;
        let assetRequest = 0;
        await context.route(/^https?:\/\//, async route => {
            const url = route.request().url();
            if (url === pageUrl) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div><video muted playsinline></video>' });
            if (url === masterUrl) return route.fulfill({ body: masterPlaylist(nativeUrl, current) });
            if (url === nativeUrl) {
                const poll = nativePoll++;
                if (poll < (waiting ? 7 : mode === 'standby' ? 3 : 1)) return route.fulfill({ body: advert });
                return route.fulfill({ body: live });
            }
            if (url.includes('/lab/advert/')) {
                adRequests++;
                return route.abort();
            }
            if (url.startsWith('https://gql.twitch.tv/')) {
                pageRequests++;
                return route.fulfill({ status: 403, body: '' });
            }
            if (url === blockedUrl || url === backupUrl) {
                backupRequests++;
                if (waiting) return route.fulfill(mode === 'allads' ? { body: advert } : { status: 503, body: '' });
            }
            if (url === blockedUrl) {
                if (mode === 'standby') return route.fulfill({ body: nativePoll === 3 ? advert : available });
                if (mode === 'steady') return route.fulfill({ body: available });
                if (mode === 'matching') return route.fulfill({ body: available.replace('SEQUENCE:3','SEQUENCE:150') });
                await delay(3200);
                return route.abort('timedout').catch(() => {});
            }
            if (url === backupUrl + '?other') { backupRequests++; return route.fulfill({body: advert}); }
            if (url === backupUrl) {
                await delay(mode === 'limited' ? 170 : 70);
                return route.fulfill({ body: available });
            }
            const asset = new URL(url).pathname.match(/^\/lab\/(audio|video\/\d+)\/(init\.mp4|\d+\.m4s)$/);
            if (asset && url.startsWith(origin + '/')) {
                const bytes = readFileSync(join(output, 'media', asset[1], asset[2]));
                const sample = assetRequest++ % 5;
                const rate = mode === 'limited' ? [5000000, 4200000, 7100000, 5400000, 4800000][sample] : 16000000;
                const jitter = [15, 65, 20, 45, 80][sample];
                await delay(jitter + Math.ceil(bytes.length * 8000 / rate));
                return route.fulfill({ contentType: 'application/octet-stream', body: bytes }).catch(() => {});
            }
            return route.abort();
        });
        await page.goto(pageUrl, { timeout: 8000 });
        await page.evaluate(playerCode);
        const codec = `video/mp4; codecs="${current.codec}"`;
        if (!(await page.evaluate(codec => window.playbackLab.supports(codec), codec))) {
            log({ engine, file, height, mode, status: 'unsupported', codec });
            return;
        }
        await page.evaluate(connectWorker, `(${workerFixture.toString()})();`);
        const ask = data => bounded(page.evaluate(data => window.askVaft(data), data), 'playlist poll');
        await ask({ url: masterUrl });
        const seed = { embed: masterPlaylist(blockedUrl, current), popout: masterPlaylist(backupUrl, reserve) };
        if (mode === 'standby') seed.dashboard = masterPlaylist(backupUrl + '?other', reserve);
        await ask({ seed, profiles: Object.keys(seed) });
        const videoBase = `/lab/video/${height}`;
        await bounded(page.evaluate(({ videoBase, codec, duration }) => window.playbackLab.prepare(videoBase, codec, duration), { videoBase, codec, duration }), 'initial playback');
        const enteredAt = performance.now();
        const selected = await ask({ url: nativeUrl });
        const selectionMs = Math.round(performance.now() - enteredAt);
        if (mode === 'standby') {
            assert.equal(await ask({url:nativeUrl}),available);
            await delay(240);
            const failAt = performance.now();
            assert.equal(await ask({url:nativeUrl}),available);
            failoverMs = Math.round(performance.now()-failAt);
            assert.ok(failoverMs < 400);
            assert.equal(backupRequests,5);
            assert.equal(pageRequests,0);
            assert.equal(adRequests,0);
        }
        let entry;
        if (waiting) {
            assert.match(selected, /\/lab\/advert\//);
            for (let i=1; i<7; i++) {
                await delay(400);
                const poll = await ask({ url: nativeUrl });
                assert.match(poll, /\/lab\/advert\//);
                const header = await bounded(page.evaluate(async url => {
                    const bytes = await window.askVaft({url, binary: true});
                    return String.fromCharCode(...new Uint8Array(bytes, 4, 4));
                }, origin + '/lab/advert/' + height + '/3.m4s'), 'filtered media');
                assert.equal(header, 'ftyp');
            }
            assert.equal(adRequests, 0);
            assert.ok(backupRequests <= 4 && pageRequests <= 2);
            assert.equal((await page.evaluate(() => window.playbackLab.position())).reloads, 0);
            entry = { blocked: true };
        } else {
            assert.equal(selected, available);
            entry = await bounded(page.evaluate(text => window.playbackLab.enter(text), selected), 'ad entry playback');
        }
        const start = await page.evaluate(({ videoBase, codec, liveSlots, mode }) => window.playbackLab.beforeEnd(videoBase, codec, liveSlots, mode),
            { videoBase, codec, liveSlots, mode });
        for (let poll = 0; poll < 3; poll++) assert.equal(await ask({ url: nativeUrl }), live);
        await delay(100);
        const playback = await bounded(page.evaluate(mode => window.playbackLab.finish(mode), mode), 'post-ad playback');
        const firstFrameMs = playback.firstLiveFrameAt === null ? null : Math.round(playback.firstLiveFrameAt - start);
        const verdict = { engine, file, height, mode, backupHeight, selectionMs, backupRequests, pageRequests, adRequests, entry, firstFrameMs, ...playback, failoverMs, logs: messages };
        const coversPlayback = ([start, end]) => start <= playback.start && end >= playback.end;
        const shownFrames = Math.max(playback.frames, playback.decodedFrames - playback.droppedFrames);
        const continuous = playback.advancedSeconds >= playback.watchMs / 1000 - 0.45 && shownFrames >= 60 &&
            playback.waits === 0 && playback.stalls === 0 && playback.frameRepeats === 0 &&
            playback.audio.some(coversPlayback) && playback.video.some(coversPlayback);
        const expected = waiting ? messages.some(m=>m.includes('Search suspended')) : mode === 'steady' || messages.some(m => m.includes(
            mode === 'matching' ? 'Backup sequence mismatch' : mode === 'standby' ? 'Using verified standby' : 'Faster cached playlist'));
        const passed = expected && selectionMs < (mode === 'limited' ? 900 : 2000) && (waiting || entry.height === backupHeight) &&
            playback.reloads === 1 && firstFrameMs !== null && firstFrameMs >= 0 && firstFrameMs < 3000 &&
            playback.height === height && playback.advancedSeconds <= playback.watchMs / 1000 + 0.9 && continuous;
        log({ ...verdict, status: passed ? 'passed' : 'failed' });
        if (!passed) process.exitCode = 1;
    } catch (error) {
        log({ engine, file, height, mode, status: 'failed', error: error.message, logs: messages });
        process.exitCode = 1;
    } finally {
        await context.close();
    }
}

async function runEngine(name, engine, settings) {
    if (name === 'opera' && !settings.executablePath) throw new Error('Set VAFT_LAB_OPERA');
    const browser = await engine.launch({ headless: true, ...settings });
    try {
        for (const file of sources) {
            for (const height of requested) await runCase(browser, name, file, height, 'matching');
            if (requested.includes(360)) {
                for (const mode of ['steady', 'allads', 'unavailable', 'standby']) await runCase(browser, name, file, 360, mode);
            }
            if (requested.includes(360) && requested.includes(1080)) await runCase(browser, name, file, 1080, 'limited');
        }
    } finally {
        await browser.close();
    }
}

async function main() {
    mkdirSync(output, { recursive: true });
    writeFileSync(resultFile, '');
    prepareTrack('audio', ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:a', 'aac', '-b:a', '96k']);
    for (const height of new Set([...requested, 360])) {
        const quality = qualities.get(height);
        if (!quality) throw new Error(`Unknown quality ${height}`);
        const directory = prepareTrack(`video/${height}`, [
            '-f', 'lavfi', '-i', `testsrc2=size=${quality.width}x${height}:rate=${quality.fps}`,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'baseline', '-level:v', '4.2',
            '-pix_fmt', 'yuv420p', '-g', String(quality.fps), '-sc_threshold', '0', '-threads', '2', '-b:v', String(quality.bitrate)
        ]);
        const init = readFileSync(join(directory, 'init.mp4'));
        const config = init.indexOf('avcC');
        assert.ok(config >= 0);
        quality.codec = `avc1.${init.subarray(config + 5, config + 8).toString('hex')}`;
    }
    const engines = [
        ['chromium', chromium, { executablePath: process.env.VAFT_LAB_EDGE, chromiumSandbox: true }],
        ['chrome', chromium, { executablePath: chromium.executablePath(), chromiumSandbox: true }],
        ['opera', chromium, { executablePath: process.env.VAFT_LAB_OPERA, chromiumSandbox: true }],
        ['firefox', firefox, {}],
        ['webkit', webkit, {}]
    ];
    await Promise.all(engines.filter(([name]) => enabled.has(name)).map(async ([name, engine, settings]) => {
        try {
            await runEngine(name, engine, settings);
        } catch (error) {
            log({ engine: name, status: 'failed', error: error.message });
            process.exitCode = 1;
        }
    }));
    console.log(`Results saved in ${resultFile}`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
