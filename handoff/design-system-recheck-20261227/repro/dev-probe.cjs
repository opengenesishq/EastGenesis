'use strict'
// Windows. Run from a new project copy. No credentials or workspace sessions are inherited.
// node dev-probe.cjs <new-folder> [test-case-filename]
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net'),{spawn}=require('node:child_process'),pp=require('puppeteer-core')
const delay=ms=>new Promise(ok=>setTimeout(ok,ms))
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
const base=p.resolve(process.argv[2]),tmp=fs.mkdtempSync(p.join(os.tmpdir(),'eg-probe-'))
fs.mkdirSync(base,{recursive:false})
for(const k of ['TEMP','TMP','USERPROFILE','HOME','LOCALAPPDATA','APPDATA','CAOGEN_USER_DATA_DIR','CAOGEN_MEMORY_DIR']){
 env[k]=p.join(tmp,k==='HOME'?'USERPROFILE':k)
 fs.mkdirSync(env[k],{recursive:true})
}
for (const name of ['Downloads','Documents','Desktop','Pictures','Videos','Music','AppData/Local','AppData/Roaming'])fs.mkdirSync(p.join(env.USERPROFILE,name),{recursive:true})
Object.assign(env,{CAOGEN_RUN_REAL_PROVIDER:'',CAOGEN_DISABLE_GPU:'1',ELECTRON_NO_ATTACH_CONSOLE:'1',NO_COLOR:'1',npm_config_offline:'true',npm_config_update_notifier:'false'})
const result={mode:'Stock electron-vite dev CLI, project configuration, loopback only. New temporary user profile. No real tasks or approvals.',events:[],errors:[],warnings:[],blocked:0}
const log=msg=>{console.log(msg);result.events.push(msg)}
const save=()=>fs.writeFileSync(p.join(base,'result.json'),JSON.stringify(result,null,2)+'\n')
const red=s=>s.split('\n')[0].replace(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/g,'<local>').replace(/[A-Za-z]:[\\/][^\s]*|file:\/\/\/[^\s]*/g,'<local>').slice(0,240)
const shot=(page,name)=>page.screenshot({path:p.join(base,name+'.png')})
async function main(){
 const sr=net.createServer()
 await new Promise((ok,no)=>sr.on('error',no).listen(0,'127.0.0.1',ok))
 const port=sr.address().port
 await new Promise(ok=>sr.close(ok))
 const browserURL='http://127.0.0.1:'+port
 const runner=spawn(process.execPath,['node_modules/electron-vite/bin/electron-vite.js','dev','--remoteDebuggingPort',String(port),'--','--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]'],{env,cwd:process.cwd(),stdio:['ignore','pipe','pipe'],windowsHide:true})
 let app,buf=''
 for(const pipe of [runner.stdout,runner.stderr])pipe.on('data',b=>{buf=(buf+b.toString()).slice(-14000)})
 try{
  for(let i=0;i<480;i++){
    if(runner.exitCode!==null)throw Error('Electron-vite ended '+runner.exitCode)
    try {if((await fetch(browserURL+'/json/version')).ok){app=await pp.connect({browserURL,defaultViewport:null});break}}catch{}
    await delay(210)
  }
  if(!app)throw Error('Unable to attach to the disposable development build')
  let page
  for(let i=0;i<120&&!page;i++){
    page=(await app.pages()).find(t=>/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(t.url()))
    if(!page)await delay(200)
  }
  if(!page)throw Error('No local development renderer')
  const baseOrigin=new URL(page.url()).origin
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(?:data|blob|about):/.test(r.url())||r.url().startsWith(baseOrigin+'/'))r.continue().catch(()=>{});else {result.blocked++;r.abort().catch(()=>{})}})
  page.on('pageerror',e=>{const t=red(e.message||e.name);if(result.errors.length<8&&!result.errors.includes(t))result.errors.push(t)})
  page.on('console',msg=>{
    const t=red(msg.text())
    if(['warn','error','warning'].includes(msg.type())&&result.warnings.length<12&&!result.warnings.includes(t))result.warnings.push(t)
    if(t.startsWith('num option type:'))(result.numericEvents??=[]).push(t)
  })
  page.setDefaultTimeout(14000)
  const size=async(w,h)=>{await page.setViewport({width:w,height:h,deviceScaleFactor:1});await delay(240)}
  const keys=async()=>{await page.keyboard.down('Control');await page.keyboard.down('Shift');await page.keyboard.press('KeyD');await page.keyboard.up('Shift');await page.keyboard.up('Control');await delay(255)}
  const ready=async()=>{let ok=true;try{await page.waitForSelector('#root .app',{timeout:20000})}catch{ok=false}await delay(640);return ok}
  const snap=async name=>{
   const v=await page.evaluate(()=>{
    const f=Object.getOwnPropertyDescriptor(window,'egShowcase')
    return {app:!!document.querySelector('#root .app'),onboarding:!!document.querySelector('.first-launch-onboarding'),devClient:performance.getEntriesByType('resource').some(e=>e.name.includes('/@vite/client')),hasModule:performance.getEntriesByType('resource').some(e=>e.name.includes('/showcase-mount')),own:!!f,setter:!!f?.set,flag:window.egShowcase??null,hosts:document.querySelectorAll('#eg-showcase-host').length,showcases:document.querySelectorAll('.eg-ds-root').length,hasErrorOverlay:!!document.querySelector('vite-error-overlay')}
   })
   ;(result.entry??={})[name]=v;save()
   console.log(name,v.app,v.hasModule,v.setter,v.flag,v.hosts,v.showcases);return v
  }
  const context={delay,page,base,result,keys,size,snap,ready,log,save,shot:n=>shot(page,n)}
  await size(1320,860)
  result.electron=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
  if(process.argv[3])await require(p.resolve(process.argv[3]))(context)
  else {
    await ready();await snap('cold');await shot(page,'cold')
    await page.reload({waitUntil:'domcontentloaded',timeout:40000});await ready();await snap('reload')
    console.log(JSON.stringify(result))
  }
  result.complete=true
 }catch(e){console.error(e.stack);result.complete=false;process.exitCode=1}
 finally{
  if(app)await app.close().catch(()=>{})
  for(let i=0;i<40&&runner.exitCode===null;i++)await delay(150)
  if(runner.exitCode===null){runner.kill();result.exit='stopped CLI'}else result.exit=runner.exitCode
  if(!result.complete)console.error(buf.slice(-1700))
  save()
 }
}
main().catch(e=>{console.error(e.message);save();process.exitCode=1})
