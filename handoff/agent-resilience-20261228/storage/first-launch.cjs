'use strict'
// Test the normal exit boundary on non-sensitive text with a new isolated profile per trial.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process')
const test='public-storage-restart-probe-v1'
const common=['--disable-background-networking','--disable-component-update','--disable-sync','--disable-gpu']
if(process.versions.electron){
 const {app,safeStorage}=require('electron')
 const go=process.env.PHASE
 const root=process.env.CAOGEN_USER_DATA_DIR
 app.setPath('userData',root)
 const file=path.join(root,'test-public.bin')
 if(go==='prepare'){
  app.whenReady().then(()=>{
   const buf=safeStorage.encryptString(test)
   fs.writeSync(3,buf)
   app.quit()
  })
 }else{
 const t=Date.now()
 const report={beforeReady:!app.isReady(),primary:app.requestSingleInstanceLock()}
 const child=go==='cold'?spawnSync(process.execPath,[...common,'--user-data-dir='+root,__filename],{env:{...process.env,PHASE:'prepare'},stdio:['ignore','ignore','ignore','pipe'],timeout:4000,windowsHide:true}):null
 app.whenReady().then(()=>{
  report.ms=Date.now()-t
  if(go==='cold'){
    report.preflight=child.status
    try{report.matched=safeStorage.decryptString(child.output[3])===test}catch{report.matched=false}
    fs.writeFileSync(file,safeStorage.encryptString(test),{flag:'wx',flush:true})
  } else {
    try{report.matched=safeStorage.decryptString(fs.readFileSync(file))===test}catch{report.matched=false}
  }
  process.send(report,()=>{if(go==='read')app.quit()})
 })
 }
}else {
 const {profileEnvironment}=require(path.join(process.cwd(),'scripts/session-restart-loopback-required.cjs'))
 const bin=require(path.join(process.cwd(),'node_modules/electron'))
 async function phase(env,phase){
 const c=spawn(bin,[...common,'--user-data-dir='+env.CAOGEN_USER_DATA_DIR,__filename],{env:{...env,PHASE:phase},cwd:env.USERPROFILE,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']})
 const timer=setTimeout(()=>c.kill(),11000);let report={}
 c.on('message',m=>{report=m;if(phase==='cold')c.kill('SIGKILL')})
 return new Promise(resolve=>c.once('exit',(code,signal)=>{clearTimeout(timer);resolve({...report,code,signal})}))}
 async function testRun(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'eg-test-launch-')),env=profileEnvironment(dir,1)
 const write=await phase(env,'cold')
 const read=await phase(env,'read')
 return {write,read}
 }
 testRun().then(x=>console.log(JSON.stringify(x)))
}
