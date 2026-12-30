const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const {spawn,execFileSync} = require('node:child_process'), net = require('node:net')
const puppeteer = require('puppeteer-core')
const base = __dirname, wait = n=>new Promise(r=>setTimeout(r,n))
const run = {errors:[],observations:{},times:[]}
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'eg-acceptance-'))
const exe=process.argv[2]||path.resolve('dist/win-unpacked/EastGenesis.exe')
let b,p,child
async function probe(k,f){try{run.observations[k]=await f()}catch(e){run.observations[k]={testError:e.message}}fs.writeFileSync(path.join(base,'observations.json'),JSON.stringify(run,null,2))}
async function open(){
 const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r))
 const t=performance.now();child=spawn(exe,['--remote-debugging-port='+port,'--user-data-dir',dir],{stdio:'ignore',env:{...process.env,CAOGEN_USER_DATA_DIR:dir,CAOGEN_MEMORY_DIR:path.join(dir,'memory'),OPENAI_API_KEY:'',ANTHROPIC_API_KEY:''}})
 let info;for(let i=0;i<200;i++){try{info=await (await fetch('http://127.0.0.1:'+port+'/json/version')).json();break}catch{await wait(30)}}
 b=await puppeteer.connect({browserWSEndpoint:info.webSocketDebuggerUrl,defaultViewport:null})
 for(let i=0;i<200;i++){p=(await b.pages()).find(x=>x.url().startsWith('file:'));if(p)break;await wait(30)}
 p.on('pageerror',e=>run.errors.push({type:'pageerror',message:e.message}));p.on('console',e=>{if(e.type()==='error')run.errors.push({type:'console.error',message:e.text()})})
 await p.waitForSelector('.first-launch-onboarding,.welcome-composer-input',{visible:true,timeout:16000});run.times.push({usableMs:Math.round(performance.now()-t),paints:await p.evaluate(()=>performance.getEntriesByType('paint').map(q=>[q.name,q.startTime]))})
 p.setDefaultTimeout(6000)
}
async function close(){try{await b.close()}catch{}await wait(500);if(child.exitCode===null)child.kill();await wait(450)}
async function shot(n){await p.screenshot({path:path.join(base,n+'.png')})}
async function rect(sel){return p.$eval(sel,e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return {x:r.x,y:r.y,w:r.width,h:r.height,font:s.fontSize,bg:s.backgroundImage,text:e.innerText?.slice(0,130)}})}
async function settings(o){await p.evaluate(o=>window.agentDesk.updateSettings(o),o);await p.reload();await p.waitForSelector('.first-launch-onboarding-title,.welcome-composer-input',{visible:true,timeout:15000});await wait(350)}
async function click(s){await p.waitForSelector(s,{visible:true});await p.click(s);await wait(150)}
async function geometry(){return p.evaluate(()=>({viewport:[innerWidth,innerHeight],scroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],theme:document.documentElement.dataset.theme}))}


(async()=>{
 try{
  await open()
  for (const [width,height] of [[1920,1080],[900,600],[1280,720]]){
   await p.setViewport({width,height});await wait(240)
   await probe('guide'+width,async()=>{
    await shot('guide-'+width)
    return p.evaluate(()=>{
     const boxes={}
     for(const name of ['first-launch-onboarding','first-launch-onboarding-center','first-launch-onboarding-title','first-launch-onboarding-example-chip','experience-pane','welcome','main']){
      const el=document.querySelector('.'+name)
      if(el){const r=el.getBoundingClientRect();boxes[name]=[r.x,r.y,r.width,r.height,el.scrollHeight].map(Math.round)}
     }
     return boxes
    })
   })
  }
  await probe('keyboard',async()=>{const inside=[];for(let i=0;i<14;i++){inside.push(await p.evaluate(()=>!!document.activeElement.closest('[aria-modal=true]')));await p.keyboard.press('Tab')}return {inside:inside.filter(Boolean).length,total:inside.length}})
  await probe('examples',async()=>{let checks=[];for(let i=0;i<3;i++){let sel='.first-launch-onboarding-example-chip';const e=(await p.$$(sel))[i];const prompt=await e.evaluate(el=>el.textContent);await e.click();await p.waitForSelector('.provider-editor-back',{visible:true});if(i==0)await shot('setup');await click('.provider-editor-back');const text=await p.$eval('.welcome-composer-input',el=>el.value);checks.push({prompt,matches:prompt===text})}return checks})
  await probe('workspace',async()=>{await click('.first-launch-onboarding-skip');await wait(170);await shot('workspace');return p.evaluate(()=>['.main','.experience-pane','.experience-session','.welcome','.welcome-composer-input'].map(s=>{let el=document.querySelector(s),r=el.getBoundingClientRect();return [s,Math.round(r.y),Math.round(r.height),Math.round(r.bottom)]}))})
  await probe('provider',()=>p.evaluate(async()=>{let a=window.agentDesk;await a.createProvider({name:'review-isolated',engine:'openai',baseUrl:'http://127.0.0.1:19855/v1',token:'test-only-ephemeral',models:['qa-local-model']});const q=(await a.listProviders()).find(x=>x.name==='review-isolated');return {storage:q.credentialStorage,token:q.hasToken,ready:q.ready}}))
  await close();await open()
  await probe('restart',()=>p.evaluate(async()=>{const q=(await window.agentDesk.listProviders()).find(x=>x.name==='review-isolated');return {storage:q.credentialStorage,token:q.hasToken,ready:q.ready}}))
 }catch(e){run.fatal=e.message}finally{await close();fs.writeFileSync(path.join(base,'observations.json'),JSON.stringify(run,null,2));console.log(JSON.stringify(run))}
})()
