'use strict'
// Test-only hook installed synchronously in an isolated copy of the desktop fixture.
// No application profile is opened here. Only the product sets userData.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const cp = require('node:child_process')
const { app } = require('electron')
const e = process.env
const sandbox = path.resolve(__dirname, '..', 'drive', 'temp')
const profile = e.CAOGEN_USER_DATA_DIR
const base = path.dirname(profile)
assert.equal(process.platform,'win32')
assert.equal(path.dirname(base),sandbox)
assert.match(path.basename(base),/^eg-first-save-[a-zA-Z0-9]+$/)
assert.equal(path.basename(profile),'CAOGEN_USER_DATA_DIR')
assert.equal(process.cwd(),path.join(base,'USERPROFILE'))
for (const key of ['APPDATA','LOCALAPPDATA','USERPROFILE','TEMP','TMP','CAOGEN_USER_DATA_DIR']) {
  assert.equal(e[key],path.join(base,key))
  assert.equal(fs.realpathSync(e[key]),e[key])
}
assert.equal(e.HOME,e.USERPROFILE)
assert(!app.isReady())
const phase = e.EG_FIXTURE_PHASE
assert(['initial','restart'].includes(phase))
const audit = path.join(base,'isolation-'+phase+'.jsonl')
const events = []
function record(kind, values={}) {
  const event = {kind,...values}
  events.push(event)
  fs.writeFileSync(audit, JSON.stringify(event)+'\n', { flag:events.length===1?'wx':'a' })
}
function check(ok, label){
  if(!ok){record('stopped',{label}); app.exit(7); throw new Error('Isolation guard rejected '+label)}
}
const locations = {appData:e.APPDATA,home:e.USERPROFILE,temp:e.TEMP,
   logs:path.join(base,'logs'),crashDumps:path.join(base,'dumps')}
for(const name of ['desktop','documents','downloads','pictures','videos','music']){
  locations[name]=path.join(e.USERPROFILE,name[0].toUpperCase()+name.slice(1))
}
for(const [name, value] of Object.entries(locations)){
  fs.mkdirSync(value,{recursive:true})
  app.setPath(name,value)
  check(app.getPath(name)===value,'redirect-'+name)
}
check(!process.argv.some(s=>/^--user-data-dir(?:=|$)/i.test(s))&&!app.commandLine.hasSwitch('user-data-dir'),'flag-present')
check(!e.EG_STORAGE_INITIALIZER,'unexpected-initializer')
if(phase==='initial')check(fs.readdirSync(profile).length===0,'not-empty')
record('guard',{ready:app.isReady(),mainUserDataArg:false,appDataRedirected:true,homeRedirected:true,logsRedirected:true,crashDumpsRedirected:true,isolatedRoots:Object.keys(locations).length,initialEmpty:phase==='initial'?true:null})
const redirect=app.setPath.bind(app)
let productSet=false
app.setPath=(name,value)=>{
  if(name==='userData'||name==='sessionData')check(value===profile,'profile-mismatch')
  if(name==='appData')check(value===e.APPDATA,'appdata-mismatch')
  const r=redirect(name,value)
  if(name==='userData'){
    productSet=true
    check(app.getPath('userData')===profile,'user-data')
    check(app.getPath('sessionData')===profile,'session-data')
    record('profile',{setByProduct:true,userDataMatches:true,sessionDataMatches:true})
  }
  return r
}
function verify(){
  check(productSet,'user-data-not-set')
  check(app.getPath('userData')===profile&&app.getPath('sessionData')===profile,'profile-changed')
  check(app.getPath('appData')===e.APPDATA,'appdata-changed')
  check(!app.commandLine.hasSwitch('user-data-dir'),'command-line-changed')
}
const lock=app.requestSingleInstanceLock.bind(app)
app.requestSingleInstanceLock=(...args)=>{
  verify()
  const owned=lock(...args)
  record('lock',{owned,beforeReady:!app.isReady()})
  check(owned,'not-owner')
  return owned
}
const spawn=cp.spawnSync
cp.spawnSync=(exe,args,opt)=>{
  if(exe===process.execPath && opt?.env?.EG_STORAGE_INITIALIZER==='1'){
    verify()
    check(phase==='initial'&& !app.isReady(),'unexpected-helper')
    check(opt.env.CAOGEN_USER_DATA_DIR===profile && opt.env.APPDATA===e.APPDATA && opt.env.LOCALAPPDATA===e.LOCALAPPDATA && opt.env.USERPROFILE===e.USERPROFILE,'helper-environment')
    check(args.includes('--user-data-dir='+profile)&&args.includes(path.resolve(__dirname,'../out/main/index.js')),'helper-destination')
    check(!opt.env.EG_DESKTOP_SCRIPT&&!opt.env.EG_LOOPBACK_PORT,'helper-environment-leak')
    const t=Date.now()
    const result=spawn(exe,args,opt)
    record('helper',{ownProfile:true,delegatedByProduct:true,helperUserDataArg:true,beforeReady:!app.isReady(),exitCode:result.status,timeout:Boolean(result.error),elapsedMs:Date.now()-t})
    return result
  }
  return spawn(exe,args,opt)
}
app.once('ready',()=>{
  verify()
  record('ready',{profileMatches:true,mainUserDataArg:false,packaged:app.isPackaged,elapsedMs:Math.round(process.uptime()*1000)})
})
module.exports={
  verify,
  block:()=>record('external-blocked')
}
