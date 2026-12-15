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
module.exports = { worker, media, master, ad, url };
