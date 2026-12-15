// Exercise the real refresh decision and setSrc path without contacting Twitch.
const fs = require('node:fs');
const { extractFunction } = require('../../tests/extract');
const { chromium, firefox } = require(process.env.VAFT_LAB_PLAYWRIGHT || 'playwright');
function fixture(mode) {
    let now=1800000000000, frames=600, restarts=0, plays=0;
    const Date={now:()=>now}, setTimeout=()=>0, document={};
    const playerBufferState={inAdBreak:mode!=='post',adBreakEndedAt:now,hasLiveBackup:true,allBackupsAdLaden:mode==='ads'};
    const video={currentTime:12,videoHeight:1080,readyState:4,paused:mode==='pause',muted:true,
        playbackRate:1,seekable:{length:1,end:()=>video.currentTime+1},getVideoPlaybackQuality:()=>({totalVideoFrames:frames})};
    const pm={player:{getHTMLVideoElement:()=>video,isPaused:()=>video.paused,play:()=>{plays++;}},
        state:{props:{content:{type:'live'}},setSrc:options=>{if(options.isNewMediaPlayerInstance)restarts++;}}};
    const isOfflineNow=()=>mode==='offline', isDocumentHidden=()=>mode==='hidden', getPlayerAndState=()=>pm;
    const getPlayerVideoElement=()=>video, postTwitchWorkerMessage=()=>{}, describeFfzForLog=()=>'', iosSoftReload=false;
    const localStorage={getItem:()=>null}, localStorageHookFailed=false;
    // INJECT
    let at=null;
    for(let i=0;i<60;i++){
        if(mode==='picture'||mode==='playing')video.currentTime++;
        if(mode==='playing')frames+=30;
        recoverFrozenLive(pm);
        if(restarts && at===null)at=i;
        now+=1000;
    }
    const expected=['picture','clock','post'].includes(mode);
    return {mode,restarts,plays,at,passed:restarts===Number(expected) && plays===restarts && at===(expected?(mode==='picture'?8:6):null)};
}
async function run(name,engine,exe) {
    const browser=await engine.launch({executablePath:exe,headless:true,...(engine===chromium?{chromiumSandbox:true}:{})});
    try{
        const page=await browser.newPage();
        await page.route('**/*',r=>r.abort());
        const results=[];
        for(const file of ['vaft/vaft.user.js','vaft/vaft-ublock-origin.js']){
            const functions=['recoverFrozenLive','doTwitchPlayerTask'].map(n=>extractFunction(file,n)).join('\n');
            const source=fixture.toString().replace('// INJECT',()=>functions);
            await page.addScriptTag({content:'window.checkRecovery = '+source+';'});
            for(const mode of ['clock','picture','post','playing','ads','pause','hidden','offline']){
                results.push({name,file,...await page.evaluate(m=>window.checkRecovery(m),mode)});
            }
        }
        return results;
    }finally{await browser.close();}
}
(async()=>{
    const rows=(await Promise.all([run('chrome',chromium,chromium.executablePath()),run('opera',chromium,process.env.VAFT_LAB_OPERA),run('firefox',firefox)])).flat();
    if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(rows,null,2));
    console.log(rows.filter(r=>r.passed).length+'/'+rows.length);
    if(rows.some(r=>!r.passed))process.exitCode=1;
})().catch(err=>{console.error(err);process.exitCode=1;});
