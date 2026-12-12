const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, extractFunction } = require('../../tests/extract');
const url = 'https://local.invalid/main.m3u8';
const master = type => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,FRAME-RATE=60,CODECS="avc1.42c02a"\nhttps://local.invalid/' + type + '.m3u8\n';
function media(type, seq = 120, ad = false) {
    return '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:' + seq + '\n'
        + (ad ? '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"\n' : '')
        + [0,1,2].map(n => '#EXTINF:2,' + (ad ? 'ad' : 'live') + '\nhttps://local.invalid/' + type + n + '.ts\n').join('');
}
const ad = media('advert', 120, true);
function worker(file, variants) {
    const src = read(file);
    const names = [...src.matchAll(/\$\{(\w+)\.toString\(\)\}/g)].map(m => m[1]);
    const requests = [], logs = [], messages = [];
    const scope = vm.createContext({ URL, Response, AbortController, setTimeout, clearTimeout,
        postMessage: m => messages.push(m), console: { log: m => logs.push(m), warn: m => logs.push(m) } });
    scope.self = scope;
    vm.runInContext('const pendingFetchRequests = new Map();\n' +
        [...new Set(names)].map(n => extractFunction(file,n)).join('\n') +
        '\ndeclareOptions(self); self.pending = pendingFetchRequests;', scope);
    scope.PreferLowQualityBackup = false;
    scope.BackupPlayerTypes = Object.keys(variants);
    const si = scope.createStreamInfo('fixture',master('main'),'?lab=1');
    si.Urls[url] = { Resolution: '1920x1080', Codecs: 'avc1.42c02a', FrameRate: 60 };
    scope.StreamInfosByUrl[url] = si;
    for (const type of scope.BackupPlayerTypes) if (variants[type] !== null) si.BackupEncodingsM3U8Cache[type] = master(type);
    const poll = (text = ad) => scope.processM3U8(url,text,async (href,options) => {
        const type = new URL(href).pathname.slice(1,-5);
        requests.push(type);
        const answer = variants[type];
        return typeof answer === 'function' ? answer(options) : new Response(answer);
    });
    return { scope, si, requests, messages, logs, poll };
}
for (const file of ['vaft/vaft.user.js','vaft/vaft-ublock-origin.js','vaft/vaft_testing.user.js','vaft/vaft-testing-ublock-origin.js']) {
    for (const seq of [2, 300]) test(file + ' skips sequence ' + seq + ' before committing', async () => {
        const w = worker(file,{site:media('bad',seq),embed:media('clean')});
        const result = await w.poll();
        assert.deepEqual(w.requests,['site','embed']);
        assert.equal(result,media('clean'));
        assert.equal(w.si.MainHeldForAdsAt,0);
        assert.equal(w.messages.some(m => m.key === 'ReloadPlayer'),false);
        for (let i=0;i<3;i++) assert.equal(await w.poll(media('live',123+i)),media('live',123+i));
        assert.equal(w.si.IsShowingAd,false);
        assert.ok(w.messages.filter(m => m.key === 'ReloadPlayer').length <= 1);
    });
    test(file + ' one compatible source needs no extra probes',async () => {
        const w = worker(file,{site:media('good'),embed:media('second')});
        assert.equal(await w.poll(),media('good'));
        assert.deepEqual(w.requests,['site']);
    });
    test(file + ' no compatible numbering keeps the safe hold',async () => {
        const w = worker(file,{site:media('bad',1),embed:media('far',400)});
        assert.doesNotMatch(await w.poll(),/bad0\.ts|far0\.ts/);
        assert.ok(w.si.MainHeldForAdsAt > 0);
    });
    test(file + ' times out a lost page reply and clears the pending request', async () => {
        const w = worker(file,{site:null,embed:media('live')});
        const start = Date.now();
        assert.equal(await w.poll(),media('live'));
        assert.ok(Date.now() - start < 2000);
        assert.equal(w.scope.pending.size,0);
        assert.equal(w.messages.filter(m => m.key === 'FetchRequest').length,1);
        assert.ok(w.logs.some(m => m.includes('Page reply timeout')));
    });
    test(file + ' aborts a stuck body and tries the next cached variant', async () => {
        const w = worker(file,{site:hungBody,embed:media('live')});
        const start = Date.now();
        assert.equal(await w.poll(),media('live'));
        assert.ok(Date.now() - start < 2000);
        assert.deepEqual(w.requests,['site','embed']);
        assert.ok(w.logs.some(m => m.includes('timed out')));
    });
    test(file + ' slow sources yield to next poll without early reload',async () => {
        const w = worker(file,{site:hungBody,popout:hungBody,embed:media('live')});
        const start = Date.now();
        await w.poll();
        assert.ok(Date.now() - start < 2600);
        assert.equal(w.si.ResumeBackupType,'embed');
        assert.equal(w.messages.some(m => m.key === 'ReloadPlayer'),false);
        assert.equal(await w.poll(),media('live'));
        assert.deepEqual(w.requests,['site','popout','embed']);
        assert.equal(w.si.ResumeBackupType,null);
    });
    test(file + ' missing sequence falls back to existing selection rules',async () => {
        const unnumbered = media('live').replace(/#EXT-X-MEDIA-SEQUENCE:120\n/,'');
        const w = worker(file,{site:unnumbered,embed:media('other')});
        assert.equal(await w.poll(),unnumbered);
        assert.deepEqual(w.requests,['site']);
    });
    test(file + ' ten segments of skew still accepted',async () => {
        for (const seq of [110,130]) {
            const w = worker(file,{site:media('live',seq),embed:media('other')});
            assert.equal(await w.poll(),media('live',seq));
            assert.deepEqual(w.requests,['site']);
        }
    });
    test(file + ' a cold search reads both playlists after a normal page reply', async () => {
        const w = worker(file,{site:null});
        w.scope.postMessage = m => {
            if (m.key !== 'FetchRequest') return;
            const pending = w.scope.pending.get(m.value.id);
            clearTimeout(pending.timeoutId);
            w.scope.pending.delete(m.value.id);
            pending.resolve(Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:'fixture'}}}));
        };
        let calls = 0;
        const result = await w.scope.processM3U8(url,ad,async () => {
            calls++;
            return new Response(calls === 1 ? master('clean') : media('clean'));
        });
        assert.equal(result,media('clean'));
        assert.equal(calls,2);
        assert.equal(w.scope.pending.size,0);
    });
    test(file + ' post-refresh seeks stay buffered and avoid gaps', () => {
        const src = extractFunction(file,'doTwitchPlayerTask');
        const begin = src.indexOf('if (postReloadVideo && postReloadVideo.buffered.length');
        const end = src.indexOf('\n                    } catch',begin);
        assert.ok(begin > 0 && end > begin);
        function run(start, endTime, hardReload = true) {
            const video = {currentTime:20,readyState:4,buffered:{length:1,start:()=>start,end:()=>endTime}};
            let gradual = false;
            vm.runInNewContext(src.slice(begin,end),{postReloadVideo:video,hardReload,startDriftCorrection:()=>{gradual=true;}});
            return [video.currentTime,gradual];
        }
        assert.deepEqual(run(19,21),[20,false]);
        assert.deepEqual(run(19,27),[20,true]);
        assert.deepEqual(run(19,30),[20,true]);
        assert.deepEqual(run(19,32),[30,false]);
        assert.deepEqual(run(31,32),[20,false]);
        assert.deepEqual(run(19,32,false),[20,true]);
    });
}
function hungBody({signal}) {
    return { status:200, text:() => new Promise((resolve,reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once:true});
    }) };
}
test('uBO resource and userscript contain matching worker functions', () => {
    const ubo = 'vaft/vaft-ublock-origin.js';
    assert.match(read(ubo), /^twitch-videoad\.js text\/javascript\n/);
    assert.doesNotMatch(read(ubo), /\n[ \t]*\n/);
    for (const name of ['processM3U8','gqlRequest','getAccessToken','handleWorkerFetchRequest']) {
        const code = file => extractFunction(file,name).split('\n').filter(l => l.trim() && !l.trim().startsWith('//')).join('\n');
        assert.equal(code(ubo),code('vaft/vaft.user.js'));
    }
});
