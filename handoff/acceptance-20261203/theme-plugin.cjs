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
(async()=>{try{await open();p.setDefaultTimeout(12000);const a=[];for(const mode of ['dark','light','system']){await p.evaluate(m=>window.agentDesk.updateSettings({theme:m}),mode);await p.reload({waitUntil:'domcontentloaded'});await p.waitForSelector('.first-launch-onboarding-cta',{timeout:20000});if(mode==='system'){for(const v of ['dark','light']){await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:v}]);await wait(180);a.push([mode,v,await geometry()])}}else a.push([mode,await geometry()])}run.observations.themes=a;await p.setViewport({width:1280,height:720});await click('.first-launch-onboarding-skip');await click('[data-sidebar-action="personal-menu"]');await click('[data-sidebar-action="settings"]');const textclick=async(t)=>{const els=await p.$$('button');for(const e of els){if(await e.isVisible()&&(await e.evaluate(x=>x.innerText.trim()))===t){await e.click();await wait(250);return}}throw Error('button not found '+t)};await textclick('插件 / 技能');await textclick('管理插件、技能与 MCP');await p.waitForSelector('.plugin-registry-panel',{visible:true,timeout:10000});await shot('plugin-registry');run.observations.plugin=await p.$eval('.plugin-registry-panel',e=>e.innerText.slice(0,450));}catch(e){run.fatal=e.message}finally{try{await close()}catch{}fs.writeFileSync(path.join(base,'theme-plugin.json'),JSON.stringify(run,null,2))}})()