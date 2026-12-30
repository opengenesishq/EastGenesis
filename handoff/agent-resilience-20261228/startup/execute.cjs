'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const hash=n=>crypto.createHash('sha256').update(fs.readFileSync(n)).digest('hex')
const start=Date.now(),root=fs.realpathSync(process.argv[2])
assert.equal(path.dirname(root),fs.realpathSync(os.tmpdir()))
assert.match(path.basename(root),/^eg-model-resume-1228-[a-f0-9]+$/)
const destination=process.argv[3]
assert.match(destination,/^run-[a-z0-9-]+$/)
const output=path.resolve(__dirname,destination)
assert(!fs.existsSync(output))
const edits=require(path.join(root,'edits.json'))
const frozen=require('./frozen.json')
const inputs={...frozen.sha256,...edits}
function verify(){
 for(const [name,sha] of Object.entries(inputs))assert.equal(hash(path.join(root,name)),sha,name)
 for(const n of ['session-restart-loopback-required','chat-revision-interrupted-loopback-required']){
   const text=fs.readFileSync(path.join(root,'scripts',n+'.cjs'),'utf8')
   assert(!text.includes('--user-data-dir')&&text.includes('EG_FIXTURE_PHASE'))
 }
 const main=fs.readFileSync(path.join(root,'out/main/desktop.js'),'utf8')
 const launcher=fs.readFileSync(path.join(root,'out/main/index.js'),'utf8')
 assert(launcher.includes('require("./desktop.js")')&&launcher.includes('getSwitchValue("user-data-dir")'))
 const init=main.indexOf('electron.app.setPath("userData", process.env.CAOGEN_USER_DATA_DIR')
 assert(init>=0&&init<main.indexOf('electron.app.requestSingleInstanceLock()'))
 assert(main.includes('path.join(__dirname, "index.js")'))
}
verify()
const drive=path.join(root,'drive'),temp=path.join(drive,'temp')
const env=Object.fromEntries(Object.entries(process.env).filter(([key]) =>
 /^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(key)))
Object.assign(env,{TEMP:temp,TMP:temp,HOME:path.join(drive,'home'),USERPROFILE:path.join(drive,'home'),
  APPDATA:path.join(drive,'roam'),LOCALAPPDATA:path.join(drive,'local'),NPM_CONFIG_CACHE:path.join(drive,'cache'),NPM_CONFIG_OFFLINE:'true'})
const old=fs.readdirSync(temp)
const child=cp.spawnSync(process.execPath,['scripts/provider-first-save-restart-loopback-required.cjs',output],{windowsHide:true,encoding:'utf8',cwd:root,env,timeout:105000,maxBuffer:65536})
verify()
const candidates=fs.readdirSync(temp).filter(n=>!old.includes(n)&&n.startsWith('eg-first-save-'))
assert.equal(candidates.length,1)
const dir=path.join(temp,candidates[0])
const audits={}
for(const phase of ['initial','restart']){
  const file=path.join(dir,'isolation-'+phase+'.jsonl')
  if(fs.existsSync(file)){
    const lines=fs.readFileSync(file,'utf8').trim().split('\n').map(json=>JSON.parse(json))
    assert(lines.every(row=>typeof row.kind==='string'&&Object.values(row).every(v=>typeof v!=='string'||/^[a-zA-Z0-9-]+$/.test(v))))
    audits[phase]=lines
  }
}
const info={startedAt:new Date(start).toISOString(),elapsedMs:Date.now()-start,code:child.status,signal:child.signal,
  mode:'Windows Electron built application. Parent arguments omit user-data-dir, built-in storage helper unchanged.',
  changedFixtures:edits,verifiedFiles:Object.keys(inputs).length,initialAndRestart:audits}
assert(fs.existsSync(output))
fs.writeFileSync(path.join(output,'isolation.json'),JSON.stringify(info,null,2)+'\n',{flag:'wx'})
console.log(info.code,info.elapsedMs,JSON.stringify(audits))
if(child.status!==0)process.exitCode=1
