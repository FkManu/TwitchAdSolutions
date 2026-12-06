const assert = require('node:assert/strict');
const { once } = require('node:events');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const resourceHeader = 'twitch-videoad.js text/javascript';
const origin = 'https://media.example.test';
const mediaUrl = `${origin}/variant.m3u8`;
const legacyMasterUrl = `${origin}/api/channel/hls/fixture.m3u8?fixture=1`;
const v2MasterUrl = `${origin}/api/v2/channel/hls/fixture.m3u8?fixture=1`;
const legacyTime = '#EXT-X-TWITCH-INFO:SERVER-TIME="1600.25"';
const avcVariant = `#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.4d401e"\n${mediaUrl}`;
const unknownCodecVariant = `#EXT-X-STREAM-INF:BANDWIDTH=450000,RESOLUTION=320x180\n${origin}/unknown.m3u8`;
const hevcVariant = `#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="hvc1.1.6.L90.B0"\n${origin}/hevc.m3u8`;
const mediaPlaylist = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,live\nsegment.ts\n';
const adPlaylist = `${mediaPlaylist}#EXT-X-DATERANGE:ID="stitched-fixture",CLASS="MIDROLL"\n`;

function variant(name, resolution, frameRate, bandwidth = 5000000, codec = 'avc1.4d401e') {
    return { url: `${origin}/${name}.m3u8`, resolution, frameRate, bandwidth, codec };
}

function masterPlaylist(...variants) {
    const entries = variants.map(({ url, resolution, frameRate, bandwidth, codec }) =>
        `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${resolution},FRAME-RATE=${frameRate},CODECS="${codec}"\n${url}\n`
    );
    return `#EXTM3U\n${legacyTime}\n${entries.join('')}`;
}

function mediaWindow(sequence, startSecond, label) {
    const date = new Date(Date.UTC(2026, 0, 1, 12, 0, startSecond)).toISOString();
    const segments = [0, 2, 4].map(offset => `#EXTINF:2,live\n${label}-${startSecond + offset}.ts\n`);
    return `#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n#EXT-X-PROGRAM-DATE-TIME:${date}\n${segments.join('')}`;
}

const live1080 = variant('live-1080', '1920x1080', 60);
const low = variant('low', '640x360', 30);
const best = variant('high', '1920x1080', 60);
const hd = variant('hd', '1280x720', 60);
const alternateHd = variant('alternate-hd', '1280x720', 60, 4500000);
const incompatible = variant('hevc-720', '1280x720', 60, 8000000, 'hvc1.1.6.L90.B0');
const aboveTarget = variant('above-target', '2560x1440', 60);
const aboveFrameRate = variant('above-fps', '1280x720', 120);
const lowFrameRate = variant('low-fps', '1280x720', 30);

function loadWorker(filename, networkFetch) {
    let source = readFileSync(join(__dirname, '..', filename), 'utf8');
    if (filename === 'vaft-ublock-origin.js') {
        const newline = source.indexOf('\n');
        assert.equal(source.slice(0, newline).trimEnd(), resourceHeader);
        source = source.slice(newline + 1);
        assert.ok(source.trimEnd().split(/\r?\n/).every(line => line.trim()), 'uBlock Origin ends each custom resource at a blank line');
    }

    const warnings = [];
    const logs = [];
    const pageTimers = [];
    const visibility = { hidden: false };
    const windowEvents = new EventTarget();
    const documentEvents = new EventTarget();
    const logger = { log(message) { logs.push(message); }, warn(message) { warnings.push(message); } };
    const page = {
        AbortController,
        console: logger,
        document: {
            location: { hostname: 'www.twitch.tv' },
            readyState: 'loading',
            get hidden() { return visibility.hidden; },
            addEventListener(...args) { documentEvents.addEventListener(...args); },
            querySelector() { return null; }
        },
        setTimeout(callback) { pageTimers.push(callback); },
        addEventListener(...args) { windowEvents.addEventListener(...args); },
        fetch: networkFetch,
        Blob: class {
            constructor(parts) { this.source = parts.join(''); }
        },
        URL: class extends URL {
            static createObjectURL(blob) { return blob.source; }
        },
        Worker: class {
            constructor(source) {
                this.source = source;
                this.messageHandlers = [];
            }
            addEventListener(type, listener) {
                if (type === 'message') this.messageHandlers.push(listener);
            }
            postMessage() {}
        }
    };
    page.window = page;
    runInNewContext(source, page, { filename, timeout: 1000 });

    const worker = {
        URL,
        Response,
        AbortController,
        setTimeout,
        clearTimeout,
        console: logger,
        fetch: networkFetch,
        addEventListener() {},
        XMLHttpRequest: class {
            open(method, url) {
                assert.equal(method, 'GET');
                assert.equal(url, 'blob:https://www.twitch.tv/test-worker');
            }
            overrideMimeType() {}
            send() { this.responseText = ''; }
        }
    };
    worker.self = worker;
    const playbackWorker = new page.Worker('blob:https://www.twitch.tv/test-worker');
    runInNewContext(playbackWorker.source, worker, { filename: `${filename}:worker`, timeout: 1000 });
    function emitWorkerMessage(data) {
        for (const listener of playbackWorker.messageHandlers) listener({ data });
    }
    return { page, worker, warnings, logs, emitWorkerMessage, pageTimers, visibility, windowEvents, documentEvents };
}

function loadBufferingMonitor(filename) {
    const { page, pageTimers, visibility, logs, emitWorkerMessage, windowEvents, documentEvents } = loadWorker(filename, async () => { throw new Error('unexpected network request'); });
    const state = { position: 341.479613, bufferedPosition: 361.344008, path: `${origin}/fixture.m3u8` };
    const calls = [];
    const player = {
        core: { state },
        paused: false,
        isPaused() { return this.paused; },
        getHTMLVideoElement() { return { ended: false }; },
        getState() { return 'Playing'; },
        getBufferDuration() { return state.bufferedPosition - state.position; },
        pause() { calls.push('pause'); },
        play() { calls.push('play'); }
    };
    const component = {
        props: { mediaPlayerInstance: player, content: { type: 'live' } },
        setPlayerActive() {},
        setInitialPlaybackSettings() {},
        setSrc() { calls.push('reload'); }
    };
    const root = { __reactContainerFixture: { stateNode: component } };
    page.document.querySelector = selector => selector === '#root' ? root : null;
    let now = 20000;
    page.Date = class extends Date { static now() { return now; } };
    function tick(count, advance = 0) {
        for (let i = 0; i < count; i++) {
            now += 600;
            state.position += advance;
            pageTimers.shift()();
        }
    }
    return { page, state, player, calls, logs, visibility, tick, emitWorkerMessage, windowEvents, documentEvents, pageTimers };
}

async function runQualityFixture(filename, { live = live1080, players, reading, chosen, profile, reason = 'matched-quality' }) {
    const requests = [];
    const responses = new Map(reading);
    let time = 10000;
    const { worker, warnings, logs } = loadWorker(filename, async (url) => {
        if (url === legacyMasterUrl) return new Response(masterPlaylist(live));
        if (url === live.url) return new Response(adPlaylist);
        requests.push(url);
        time += 42;
        assert.ok(responses.has(url), `Unexpected request for ${url}`);
        return new Response(responses.get(url));
    });
    worker.Date = class extends Date { static now() { return time; } };
    worker.postMessage = ({ key }) => assert.equal(key, 'UpdateAdBlockBanner');
    await worker.fetch(legacyMasterUrl);
    const { BackupEncodingsM3U8Cache: cache } = worker.StreamInfos.fixture;
    for (const [player, variants] of Object.entries(players)) {
        cache[player] = masterPlaylist(...variants);
    }

    const result = await worker.fetch(live.url);
    assert.equal(await result.text(), responses.get(chosen.url));
    assert.deepEqual(requests, reading.map(([url]) => url));
    assert.ok(logs.includes(`Blocking midroll ads (${profile}, ${chosen.resolution} @ ${chosen.frameRate} fps) [VAFT] target=${live.resolution} targetFps=${live.frameRate} reason=${reason} profiles=${reading.length} elapsedMs=${42 * reading.length} deadline=false`));
    assert.deepEqual(warnings, []);
}

function waitForNetworkAbort(signal) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
}

async function runNetworkFixture(filename, { cache, reply, searchMs = 250, upgradeMs = 45, relay = false, hedgeMs, profiles, original = adPlaylist }) {
    const messages = [];
    const { worker, warnings, logs, emitWorkerMessage } = loadWorker(filename, async (url, options) => {
        if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
        if (url === live1080.url) return new Response(original);
        return reply(url, options);
    });
    worker.BackupSearchBudgetMs = searchMs;
    worker.BackupUpgradeBudgetMs = upgradeMs;
    if (hedgeMs !== undefined) worker.BackupProfileHedgeDelayMs = hedgeMs;
    if (profiles) worker.BackupPlayerTypes = profiles;
    worker.postMessage = message => {
        messages.push(message.key);
        if (relay) emitWorkerMessage(message);
    };
    await worker.fetch(legacyMasterUrl);
    const saved = worker.StreamInfos.fixture.BackupEncodingsM3U8Cache;
    for (const [profile, variantInfo] of Object.entries(cache)) {
        saved[profile] = masterPlaylist(variantInfo);
    }
    const result = await (await worker.fetch(live1080.url)).text();
    assert.deepEqual(warnings, []);
    return { result, logs, messages };
}

for (const filename of ['vaft-ublock-origin.js', 'vaft.user.js']) {
    test(filename, async (t) => {
        await t.test('identifies the same build in the page and the playback worker', () => {
            const userscript = readFileSync(join(__dirname, '..', 'vaft.user.js'), 'utf8');
            const version = userscript.match(/^\/\/ @version[ \t]+(\d+\.\d+\.\d+)\s*$/m)?.[1];
            const { logs } = loadWorker(filename, async () => { throw new Error('unexpected network request'); });
            assert.ok(version);
            assert.ok(logs.includes(`[VAFT] page hooks installed build=${version}`));
            assert.ok(logs.includes(`hookWorkerFetch (vaft) build=${version}`));
        });

        await t.test('reports rewind and stalls without moving or pausing the video', () => {
            const { page, logs, emitWorkerMessage } = loadWorker(filename, async () => { throw new Error('unexpected network request'); });
            const video = Object.assign(new EventTarget(), { currentTime: 180, paused: false, ended: false, isConnected: true });
            let now = 0;
            const timers = [];
            page.performance = { now: () => now };
            page.document.querySelectorAll = () => [video];
            page.setTimeout = (callback) => timers.push(callback);

            emitWorkerMessage({ key: 'MeasureAdResume' });
            assert.equal(timers.length, 1);
            video.currentTime = 178;
            video.dispatchEvent(new Event('seeking'));
            video.dispatchEvent(new Event('waiting'));
            now = 5000;
            timers.shift()();
            assert.ok(logs.includes('[VAFT] ad return playback: rewindMs=2000 seeks=1 waits=1 progressMs=-2000 detached=false elapsedMs=5000'));
            assert.equal(video.currentTime, 178);
            assert.equal(video.paused, false);
            assert.equal(timers.length, 0);
        });

        await t.test('reloads once if small gap jumps continue after pause/play', () => {
            const { calls, logs, tick } = loadBufferingMonitor(filename);
            tick(5);
            assert.deepEqual(calls, ['pause', 'play']);
            tick(5, 0.1);
            assert.deepEqual(calls, ['pause', 'play']);
            tick(4, 0.1);
            assert.deepEqual(calls, ['pause', 'play', 'reload', 'play']);
            tick(30, 0.1);
            assert.equal(calls.filter(action => action === 'reload').length, 1);
            assert.ok(logs.some(line => line.includes('action=reload reason=stall-after-pause-play')));

            tick(4, 0.6);
            tick(17);
            assert.equal(calls.filter(action => action === 'pause').length, 2);
            assert.equal(calls.filter(action => action === 'reload').length, 2);
        });

        await t.test('keeps the light recovery when playback resumes or the buffer is low', () => {
            const { calls, state, tick } = loadBufferingMonitor(filename);
            tick(5);
            tick(8, 0.6);
            assert.deepEqual(calls, ['pause', 'play']);

            state.bufferedPosition = state.position + 0.1;
            tick(35);
            assert.ok(calls.filter(action => action === 'pause').length > 1);
            assert.ok(!calls.includes('reload'));
        });

        await t.test('defers the fallback on hidden or intentionally paused playback', () => {
            const { page, player, calls, visibility, tick } = loadBufferingMonitor(filename);
            Object.defineProperty(page.document, 'hidden', { get: () => false });
            tick(5);
            visibility.hidden = true;
            tick(18);
            assert.deepEqual(calls, ['pause', 'play']);

            player.paused = true;
            visibility.hidden = false;
            tick(18);
            assert.deepEqual(calls, ['pause', 'play']);

            player.paused = false;
            tick(6);
            assert.deepEqual(calls, ['pause', 'play', 'reload', 'play']);
        });

        await t.test('refreshes the current player immediately and deduplicates ad-end notices', () => {
            const { page, player, calls, emitWorkerMessage, tick } = loadBufferingMonitor(filename);
            page.document.location = { pathname: '/fixture', href: 'https://www.twitch.tv/fixture' };
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'other' });
            assert.deepEqual(calls, []);
            player.paused = true;
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            assert.deepEqual(calls, []);
            player.paused = false;
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            assert.deepEqual(calls, ['reload', 'play']);
            tick(3, 0.6);
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            assert.deepEqual(calls, ['reload', 'play', 'reload', 'play']);
        });

        await t.test('defers ad-end refresh and discards it if the tab changes channel or another ad starts', () => {
            const { page, calls, visibility, emitWorkerMessage, windowEvents, documentEvents } = loadBufferingMonitor(filename);
            page.document.getElementsByTagName = () => [];
            page.navigator = { userAgent: 'Firefox' };
            page.localStorage = { getItem() { return null; }, setItem() {} };
            windowEvents.dispatchEvent(new Event('DOMContentLoaded'));
            for (const change of ['new channel', 'new ad', 'same stream']) {
                page.document.location = { pathname: '/fixture', href: 'https://www.twitch.tv/fixture' };
                visibility.hidden = true;
                emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
                assert.deepEqual(calls, []);
                if (change === 'new channel') {
                    page.document.location = { pathname: '/other', href: 'https://www.twitch.tv/other' };
                } else if (change === 'new ad') {
                    emitWorkerMessage({ key: 'UpdateAdBlockBanner', hasAds: true, channelName: 'fixture' });
                }
                visibility.hidden = false;
                documentEvents.dispatchEvent(new Event('visibilitychange'));
                assert.deepEqual(calls, change === 'same stream' ? ['reload', 'play'] : []);
            }
        });

        await t.test('recovers once from an exhausted buffer after an ad in a hidden tab', () => {
            const { page, state, player, calls, logs, visibility, emitWorkerMessage, tick } = loadBufferingMonitor(filename);
            page.document.location = { pathname: '/fixture', href: 'https://www.twitch.tv/fixture' };
            Object.defineProperty(page.document, 'hidden', { get: () => false });
            visibility.hidden = true;
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            assert.deepEqual(calls, []);

            player.getBufferDuration = () => 0.1;
            tick(6, 0.6);
            assert.deepEqual(calls, []);
            state.bufferedPosition = state.position + 0.1;
            player.paused = true;
            tick(6);
            assert.deepEqual(calls, []);
            player.paused = false;
            tick(3);
            assert.deepEqual(calls, []);
            tick(1);
            assert.deepEqual(calls, ['reload', 'play']);
            assert.ok(logs.some(message => message.includes('reason=hidden-stall')));

            visibility.hidden = false;
            tick(6, 0.6);
            assert.equal(calls.filter(action => action === 'reload').length, 1);
        });

        await t.test('waits briefly for a slow player to mount before issuing one ad-end refresh', () => {
            const { page, calls, emitWorkerMessage, pageTimers } = loadBufferingMonitor(filename);
            page.document.location = { pathname: '/fixture', href: 'https://www.twitch.tv/fixture' };
            const findPlayer = page.document.querySelector;
            page.document.querySelector = () => null;
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            assert.deepEqual(calls, []);
            assert.equal(pageTimers.length, 2);

            pageTimers.splice(1, 1)[0]();
            page.document.querySelector = findPlayer;
            pageTimers.splice(1, 1)[0]();
            assert.deepEqual(calls, ['reload', 'play']);
            assert.equal(pageTimers.length, 1);
        });

        await t.test('bounds delayed-player retries and cancels them when another ad starts', () => {
            const { page, calls, logs, emitWorkerMessage, pageTimers } = loadBufferingMonitor(filename);
            page.document.location = { pathname: '/fixture', href: 'https://www.twitch.tv/fixture' };
            const findPlayer = page.document.querySelector;
            page.document.querySelector = () => null;
            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            for (let attempt = 0; attempt < 3; attempt++) {
                assert.equal(pageTimers.length, 2);
                pageTimers.splice(1, 1)[0]();
            }
            assert.equal(pageTimers.length, 1);
            assert.ok(logs.some(message => message.includes('player unavailable')));

            emitWorkerMessage({ key: 'ReloadPlayerAfterAd', value: 'fixture' });
            emitWorkerMessage({ key: 'UpdateAdBlockBanner', hasAds: true, channelName: 'fixture' });
            page.document.querySelector = findPlayer;
            pageTimers.splice(1, 1)[0]();
            assert.deepEqual(calls, []);
        });

        await t.test('keeps timing unknown if the playlist lacks a clock or has a discontinuity', () => {
            const { worker } = loadWorker(filename, async () => { throw new Error('unexpected network request'); });
            const timed = mediaWindow(700, 4, 'live');
            const undated = timed.replace(/^#EXT-X-PROGRAM-DATE-TIME:.*\n/m, '');
            const discontinuous = timed.replace('#EXTINF:', '#EXT-X-DISCONTINUITY\n#EXTINF:');
            for (const playlist of [undated, discontinuous]) {
                const window = worker.getAdResumeWindow(playlist);
                assert.equal(window.sequence, 700);
                assert.equal(window.startMs, null);
                assert.equal(window.endMs, null);
            }
        });

        await t.test('reuses a master whose variant URL has a query string', { timeout: 1500 }, async () => {
            const queriedUrl = `${mediaUrl}?fixture=1`;
            const playlist = masterPlaylist({ ...live1080, url: queriedUrl });
            const probes = [];
            const { worker, warnings } = loadWorker(filename, async (url) => {
                if (url === legacyMasterUrl) return new Response(playlist);
                probes.push(url);
                assert.equal(url, queriedUrl);
                return new Response(mediaPlaylist);
            });

            await worker.fetch(legacyMasterUrl);
            const first = worker.StreamInfos.fixture;
            assert.equal(await (await worker.fetch(legacyMasterUrl)).text(), playlist);
            assert.equal(worker.StreamInfos.fixture, first);
            assert.deepEqual(probes, [queriedUrl]);
            assert.deepEqual(warnings, []);
        });

        await t.test('rebuilds the cache when its probe fails without logging request data', { timeout: 1500 }, async () => {
            const outdated = `${mediaUrl}?fixture=old`;
            const replacement = `${mediaUrl}?fixture=new`;
            const staleMaster = masterPlaylist({ ...live1080, url: outdated });
            const freshMaster = masterPlaylist({ ...live1080, url: replacement });
            let currentMaster = staleMaster;
            const { worker, warnings } = loadWorker(filename, async (url) => {
                if (url === legacyMasterUrl) return new Response(currentMaster);
                assert.equal(url, outdated);
                throw new DOMException('private fixture request details', 'AbortError');
            });

            await worker.fetch(legacyMasterUrl);
            const first = worker.StreamInfos.fixture;
            currentMaster = freshMaster;
            assert.equal(await (await worker.fetch(legacyMasterUrl)).text(), freshMaster);
            assert.notEqual(worker.StreamInfos.fixture, first);
            assert.equal(worker.StreamInfosByUrl[replacement], worker.StreamInfos.fixture);
            assert.deepEqual(warnings, ['[VAFT] master cache refresh: error=AbortError']);
        });

        for (const masterUrl of [legacyMasterUrl, v2MasterUrl]) {
            await t.test(`accepts a master playlist without a server time tag (${new URL(masterUrl).pathname})`, { timeout: 1500 }, async () => {
                const playlist = `#EXTM3U\n${avcVariant}\n`;
                const upstream = new Response(playlist);
                const { worker, warnings } = loadWorker(filename, async (url) => {
                    assert.equal(url, masterUrl);
                    return upstream;
                });

                assert.equal(await (await worker.fetch(masterUrl)).text(), playlist);
                assert.equal(worker.StreamInfosByUrl[mediaUrl].ChannelName, 'fixture');
                assert.deepEqual(warnings, []);
            });
        }

        await t.test('preserves a variant with unknown codecs alongside AVC and HEVC', { timeout: 1500 }, async () => {
            const playlist = `#EXTM3U\n${legacyTime}\n${avcVariant}\n${unknownCodecVariant}\n${hevcVariant}\n`;
            const { worker, warnings } = loadWorker(filename, async (url) => {
                assert.equal(url, legacyMasterUrl);
                return new Response(playlist);
            });

            assert.equal(await (await worker.fetch(legacyMasterUrl)).text(), playlist);
            assert.ok(worker.StreamInfos.fixture.ModifiedM3U8.includes(unknownCodecVariant));
            assert.ok(!worker.StreamInfos.fixture.ModifiedM3U8.includes('hvc1.1.6.L90.B0'));
            assert.deepEqual(warnings, []);
        });

        await t.test('can retry a master playlist after a parser error without partial cache entries', { timeout: 1500 }, async () => {
            const validPlaylist = `#EXTM3U\n${legacyTime}\n${avcVariant}\n`;
            const malformedVariant = `#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="unknown\\codec"\n${origin}/malformed.m3u8\n`;
            const original = new Response(validPlaylist + malformedVariant);
            const responses = [original, new Response(validPlaylist)];
            const { worker, warnings } = loadWorker(filename, async (url) => {
                assert.equal(url, legacyMasterUrl);
                assert.ok(responses.length);
                return responses.shift();
            });

            assert.equal(await worker.fetch(legacyMasterUrl), original);
            assert.equal(worker.StreamInfos.fixture, undefined);
            assert.equal(worker.StreamInfosByUrl[mediaUrl], undefined);

            assert.equal(await (await worker.fetch(legacyMasterUrl)).text(), validPlaylist);
            assert.equal(worker.StreamInfosByUrl[mediaUrl].ChannelName, 'fixture');
            assert.deepEqual(warnings, ['[VAFT] original playlist returned: type=master phase=process error=SyntaxError']);
        });

        for (const [url, playlist] of [[legacyMasterUrl, `#EXTM3U\n${legacyTime}\n${avcVariant}\n`], [mediaUrl, mediaPlaylist]]) {
            await t.test(`returns the readable original when inspection fails (${new URL(url).pathname})`, { timeout: 1500 }, async () => {
                const upstream = new Response(playlist);
                upstream.clone = () => ({ text: async () => { throw new Error('synthetic read error'); } });
                const { worker, warnings } = loadWorker(filename, async (input) => {
                    assert.equal(input, url);
                    return upstream;
                });

                const result = await worker.fetch(url);
                assert.equal(result, upstream);
                assert.equal(await result.text(), playlist);
                const type = url === mediaUrl ? 'media' : 'master';
                assert.deepEqual(warnings, [`[VAFT] original playlist returned: type=${type} phase=read error=Error`]);
            });
        }

        await t.test('passes through upstream HTTP errors and transport failures', { timeout: 1500 }, async () => {
            const upstream = new Response('Unavailable', { status: 503 });
            const error = new Error('synthetic transport failure');
            const { worker } = loadWorker(filename, async (url) => {
                if (url === mediaUrl) return upstream;
                assert.equal(url, legacyMasterUrl);
                throw error;
            });

            assert.equal(await worker.fetch(mediaUrl), upstream);
            await assert.rejects(worker.fetch(legacyMasterUrl), (failure) => failure === error);
        });

        await t.test('keeps source quality immediately after a reload', { timeout: 1500 }, async () => {
            await runQualityFixture(filename, {
                players: { embed: [best], popout: [hd], autoplay: [low] },
                reading: [[best.url, mediaPlaylist]],
                chosen: best,
                profile: 'embed'
            });
        });

        await t.test('tries a better profile after finding a clean 360p variant', { timeout: 1500 }, async () => {
            await runQualityFixture(filename, {
                players: { embed: [low], popout: [best], autoplay: [low] },
                reading: [[low.url, mediaPlaylist.replace('segment', 'low')], [best.url, mediaPlaylist]],
                chosen: best,
                profile: 'popout'
            });
        });

        await t.test('treats 59.94 and 60 FPS as the same playback tier', { timeout: 1500 }, async () => {
            await runQualityFixture(filename, {
                live: variant('fractional-fps', '1920x1080', 59.94),
                players: { embed: [best], popout: [hd], autoplay: [low] },
                reading: [[best.url, mediaPlaylist]],
                chosen: best,
                profile: 'embed'
            });
        });

        await t.test('chooses compatible HD within the live resolution and ranks FPS then bandwidth', { timeout: 1500 }, async () => {
            await runQualityFixture(filename, {
                live: variant('live-720', '1280x720', 60),
                players: { embed: [low, aboveTarget, incompatible, aboveFrameRate, lowFrameRate, alternateHd, hd], popout: [low], autoplay: [low] },
                reading: [[hd.url, mediaPlaylist]],
                chosen: hd,
                profile: 'embed'
            });
        });

        await t.test('keeps 360p available when the compatible HD playlists still contain ads', { timeout: 1500 }, async () => {
            await runQualityFixture(filename, {
                players: { embed: [best], popout: [hd], autoplay: [low] },
                reading: [[best.url, adPlaylist], [hd.url, adPlaylist], [low.url, mediaPlaylist]],
                chosen: low,
                profile: 'autoplay',
                reason: 'lower-quality'
            });
        });

        await t.test('keeps the ready 360p variant when a better media request stalls', { timeout: 1500 }, async () => {
            const requests = [];
            let upgradeSignal;
            const { result, logs } = await runNetworkFixture(filename, {
                cache: { embed: low, popout: best, autoplay: hd },
                reply(url, { signal }) {
                    requests.push(url);
                    if (url === low.url) return new Response(mediaPlaylist);
                    assert.equal(url, best.url);
                    upgradeSignal = signal;
                    return waitForNetworkAbort(signal);
                }
            });
            assert.deepEqual(requests, [low.url, best.url]);
            assert.ok(upgradeSignal.aborted);
            assert.equal(result, mediaPlaylist);
            assert.ok(logs.some(line => line.includes('embed, 640x360') && line.includes('deadline=true')));
        });

        await t.test('still chooses 1080p when delivery recovers inside the upgrade window', { timeout: 1500 }, async () => {
            const highPlaylist = mediaPlaylist.replace('segment.ts', 'high.ts');
            const requests = [];
            const { result, logs } = await runNetworkFixture(filename, {
                cache: { embed: low, popout: hd, autoplay: best },
                upgradeMs: 140,
                async reply(url, { signal }) {
                    requests.push(url);
                    if (url === low.url) return new Response(mediaPlaylist);
                    if (url === hd.url) return new Response(null, { status: 503 });
                    assert.equal(url, best.url);
                    await new Promise(resolve => setTimeout(resolve, 8));
                    assert.equal(signal.aborted, false);
                    return new Response(highPlaylist);
                }
            });
            assert.deepEqual(requests, [low.url, hd.url, best.url]);
            assert.equal(result, highPlaylist);
            assert.ok(logs.some(line => line.includes('autoplay, 1920x1080') && line.includes('deadline=false')));
        });

        await t.test('returns the original playlist if the search deadline expires before a confirmed alternative', { timeout: 1500 }, async () => {
            const requests = [];
            let bodySignal;
            const { result, logs } = await runNetworkFixture(filename, {
                cache: { embed: best, popout: hd, autoplay: low },
                searchMs: 45,
                reply(url, { signal }) {
                    requests.push(url);
                    bodySignal = signal;
                    return { status: 200, text: () => waitForNetworkAbort(signal) };
                }
            });
            assert.deepEqual(requests, [best.url]);
            assert.ok(bodySignal.aborted);
            assert.equal(result, adPlaylist);
            assert.ok(logs.some(line => line.includes('no-usable-variant') && line.includes('deadline=true')));
        });

        for (const available of [best, low]) {
            await t.test(`probes a reachable ${available.resolution} profile while the first one stalls`, { timeout: 1500 }, async () => {
                const blocked = variant('blocked-1080', '1920x1080', 60);
                const requests = [];
                let blockedSignal;
                const { result, logs } = await runNetworkFixture(filename, {
                    cache: { embed: blocked, popout: available },
                    profiles: ['embed', 'popout'],
                    hedgeMs: 20,
                    reply(url, { signal }) {
                        requests.push(url);
                        if (url === blocked.url) {
                            blockedSignal = signal;
                            return waitForNetworkAbort(signal);
                        }
                        assert.ok(!blockedSignal.aborted);
                        return new Response(mediaPlaylist);
                    }
                });
                assert.equal(result, mediaPlaylist);
                assert.deepEqual(requests, [blocked.url, available.url]);
                assert.ok(blockedSignal.aborted);
                assert.ok(logs.some(line => line.includes(available === best ? 'reason=matched-quality' : 'reason=lower-quality')));
            });
        }

        await t.test('excludes a partial playlist with no media URI before choosing a usable fallback', { timeout: 1500 }, async () => {
            const requests = [];
            const { result } = await runNetworkFixture(filename, {
                cache: { embed: best, popout: low },
                profiles: ['embed', 'popout'],
                reply(url) {
                    requests.push(url);
                    return new Response(url === best.url ? '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-PART:DURATION=0.5\n' : mediaPlaylist);
                }
            });
            assert.deepEqual(requests, [best.url, low.url]);
            assert.equal(result, mediaPlaylist);
        });

        await t.test('accepts a live playlist with a low-latency media part', { timeout: 1500 }, async () => {
            const parts = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-PART:DURATION=0.5,URI="part.m4s"\n';
            const { result } = await runNetworkFixture(filename, {
                cache: { embed: best },
                profiles: ['embed'],
                reply(url) {
                    assert.equal(url, best.url);
                    return new Response(parts);
                }
            });
            assert.equal(result, parts);
        });

        for (const [direction, offset] of [['behind', 0], ['ahead', 24]]) {
            await t.test(`chooses an aligned 360p backup instead of a 1080p window that is ${direction}`, { timeout: 1500 }, async () => {
                const original = mediaWindow(300, 10, 'native') + '#EXT-X-DATERANGE:ID="stitched-fixture",CLASS="MIDROLL"\n';
                const shifted = mediaWindow(300, offset, 'shifted');
                const aligned = mediaWindow(9000, 10, 'aligned');
                const { result, logs } = await runNetworkFixture(filename, {
                    original,
                    cache: { embed: best, popout: low },
                    profiles: ['embed', 'popout'],
                    reply: url => new Response(url === best.url ? shifted : aligned)
                });
                assert.equal(result, aligned);
                assert.ok(logs.some(line => line.includes(`${direction}=1`)));
            });
        }

        await t.test('rejects a one-segment rewind during an alternate stream even without a native clock', { timeout: 1500 }, async () => {
            const aligned = mediaWindow(300, 10, 'first');
            const older = mediaWindow(301, 8, 'older');
            const ready = mediaWindow(9000, 10, 'aligned');
            let firstProfile = aligned;
            const { worker, logs } = loadWorker(filename, async url => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return new Response(adPlaylist);
                if (url === best.url) return new Response(firstProfile);
                assert.equal(url, low.url);
                return new Response(ready);
            });
            worker.postMessage = () => {};
            worker.BackupPlayerTypes = ['embed', 'popout'];
            await worker.fetch(legacyMasterUrl);
            const cache = worker.StreamInfos.fixture.BackupEncodingsM3U8Cache;
            cache.embed = masterPlaylist(best);
            cache.popout = masterPlaylist(low);
            assert.equal(await (await worker.fetch(live1080.url)).text(), aligned);
            firstProfile = older;
            assert.equal(await (await worker.fetch(live1080.url)).text(), ready);
            assert.ok(logs.some(line => line.includes('timeline rejected: behind=1')));
        });

        await t.test('preserves native playback if the alternate ends with ad-only media', { timeout: 1500 }, async () => {
            const marker = '#EXT-X-DATERANGE:ID="stitched-fixture",CLASS="MIDROLL"';
            const segment = `${origin}/native-ad.m4s`;
            const native = `#EXTM3U\n#EXT-X-TARGETDURATION:4\n${marker}\n#EXTINF:4,ad\n${segment}\n`;
            const reserve = `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n${marker}\n#EXTINF:4,live\nold.m4s\n#EXTINF:4,ad\nnew.m4s\n`;
            let current = native;
            const { worker, logs } = loadWorker(filename, async url => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return new Response(current);
                if (url === best.url) return new Response(reserve);
                assert.equal(url, segment);
                return new Response('native media bytes');
            });
            worker.BackupPlayerTypes = ['embed'];
            const actions = [];
            worker.postMessage = message => actions.push(message);
            await worker.fetch(legacyMasterUrl);
            const stream = worker.StreamInfos.fixture;
            stream.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);
            worker.AdSegmentCache.set(segment, Date.now());
            assert.equal(await (await worker.fetch(live1080.url)).text(), native);
            assert.equal(await (await worker.fetch(segment)).text(), 'native media bytes');
            assert.equal(stream.AdPlaybackChanged, false);
            assert.equal(actions.at(-1).hasAds, false);
            assert.ok(logs.some(line => line.includes('reason=native-playback')));
            current = mediaPlaylist;
            assert.equal(await (await worker.fetch(live1080.url)).text(), current);
            assert.equal(actions.some(message => message.key === 'ReloadPlayerAfterAd'), false);
        });

        await t.test('can still use a mixed fallback when its last segment contains live media', { timeout: 1500 }, async () => {
            const reserve = '#EXTM3U\n#EXT-X-DATERANGE:ID="stitched-fixture",CLASS="MIDROLL"\n' +
                '#EXTINF:4,ad\n#EXT-X-BYTERANGE:500@0\nad.m4s\n#EXTINF:4,live\ncurrent.m4s\n';
            const { worker, logs } = loadWorker(filename, async url => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return new Response(adPlaylist);
                assert.equal(url, best.url);
                return new Response(reserve);
            });
            worker.postMessage = () => {};
            worker.BackupPlayerTypes = ['embed'];
            await worker.fetch(legacyMasterUrl);
            worker.StreamInfos.fixture.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);
            assert.equal(await (await worker.fetch(live1080.url)).text(), reserve);
            assert.deepEqual([...worker.AdSegmentCache.keys()], ['ad.m4s']);
            assert.ok(logs.some(line => line.includes('reason=fallback-profile')));
        });

        await t.test('keeps the media bytes of a clean alternate with untitled segments', { timeout: 1500 }, async () => {
            const route = `${origin}/clean.m4s`;
            const reserve = `#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n${route}\n`;
            const { worker } = loadWorker(filename, async url => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return new Response(adPlaylist);
                if (url === best.url) return new Response(reserve);
                assert.equal(url, route);
                return new Response('clean media bytes');
            });
            worker.postMessage = () => {};
            worker.BackupPlayerTypes = ['embed'];
            await worker.fetch(legacyMasterUrl);
            worker.StreamInfos.fixture.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);
            assert.equal(await (await worker.fetch(live1080.url)).text(), reserve);
            assert.equal(await (await worker.fetch(route)).text(), 'clean media bytes');
        });

        await t.test('keeps at most two active backup profiles when all probes stall', { timeout: 1500 }, async () => {
            const requests = [];
            const { result } = await runNetworkFixture(filename, {
                cache: { embed: best, popout: hd, autoplay: low },
                hedgeMs: 20,
                reply(url, { signal }) {
                    requests.push(url);
                    return waitForNetworkAbort(signal);
                }
            });
            assert.deepEqual(requests, [best.url, hd.url]);
            assert.equal(result, adPlaylist);
        });

        await t.test('cancels a slow page relay after a usable alternate stream is ready', { timeout: 1500 }, async () => {
            let relaySignal;
            const { result, messages } = await runNetworkFixture(filename, {
                cache: { embed: low },
                relay: true,
                reply(url, options) {
                    if (url === low.url) return new Response(mediaPlaylist);
                    assert.equal(options.method, 'POST');
                    relaySignal = options.signal;
                    return waitForNetworkAbort(relaySignal);
                }
            });
            assert.equal(result, mediaPlaylist);
            assert.ok(relaySignal.aborted);
            assert.deepEqual(messages.filter(key => key !== 'UpdateAdBlockBanner'), ['FetchRequest', 'CancelFetchRequest']);
        });

        await t.test('aborts a real HTTP response stalled mid-body and uses the already loaded 360p playlist', { timeout: 2500 }, async (t) => {
            const closed = Promise.withResolvers();
            const server = createServer((_request, response) => {
                response.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                response.write('#EXTM3U\n');
                response.once('close', closed.resolve);
            });
            t.after(() => {
                server.closeAllConnections();
                return new Promise(resolve => server.close(resolve));
            });
            server.listen(0, '127.0.0.1');
            await once(server, 'listening');

            const localUrl = `http://127.0.0.1:${server.address().port}/high.m3u8`;
            let readHeaders = false;
            const { result, logs } = await runNetworkFixture(filename, {
                cache: { embed: low, popout: { ...best, url: localUrl } },
                searchMs: 750,
                upgradeMs: 250,
                async reply(url, options) {
                    if (url === low.url) return new Response(mediaPlaylist);
                    assert.equal(url, localUrl);
                    const response = await fetch(url, options);
                    readHeaders = true;
                    return response;
                }
            });
            assert.ok(readHeaders);
            assert.equal(result, mediaPlaylist);
            assert.ok(logs.some(line => line.includes('deadline=true')));
            await closed.promise;
        });

        await t.test('cancels a late backup and reuses the newer live playlist', { timeout: 1500 }, async () => {
            const started = Promise.withResolvers();
            const backup = Promise.withResolvers();
            const livePlaylist = mediaWindow(1122, 4, 'resumed');
            let livePolls = 0;
            const { worker, logs } = loadWorker(filename, async (url, options) => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return new Response(livePolls++ === 0 ? adPlaylist : livePlaylist);
                assert.equal(url, best.url);
                started.resolve(options.signal);
                return backup.promise;
            });
            worker.postMessage = () => {};
            await worker.fetch(legacyMasterUrl);
            const stream = worker.StreamInfos.fixture;
            stream.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);

            const older = worker.fetch(live1080.url);
            const signal = await started.promise;
            assert.equal(await (await worker.fetch(live1080.url)).text(), livePlaylist);
            assert.ok(signal.aborted);
            backup.resolve(new Response(mediaWindow(850, 0, 'obsolete-backup')));
            assert.equal(await (await older).text(), livePlaylist);
            assert.equal(stream.IsShowingAd, false);
            assert.equal(stream.LastBackupWindow, null);
            assert.equal(stream.ActiveBackupVariant, null);
            assert.ok(logs.includes('Finished blocking ads [VAFT] resume=direct'));
            assert.ok(!logs.some(line => line.startsWith('Blocking midroll ads')));
        });

        await t.test('ignores an older native response that arrives after a newer one', { timeout: 1500 }, async () => {
            const olderResponse = Promise.withResolvers();
            const withQuery = { ...live1080, url: `${live1080.url}?fixture=1` };
            const livePlaylist = mediaWindow(550, 0, 'current');
            let livePolls = 0;
            const { worker } = loadWorker(filename, async (url) => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(withQuery));
                assert.equal(url, withQuery.url);
                return livePolls++ === 0 ? olderResponse.promise : new Response(livePlaylist);
            });
            worker.postMessage = () => {};
            await worker.fetch(legacyMasterUrl);

            const older = worker.fetch(withQuery.url);
            assert.equal(await (await worker.fetch(withQuery.url)).text(), livePlaylist);
            olderResponse.resolve(new Response(adPlaylist));
            assert.equal(await (await older).text(), livePlaylist);
            assert.equal(worker.StreamInfos.fixture.IsShowingAd, false);
        });

        await t.test('shares one search across overlapping ad polls and prefers an active HD backup', { timeout: 1500 }, async () => {
            const started = Promise.withResolvers();
            const backup = Promise.withResolvers();
            const overlapRead = Promise.withResolvers();
            const hdPlaylist = mediaWindow(850, 0, 'hd');
            const requests = [];
            let livePolls = 0;
            let hdIsSlow = false;
            const { worker } = loadWorker(filename, async (url, options) => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) {
                    const response = new Response(adPlaylist);
                    if (++livePolls === 2) {
                        response.clone = () => ({ async text() { overlapRead.resolve(); return adPlaylist; } });
                    }
                    return response;
                }
                requests.push(url);
                if (url === low.url) return new Response(mediaPlaylist);
                assert.equal(url, best.url);
                if (hdIsSlow) return waitForNetworkAbort(options.signal);
                if (requests.length > 2) return new Response(hdPlaylist);
                started.resolve(options.signal);
                return backup.promise;
            });
            worker.postMessage = () => {};
            await worker.fetch(legacyMasterUrl);
            const cache = worker.StreamInfos.fixture.BackupEncodingsM3U8Cache;
            cache.embed = masterPlaylist(low);
            cache.popout = masterPlaylist(best);

            const first = worker.fetch(live1080.url);
            const signal = await started.promise;
            const second = worker.fetch(live1080.url);
            await overlapRead.promise;
            await new Promise(setImmediate);
            assert.equal(worker.StreamInfos.fixture.LatestMediaRequest.sequence, 2);
            assert.ok(!signal.aborted);
            backup.resolve(new Response(hdPlaylist));
            assert.equal(await (await first).text(), hdPlaylist);
            assert.equal(await (await second).text(), hdPlaylist);
            assert.deepEqual(requests, [low.url, best.url]);

            assert.equal(await (await worker.fetch(live1080.url)).text(), hdPlaylist);
            assert.deepEqual(requests, [low.url, best.url, best.url]);

            hdIsSlow = true;
            worker.BackupUpgradeBudgetMs = 45;
            assert.equal(await (await worker.fetch(live1080.url)).text(), mediaPlaylist);
            assert.deepEqual(requests.slice(3), [best.url, low.url, best.url]);
            assert.equal(worker.StreamInfos.fixture.PreferredBackupProfile, null);
        });

        await t.test('keeps a replacement stream session independent of an outstanding backup search', { timeout: 1500 }, async () => {
            const started = Promise.withResolvers();
            const backup = Promise.withResolvers();
            let replacingMaster = false;
            const { worker } = loadWorker(filename, async (url, options) => {
                if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                if (url === live1080.url) return replacingMaster ? new Response('', { status: 404 }) : new Response(adPlaylist);
                assert.equal(url, best.url);
                started.resolve(options.signal);
                return backup.promise;
            });
            worker.postMessage = () => {};
            await worker.fetch(legacyMasterUrl);
            const oldStream = worker.StreamInfos.fixture;
            oldStream.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);

            const older = worker.fetch(live1080.url);
            const signal = await started.promise;
            replacingMaster = true;
            await worker.fetch(legacyMasterUrl);
            const newStream = worker.StreamInfos.fixture;
            assert.notEqual(newStream, oldStream);
            assert.ok(signal.aborted);
            backup.resolve(new Response(mediaPlaylist));
            assert.equal(await (await older).text(), adPlaylist);
            assert.equal(oldStream.LastBackupWindow, null);
            assert.equal(newStream.IsShowingAd, false);
            assert.equal(newStream.LatestMediaRequest, null);
        });

        for (const outcome of ['caught-up', 'hold-expired', 'clock-unavailable']) {
            await t.test(`bounds the hold on a stale live playlist and resumes on ${outcome}`, { timeout: 1500 }, async () => {
                let incoming = adPlaylist;
                let now = 10000;
                const backup = mediaWindow(9100, 10, 'backup');
                const stale = mediaWindow(9200, 8, 'stale');
                const { worker, logs } = loadWorker(filename, async url => {
                    if (url === legacyMasterUrl) return new Response(masterPlaylist(live1080));
                    if (url === live1080.url) return new Response(incoming);
                    assert.equal(url, best.url);
                    return new Response(backup);
                });
                worker.Date = class extends Date { static now() { return now; } };
                const actions = [];
                worker.postMessage = ({ key }) => actions.push(key);
                worker.BackupPlayerTypes = ['embed'];
                await worker.fetch(legacyMasterUrl);
                worker.StreamInfos.fixture.BackupEncodingsM3U8Cache.embed = masterPlaylist(best);
                const poll = async () => (await worker.fetch(live1080.url)).text();
                assert.equal(await poll(), backup);

                incoming = stale;
                assert.equal(await poll(), backup);
                now += 1850;
                assert.equal(await poll(), backup);
                assert.equal(actions.includes('ReloadPlayerAfterAd'), false);

                if (outcome === 'caught-up') incoming = mediaWindow(4, 12, 'caught-up');
                if (outcome === 'hold-expired') now += 150;
                if (outcome === 'clock-unavailable') incoming = mediaPlaylist;
                assert.equal(await poll(), incoming);
                assert.equal(await poll(), incoming);
                assert.equal(actions.filter(action => action === 'ReloadPlayerAfterAd').length, 1);
                assert.equal(logs.filter(line => line.includes('action=hold reason=stale-live')).length, 1);
                assert.ok(logs.some(line => line.includes(`action=resume reason=${outcome}`)));
            });
        }

        for (const { name, modifiedMaster, directMode, loseBackup, resume } of [
            { name: 'refreshes once when returning from a replacement playlist', resume: 'reload reason=ad-playback-changed' },
            { name: 'refreshes even if the backup disappeared before the ad ended', loseBackup: true, resume: 'reload reason=ad-playback-changed' },
            { name: 'can still use direct resume when configured', directMode: true, resume: 'direct' },
            { name: 'refreshes after a codec-driven master replacement in direct mode', modifiedMaster: true, directMode: true, resume: 'reload reason=modified-master' }
        ]) {
            await t.test(name, { timeout: 1500 }, async () => {
                const live = modifiedMaster ? { ...live1080, codec: 'hvc1.1.6.L90.B0' } : live1080;
                const backup = { ...best, codec: live.codec };
                const master = modifiedMaster ? masterPlaylist(live, hd) : masterPlaylist(live);
                const backupPlaylist = mediaWindow(850, 0, 'backup');
                const resumedPlaylist = mediaWindow(1122, 4, 'live-after-ad');
                let incomingPlaylist = adPlaylist;
                let backupAvailable = true;
                let time = 10000;
                const actions = [];
                const { worker, warnings, logs } = loadWorker(filename, async (url) => {
                    if (url === legacyMasterUrl) return new Response(master);
                    if (url === live.url) return new Response(incomingPlaylist);
                    assert.equal(url, backup.url);
                    return backupAvailable ? new Response(backupPlaylist) : new Response('', { status: 404 });
                });
                worker.Date = class extends Date { static now() { return time; } };
                worker.postMessage = ({ key, value }) => {
                    if (key === 'ReloadPlayerAfterAd') assert.equal(value, 'fixture');
                    actions.push(key);
                };
                if (directMode) worker.ReloadPlayerAfterAd = false;

                await worker.fetch(legacyMasterUrl);
                const stream = worker.StreamInfos.fixture;
                stream.BackupEncodingsM3U8Cache.embed = masterPlaylist(backup);
                assert.equal(await (await worker.fetch(live.url)).text(), backupPlaylist);
                assert.equal(stream.IsUsingModifiedM3U8, Boolean(modifiedMaster));
                assert.deepEqual(actions.filter((key) => key !== 'UpdateAdBlockBanner'), modifiedMaster ? ['ReloadPlayer'] : []);
                if (loseBackup) {
                    backupAvailable = false;
                    worker.BackupPlayerTypes = ['embed'];
                    assert.equal(await (await worker.fetch(live.url)).text(), adPlaylist);
                    assert.equal(stream.LastBackupWindow, null);
                }

                actions.length = 0;
                if (!directMode && !loseBackup) {
                    for (const unplayable of ['not a playlist', '#EXTM3U\n#EXT-X-TARGETDURATION:2\n', '#EXTM3U\n#EXTINF:2,live\n', `${resumedPlaylist}#EXT-X-ENDLIST\n`]) {
                        incomingPlaylist = unplayable;
                        assert.equal(await (await worker.fetch(live.url)).text(), unplayable);
                        assert.equal(stream.IsShowingAd, true);
                    }
                    assert.deepEqual(actions, []);
                }
                incomingPlaylist = resumedPlaylist;
                time = 11000;
                assert.equal(await (await worker.fetch(live.url)).text(), resumedPlaylist);
                assert.equal(await (await worker.fetch(live.url)).text(), resumedPlaylist);
                assert.deepEqual(actions.filter((key) => key !== 'UpdateAdBlockBanner'), resume === 'direct' ? ['MeasureAdResume'] : ['ReloadPlayerAfterAd']);
                assert.equal(stream.LastPlayerReload, 10000);
                assert.equal(stream.IsShowingAd, false);
                assert.equal(stream.IsUsingModifiedM3U8, false);
                assert.equal(await (await worker.fetch(legacyMasterUrl)).text(), master);
                assert.ok(logs.includes(`Finished blocking ads [VAFT] resume=${resume}`));
                if (!loseBackup) {
                    assert.ok(logs.includes('[VAFT] ad return timeline: backupSequence=850 liveSequence=1122 overlapMs=2000 edgeDeltaMs=4000'));
                }
                assert.deepEqual(warnings, []);
            });
        }
    });
}
