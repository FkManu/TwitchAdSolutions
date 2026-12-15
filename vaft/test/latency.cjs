// Accelerated worker-only test. Times represent simulated media and network clocks, not measured video stalls.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const {worker,media,master,url} = require('./worker-fixture.cjs');
const types = ['site','site-IOS','channel_home_live','dashboard','popout','mobile_web','embed','autoplay'];
async function scenario(scope, profile, seconds, opens, candidate) {
    const start=1800000000000;
    let now=start, id=0, calls=0, variants=0, first=null;
    const queue=new Map();
    const later=(callback,ms)=>{queue.set(++id,{callback,at:now+ms});return id;};
    scope.setTimeout=later;
    scope.clearTimeout=key=>queue.delete(key);
    scope.Date=class extends Date {static now(){return now;}};
    scope.BackupPlayerTypes=types.slice(0,-1);
    scope.PreferLowQualityBackup=true;
    const si=scope.createStreamInfo('fixture',master('main'),'?lab=1');
    si.Urls[url]={ Resolution:'1920x1080',Codecs:'avc1.42c02a',FrameRate:60 };
    scope.StreamInfosByUrl[url]=si;
    if(profile.warm)for(const type of types)si.BackupEncodingsM3U8Cache[type]=master(type);
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    const wait=(signal)=>new Promise((resolve,reject)=>{
        const key=later(resolve,profile.rtt[calls++ % profile.rtt.length]);
        signal?.addEventListener('abort',()=>{queue.delete(key);reject(signal.reason);},{once:true});
    });
    scope.getAccessToken=async(_,type)=>{
        await wait();
        return Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:type}}});
    };
    const seq=()=>120+Math.floor((now-start)/2000);
    const network=async (href,{signal})=>{
        await wait(signal);
        const u=new URL(href);
        if(u.pathname.includes('/channel/hls/'))return new Response(master(u.searchParams.get('token')));
        const type=u.pathname.slice(1,-5);
        variants++;
        const ok=type===candidate && now-start>=opens*1000;
        return new Response(media(ok?'clean':'adv',seq(),!ok));
    };
    async function advance(limit){
        await tick();
        while(queue.size){
            const [key,event]=[...queue].sort((a,b)=>a[1].at-b[1].at)[0];
            if(event.at>limit)break;
            now=event.at;
            queue.delete(key);
            event.callback();
            await tick();
        }
    }
    for(let i=0;i<180;i++){
        const native=now-start>=seconds*1000;
        const t=now;
        let done=false;
        const result=scope.processM3U8(url,media(native?'back':'adv',seq(),!native),network);
        result.then(()=>{done=true;});
        await tick();
        while(!done){
            assert.ok(queue.size,'stuck without scheduled work');
            await advance(Math.min(...[...queue.values()].map(v=>v.at)));
        }
        const body=await result;
        if(body.includes('clean0.ts') || body.includes('back0.ts')){
            first=now-start;
            break;
        }
        assert.ok(scope.AdSegmentCache.has('https://local.invalid/adv0.ts'));
        const next=Math.max(t+profile.interval,now+50);
        await advance(next);
        now=next;
    }
    assert.ok(first!==null && first>=Math.min(seconds,opens)*1000);
    return {profile:profile.name,seconds,opens:Number.isFinite(opens)?opens:null,candidate,first,under20:first<=20000,calls,variants};
}
(async()=>{
    const rows=[];
    for(const file of ['vaft/vaft.user.js','vaft/vaft-ublock-origin.js']){
        const w=worker(file,{});
        for (const profile of [
            {name:'warm',warm:true,rtt:[65],interval:1000},
            {name:'cold',warm:false,rtt:[90,130,70],interval:1000},
            {name:'jitter',warm:false,rtt:[250,420,130,320,500,110],interval:2000}
        ])for(const duration of [30,60,120])for(const opens of [0,6,12,15,18,30,Infinity]){
            if(opens===duration)continue;
            for(const type of opens===Infinity?[null]:types){
                rows.push({file,...await scenario(w.scope,profile,duration,opens,type)});
            }
        }
    }
    if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(rows,null,2));
    console.table(Object.entries(Object.groupBy(rows,r=>r.profile+'-'+r.opens)).map(([group,items])=>({
        group,total:items.length,within20:items.filter(i=>i.under20).length,
        min:Math.min(...items.map(i=>i.first)),max:Math.max(...items.map(i=>i.first))
    })));
})().catch(err=>{console.error(err);process.exitCode=1;});
