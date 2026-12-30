'use strict'
// Only a constant public test string and new disposable profiles. Never read system or profile state.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), {spawn}=require('node:child_process')
const test='public-storage-restart-probe-v1'
if (process.versions.electron) {
 const {app,safeStorage,session} = require('electron')
 app.setPath('userData',process.env.CAOGEN_USER_DATA_DIR)
 app.disableHardwareAcceleration()
 app.whenReady().then(async()=>{
 const go = process.env.PHASE
 const report={available:safeStorage.isEncryptionAvailable()}
 const file=path.join(process.env.CAOGEN_USER_DATA_DIR,'test-public.bin')
 try{
 if(go==='read') {
  try{report.after=safeStorage.decryptString(fs.readFileSync(file))===test}catch{report.after=false}
  try{report.afterAsync=(await safeStorage.decryptStringAsync(fs.readFileSync(file))).result===test}catch{report.afterAsync=false}
 }else{
 const buf=go==='async' ? await safeStorage.encryptStringAsync(test) : safeStorage.encryptString(test)
 fs.writeFileSync(file,buf,{flush:true,flag:'wx'})
 report.before=safeStorage.decryptString(buf)===test
 if(go==='flush')session.defaultSession.flushStorageData()
 if(go==='wait')await new Promise(r=>setTimeout(r,13500))
 }
 }catch{report.error=true}
 process.send(report,()=>{if(go==='read'||go==='normal')app.quit()})
 }).catch(()=>app.exit(2))
} else {
 const {profileEnvironment}=require(path.join(process.cwd(),'scripts/session-restart-loopback-required.cjs'))
 const bin=require(path.join(process.cwd(),'node_modules/electron'))
 async function phase(env,phase){
  const child=spawn(bin,['--disable-background-networking','--disable-component-update','--disable-sync','--disable-gpu','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,__filename],{cwd:env.USERPROFILE,env:{...env,PHASE:phase},windowsHide:true,stdio:['ignore','ignore','ignore','ipc']})
  const timer=setTimeout(()=>child.kill(),29000)
  let report={}
  child.on('message',m=>{report=m;if(!['read','normal'].includes(phase))child.kill('SIGKILL')})
  return new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>{clearTimeout(timer);resolve({...report,code,signal})});child.on('error',reject)})
 }
 async function run(mode){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'eg-test-public-')),env=profileEnvironment(dir,1)
  const write=await phase(env,mode)
  const read=await phase(env,'read')
  return {mode,write,read}
 }
 Promise.all(['now','normal','async','wait','flush'].map(run)).then(x=>{const str=JSON.stringify(x,null,2);fs.writeFileSync(path.join(__dirname,'isolation.json'),str,{flag:'wx'});console.log(str)})
}
