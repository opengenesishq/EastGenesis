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
(async()=>{try{for(let i=0;i<5;i++){await open();await p.waitForSelector('.first-launch-onboarding-title',{visible:true});await wait(1000);const c=await b.target().createCDPSession();const {processInfo}=await c.send('SystemInfo.getProcessInfo');const ids=processInfo.map(x=>x.id);const a=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command','Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | Select-Object WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress'],{encoding:'utf8'}));run.times[i].workingMiB=Math.round(a.reduce((x,y)=>x+y.WorkingSet64,0)/1048576);run.times[i].privateMiB=Math.round(a.reduce((x,y)=>x+y.PrivateMemorySize64,0)/1048576);run.times[i].processes=a.length;await close()}}catch(e){run.fatal=e.message}finally{fs.writeFileSync(path.join(base,'performance.json'),JSON.stringify(run,null,2))}})()