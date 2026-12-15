const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, extractFunction } = require('../../tests/extract');
const { worker, media, master, ad, url } = require('./worker-fixture.cjs');
const { checkBuild, checkUpgrade } = require('./release-version.cjs');

test('the public userscript keeps its identity and update channel across releases', () => {
    const user = read('vaft/vaft.user.js');
    const ubo = read('vaft/vaft-ublock-origin.js');
    const current = checkBuild(user, ubo);
    for (const key of ['name', 'namespace', 'updateURL', 'downloadURL']) {
        assert.throws(() => checkBuild(user.replace('@' + key + ' ', '@' + key + ' changed '), ubo));
    }
    assert.throws(() => checkBuild(user, ubo.replace('[FkManu ' + current + ']', '[FkManu 0.0.0]')));
});

test('independent versions increase numerically from the last four-part release', () => {
    checkUpgrade('68.5.136.2', '69.0.0');
    checkUpgrade('69.0.9', '69.0.10');
    checkUpgrade('69.0.10', '69.1.0');
    checkUpgrade('69.1.0', '70.0.0');
    for (const next of ['1.0.0', '68.5.136.3', '69.0.0-beta', '069.0.0', '69.0.1']) {
        assert.throws(() => checkUpgrade('68.5.136.2', next));
    }
    assert.throws(() => checkUpgrade('69.0.10', '69.0.9'));
    assert.throws(() => checkUpgrade('69.0.10', '69.0.10'));
});
for (const file of ['vaft/vaft.user.js','vaft/vaft-ublock-origin.js']) {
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
        assert.ok(w.logs.some(m => m.includes('Faster cached playlist')));
        assert.ok(Date.now()-start < 850);
    });
    test(file + ' faster invalid replies cannot displace a valid first playlist', async () => {
        for(const second of [ad,media('far',999),media('ended')+'#EXT-X-ENDLIST\n',media('ad').replaceAll(',live',',Amazon|fixture')]){
            const w=worker(file,{site:()=>new Promise(resolve=>setTimeout(()=>resolve(new Response(media('valid'))),230)),embed:second});
            assert.equal(await w.poll(),media('valid'));
            assert.deepEqual(w.requests,['site','embed']);
            assert.equal(w.si.ActiveBackupPlayerType,'site');
        }
    });
    test(file + ' slow sources yield to next poll without early reload',async () => {
        const w = worker(file,{site:hungBody,popout:hungBody,mobile_web:hungBody,dashboard:hungBody,embed:media('live')});
        const start = Date.now();
        await w.poll();
        assert.ok(Date.now() - start < 2600);
        assert.equal(w.si.ResumeBackupType,'dashboard');
        assert.equal(w.messages.some(m => m.key === 'ReloadPlayer'),false);
        assert.equal(await w.poll(),media('live'));
        assert.deepEqual(w.requests,['site','popout','mobile_web','dashboard','embed']);
        assert.ok(w.logs.some(m=>m.includes('timed out')));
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
    test(file + ' repeated 503s have a finite budget and never trigger mid-break reloads', async () => {
        const w = worker(file,{site:null,embed:null});
        let now=1800000000000, tokens=0, masters=0, variants=0;
        w.scope.Date=class extends Date { static now(){return now;} };
        w.scope.getAccessToken=async (_,type) => {
            tokens++;
            return Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:type}}});
        };
        const down=async href=>{
            if(href.includes('/channel/hls/')){
                masters++;
                return new Response(master('offline'));
            }
            variants++;
            return new Response('',{status:503});
        };
        for(let i=0;i<60;i++){
            now+=1000;
            await w.scope.processM3U8(url,media('advert',120+i,true),down);
            assert.ok(w.scope.AdSegmentCache.has('https://local.invalid/advert0.ts'));
        }
        assert.deepEqual([tokens,masters,variants],[4,4,4]);
        assert.equal(w.si.ActiveBackupPlayerType,null);
        assert.equal(w.messages.filter(m=>m.key==='ReloadPlayer').length,0);
        assert.equal(w.messages.at(-1).waitingForLive,true);
        for(let i=0;i<3;i++)assert.equal(await w.poll(media('back',182+i)),media('back',182+i));
        assert.equal(w.si.BackupScan,null);
        assert.equal(w.si.IsShowingAd,false);
        assert.equal(w.messages.filter(m=>m.key==='ReloadPlayer').length,1);
        await w.scope.processM3U8(url,ad,down);
        assert.equal(tokens,6);
    });
    test(file + ' ad-only sessions stop probing and never replay old live segments',async()=>{
        const w=worker(file,{site:ad,embed:ad});
        let now=1800000000000;
        w.scope.Date=class extends Date { static now(){return now;} };
        await w.poll(media('previous'));
        for(let i=0;i<200;i++){
            const result=await w.poll(ad);
            assert.doesNotMatch(result,/previous0\.ts/);
            assert.ok(w.scope.AdSegmentCache.has('https://local.invalid/advert0.ts'));
            now+=2000;
        }
        assert.equal(w.si.BackupScan.checksLeft,0);
        assert.equal(w.si.ActiveBackupPlayerType,null);
        assert.equal(w.requests.length,162);
        assert.equal(w.messages.some(m=>m.key==='FetchRequest'||m.key==='ReloadPlayer'),false);
    });
    test(file + ' a held feed must advance twice and match the live clock',async()=>{
        let seq=120, now=1800000000000, clean=false;
        const w=worker(file,{site:()=>new Response(clean?media('found',seq):ad)});
        w.scope.Date=class extends Date { static now(){return now;} };
        await w.poll();
        clean=true;
        now+=2100;
        assert.doesNotMatch(await w.poll(),/found0\.ts/);
        now+=2100;
        assert.doesNotMatch(await w.poll(),/found0\.ts/);
        seq++;
        now+=2100;
        assert.equal(await w.poll(media('advert',seq,true)),media('found',seq));
        assert.equal(w.si.BackupScan.waiting,false);
        assert.equal(w.si.ActiveBackupPlayerType,'site');
    });
    test(file + ' skip an empty playlist, ENDLIST and a markerless ad tail',async()=>{
        for(const invalid of ['#EXTM3U\n', media('done')+'#EXT-X-ENDLIST\n',media('ad').replaceAll(',live',',Amazon|fixture')]){
            const w=worker(file,{site:invalid,embed:media('live')});
            assert.equal(await w.poll(),media('live'));
            assert.deepEqual(w.requests,['site','embed']);
        }
    });
    test(file + ' identical simultaneous polls share work, later requests still run',async()=>{
        const w=worker(file,{site:media('live')});
        const replies=await Promise.all([w.poll(),w.poll(),w.poll()]);
        assert.deepEqual(replies,[media('live'),media('live'),media('live')]);
        assert.deepEqual(w.requests,['site']);
        await w.poll();
        assert.equal(w.si.PendingMediaPolls.size,0);
        assert.deepEqual(w.requests,['site','site']);
    });
    test(file + ' a slow backup cannot overwrite a newer clean response',async()=>{
        let resolveVariant;
        const w=worker(file,{site:()=>new Promise(resolve=>{resolveVariant=resolve;})});
        const older=w.poll();
        const current=media('native',128);
        assert.equal(await w.poll(current),current);
        resolveVariant(new Response(media('stale')));
        assert.equal(await older,current);
        assert.equal(w.si.ActiveBackupPlayerType,null);
        assert.equal(w.si.PendingMediaPolls.size,0);
        assert.equal(w.messages.some(m=>m.key==='ReloadPlayer'),false);
    });
    test(file + ' a changed rendition must not receive the previous rendition body',async()=>{
        const w=worker(file,{site:media('live')});
        const next=url+'?rendition=2';
        w.scope.StreamInfosByUrl[next]=w.si;
        w.si.Urls[next]=w.si.Urls[url];
        const first=w.poll();
        const other=await w.scope.processM3U8(next,media('second',121),async()=>{throw Error('unexpected network');});
        assert.equal(other,media('second',121));
        assert.equal(await first,media('live'));
    });
    test(file + ' a long declared ad preserves rechecks for later in the break',async()=>{
        let now=1800000000000;
        const w=worker(file,{site:ad});
        w.scope.Date=class extends Date {static now(){return now;}};
        const dated=ad.replace('#EXTM3U\n','#EXTM3U\n#EXT-X-PROGRAM-DATE-TIME:2026-01-01T00:00:00.000Z\n');
        await w.poll(dated);
        const info=w.si.HeldSessionRecheck.sessions.get('site');
        info.adEnd=w.scope.getPlaylistEdgeMs(dated)+60000;
        now+=2100;
        await w.poll(dated);
        const calls=w.requests.length;
        now+=2100;
        await w.poll(dated);
        assert.equal(w.requests.length,calls);
        now+=12000;
        await w.poll(dated);
        assert.equal(w.requests.length,calls+1);
    });
    test(file + ' verifies two standbys in parallel and checks the active playlist first', async()=>{
        const pending = [];
        const hold = () => new Promise(resolve=>pending.push(resolve));
        const variants = {site:media('primary'), embed:hold, popout:hold};
        const w=worker(file,variants);
        assert.equal(await w.poll(),media('primary'));
        assert.equal(await w.poll(),media('primary'));
        const scan=w.si.BackupScan;
        assert.equal(pending.length,2);
        assert.equal(scan.reserves.size,0);
        pending[0](new Response(ad));
        pending[1](new Response(media('ready')));
        await scan.warming;
        assert.deepEqual([...scan.reserves.keys()],['popout']);
        variants.site=ad;
        assert.equal(await w.poll(),media('ready'));
        assert.equal(w.si.ActiveBackupPlayerType,'popout');
        assert.equal(w.messages.at(-1).isStrippingAdSegments,false);
        assert.deepEqual(w.requests,['site','site','embed','popout','site']);
        assert.ok(w.logs.some(m=>m.includes('Using verified standby')));
        assert.equal(scan.reserves.size,0);
    });
    test(file + ' an old reserve cannot override an ad on its latest poll', async()=>{
        let now=1800000000000;
        const variants={site:media('primary'),embed:media('other')};
        const w=worker(file,variants);
        w.scope.Date=class extends Date {static now(){return now;}};
        await w.poll(); await w.poll(); await w.si.BackupScan.warming;
        assert.equal(w.si.BackupScan.reserves.size,1);
        now+=1200;
        variants.site=variants.embed=ad;
        assert.doesNotMatch(await w.poll(),/other0\.ts|primary0\.ts/);
        assert.equal(w.si.BackupScan.waiting,true);
        assert.equal(w.requests.filter(t=>t==='embed').length,2);
    });
    test(file + ' delayed standby cannot change the next break',async()=>{
        let finish;
        const w=worker(file,{site:media('primary'),embed:()=>new Promise(resolve=>{finish=resolve;})});
        await w.poll(); await w.poll();
        const old=w.si.BackupScan;
        for(let i=0;i<3;i++)await w.poll(media('back',121+i));
        finish(new Response(media('late')));
        await old.warming;
        assert.equal(old.reserves.size,0);
        assert.equal(w.si.BackupScan,null);
        assert.equal(w.si.ActiveBackupPlayerType,null);
    });
    test(file + ' only two additional masters can be opened in the background', async()=>{
        const w=worker(file,{site:media('primary'),embed:null,popout:null,dashboard:null});
        let now=1800000000000,opens=0;
        w.scope.Date=class extends Date {static now(){return now;}};
        w.scope.getAccessToken=async (_,type)=>{
            opens++;
            return Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:type}}});
        };
        for(let i=0;i<10;i++){
            const seq=120+i;
            const result=await w.scope.processM3U8(url,media('advert',seq,true),async href=>{
                const target=new URL(href);
                return new Response(target.pathname.includes('/channel/hls/') ? master(target.searchParams.get('token')) :
                    media(target.pathname.slice(1,-5),seq));
            });
            assert.equal(result,media('site',seq));
            await w.si.BackupScan.warming;
            now+=2000;
        }
        assert.equal(opens,2);
        assert.equal(w.si.BackupScan.reserves.size,2);
    });
    test(file + ' stuck clock and stuck picture each cause one bounded player refresh',()=>{
        for(const mode of ['clock','picture','post-ad','paused','user','background','offline','ads','seeking','moving','vod','recent','noBackup']){
            let now=1800000000000,frames=42;
            const st={inAdBreak:mode!=='post-ad',adBreakEndedAt:now,hasLiveBackup:mode!=='noBackup',
                userPauseIntent:mode==='user',allBackupsAdLaden:mode==='ads',lastReloadAt:mode==='recent'?now:0};
            const video={currentTime:7,videoHeight:1080,readyState:4,paused:mode==='paused',seeking:mode==='seeking',
                playbackRate:1,getVideoPlaybackQuality:()=>({totalVideoFrames:frames})};
            const pm={player:{getHTMLVideoElement:()=>video,isPaused:()=>false},state:{props:{content:{type:mode==='vod'?'vod':'live'}}}};
            const calls=[];
            const check=vm.runInNewContext('('+extractFunction(file,'recoverFrozenLive')+')',{
                Date:{now:()=>now},playerBufferState:st,isOfflineNow:()=>mode==='offline', isDocumentHidden:()=>mode==='background',
                console:{log(){}},doTwitchPlayerTask:(...args)=>calls.push(args)
            });
            for(let i=0;i<=(mode==='recent'?14:60);i++){
                if(mode==='picture'||mode==='moving')video.currentTime++;
                if(mode==='moving')frames+=30;
                check(pm);
                if(i<(mode==='picture'?8:6))assert.equal(calls.length,0);
                now+=1000;
            }
            assert.deepEqual(calls,['clock','picture','post-ad'].includes(mode)?[[false,true,'early',true]]:[],mode);
        }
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
    for (const name of ['recoverFrozenLive','processM3U8','processMediaPoll','gqlRequest','getAccessToken','handleWorkerFetchRequest']) {
        const code = file => extractFunction(file,name).split('\n').filter(l => l.trim() && !l.trim().startsWith('//')).join('\n');
        assert.equal(code(ubo),code('vaft/vaft.user.js'));
    }
});
