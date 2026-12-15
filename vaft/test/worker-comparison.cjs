const {chromium,firefox}=require(process.env.VAFT_LAB_PLAYWRIGHT || 'playwright');
const fs=require('node:fs');
const {read,extractFunction}=require('../../tests/extract.js');
const {master,media,url}=require('./worker-fixture.cjs');
const rows=[];
if(!process.argv[2]) throw Error('Pass the folder for 68.5.136.1 relative to the repo root');
async function compare(engineName,engine,exe) {
 const b=await engine.launch({executablePath:exe,headless:true,...(engine===chromium?{chromiumSandbox:true}:{})});
 try{
 const page=await b.newPage();
 await page.route('**/*',r=>r.abort());
 for(const dir of [process.argv[2]+'/','vaft/']) for (const file of ['vaft.user.js','vaft-ublock-origin.js']){
 const path=dir+file;
 const build=read(path).match(/\[FkManu ([\d.]+)\]/)?.[1];
 if (!build) throw Error('Missing VAFT version in '+path);
 const names=[...new Set([...read(path).matchAll(/\$\{(\w+)\.toString\(\)\}/g)].map(m=>m[1]))];
 const code=names.map(n=>extractFunction(path,n)).join('\n')+'\n'+media.toString()+'\nconst master='+master.toString()+';\nconst url='+JSON.stringify(url)+';\n';
 for (const mode of ['dead','allads','reject']){
 const fixture=function(mode){
    declareOptions(self);
    let reloads=0,gql=0,masters=0,variants=0,now=1800000000000;
    const send=self.postMessage.bind(self);
    self.postMessage=m=>{if(m.key==='ReloadPlayer')reloads++};
    self.console.log=()=>{};
    Date.now=()=>now;
    self.getAccessToken=async(c,ty)=>{gql++;now+=55;return mode==='reject'?new Response('',{status:403}):Response.json({data:{streamPlaybackAccessToken:{signature:'fixture',value:ty}}})};
    let text;
    const network=async target=>{
        now+=55;
        if(target.includes('/channel/hls/')){masters++;return new Response(master(new URL(target).searchParams.get('token')))}
        variants++;
        return mode==='dead'?new Response('',{status:503}):new Response(text);
    };
    const si=createStreamInfo('fixture',master('main'),'?lab=1');
    si.Urls[url]={ Resolution:'1920x1080',Codecs:'avc1.42c02a',FrameRate:60 };
    StreamInfosByUrl[url]=si;
    (async()=>{
        for(let i=0;i<34;i++){
            now+=1000;
            text=i<30?media('adv',120+i,true):media('back',120+i);
            await processM3U8(url,text,network);
        }
        send({gql,masters,variants,total:gql+masters+variants,reloads,ended:!si.IsShowingAd});
    })().catch(e=>send({error:e.message}));
 };
 const result=await page.evaluate(source=>new Promise((resolve,reject)=>{
    const u=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    const w=new Worker(u);
    w.onmessage=e=>{resolve(e.data);w.terminate();URL.revokeObjectURL(u)};
    w.onerror=e=>reject(Error(e.message));
    setTimeout(()=>reject(Error('timeout')),10000)
 }),code+'\n('+fixture.toString()+')('+JSON.stringify(mode)+');');
 rows.push({engineName,file,build,mode,...result});
 }
 }
 }finally{await b.close()}
}
Promise.all([
    compare('chrome',chromium,chromium.executablePath()),
    compare('firefox',firefox,firefox.executablePath()),
    compare('opera',chromium,process.env.VAFT_LAB_OPERA)
]).then(()=>{
    console.table(rows);
    if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(rows,null,2));
    if(rows.length!==36 || rows.some(row=>!row.ended || row.error))process.exitCode=1;
}).catch(e=>{console.error(e.message);process.exitCode=1;});
