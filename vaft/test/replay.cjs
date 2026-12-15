const fs=require('node:fs'),path=require('node:path');
const { worker, media, master, url } = require('./worker-fixture.cjs');
// The logical clock models request counts. Network and page responses are synthetic.
async function run(mode,file,fixture){
  const w=worker(file,{}),s=w.scope;
  const types=['site','site-IOS','channel_home_live','dashboard','popout','mobile_web','embed','autoplay'];
  s.BackupPlayerTypes=types.slice(0,-1);s.PreferLowQualityBackup=true;
  let now=1800000000000,queries=0,masters=0,variants=0,step=0,t,waits=0,firstGood=null,cleanPolls=0;
  s.Date=class extends Date{static now(){return now}};
  s.fetch=async()=>new Response('');
  s.getAccessToken=async(c,ty)=>{queries++;now+=mode==='slow'?380:55;return mode==='reject'?new Response('',{status:403}):Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:ty}}})};
  const real=async href=>{
    now+=mode==='slow'?380:55;
    const target=new URL(href);
    if(target.pathname.includes('/channel/hls/')){masters++;return new Response(master(target.searchParams.get('token')))}
    variants++;
    if(mode==='dead')return new Response('',{status:503});
    if(mode==='invalid')return new Response('#EXTM3U\n#EXT-X-ENDLIST\n');
    if(mode==='delayed'&&step>=6&&target.pathname.includes('embed'))return new Response(media('clean',120+step));
    return new Response(t);
  };
  const playlist=fixture?JSON.parse(fs.readFileSync(fixture,'utf8')).mediaPolls:[...Array.from({length:30},(_,i)=>media('adv',120+i,true)),...Array.from({length:4},(_,i)=>media('back',150+i))];
  for(t of playlist){
    if(mode==='slow')now+=200;
    else now+=1000;
    const start=now;
    const result=await s.processM3U8(url,t,real);
    waits=Math.max(waits,now-start);
    if(result.includes('clean0.ts')&&firstGood===null)firstGood=step;
    if(!w.si.IsShowingAd)cleanPolls++;
    step++;
  }
  return {mode,fixture:fixture?path.basename(fixture):undefined,polls:step,queries,masters,variants,maxLogicalWait:waits,cleanPolls,firstGood,reloads:w.messages.filter(m=>m.key==='ReloadPlayer').length,ended:!w.si.IsShowingAd,holds:w.logs.filter(m=>m.includes('Search suspended')).length};
}
(async()=>{
  const results=[];
  const file=process.argv[2] || 'vaft/vaft.user.js';
  for(const mode of ['reject','dead','invalid','allads','slow','delayed']) results.push(await run(mode,file));
  if(process.argv[4]) for(const f of ['midroll-complete30-2026-12-02.json','midroll-2adpod-2026-12-03.json','midroll-rotation-2026-12-03.json'])results.push(await run('replay',file,path.resolve(process.argv[4],f)));
  console.table(results);
  if(results.some(r=>!r.ended))process.exitCode=1;
  if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(results,null,2))
})();
