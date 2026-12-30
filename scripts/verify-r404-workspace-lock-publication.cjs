'use strict'
// Only the lock module sees injected read faults. Both public boundaries use real
// empty projects in disposable directories. No migrations, GUI or commands.
const fs=require('node:fs'),io=require('node:fs/promises'),os=require('node:os')
const {join}=require('node:path'),{Module}=require('node:module')
const delay=require('node:timers/promises').setTimeout
const assert=require('node:assert/strict')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(process.cwd(),'tmp','r404')
fs.mkdirSync(base,{recursive:true})
const root=fs.mkdtempSync(join(base,'lock-publication-'))
const win=process.platform==='win32'
let test
const original=Module._load
function check(file,syscall) {
  if(file!==test.target||test.entered||test.phase!==syscall||test.denied>=test.count)return
  test.denied++
  if(test.replace) {
    const next=JSON.parse(fs.readFileSync(file,'utf8'))
    next.token='successor'
    fs.writeFileSync(file,JSON.stringify(next)+'\n')
  }
  throw Object.assign(Error('synthetic publication denial'),{syscall,code:test.code})
}
Module._load=function(name,parent,...args) {
  const loaded=original.call(this,name,parent,...args)
  if(name!=='node:fs/promises'||!parent?.filename.endsWith('ledger-shadow-lock.ts'))return loaded
  return {...loaded,
    async open(file,flags,...rest) {
      if(file===test.target&&typeof flags==='number'&&(flags&fs.constants.O_EXCL))test.opens++
      return loaded.open(file,flags,...rest)
    },
    async readFile(file,...rest){check(file,'open');return loaded.readFile(file,...rest)},
    async lstat(file,...rest){check(file,'lstat');return loaded.lstat(file,...rest)}
  }
}
require('tsx/cjs')
const {ProjectWorkspaceCanonicalWriteBoundary:Canonical}=require('../src/main/project-workspace/canonical-write.ts')
const {ProjectWorkspaceLedgerShadowBoundary:Shadow}=require('../src/main/project-workspace/ledger-shadow-write.ts')
Module._load=original
function setup(name) {
  const dir=join(root,name),a=new Canonical(dir),b=new Shadow(dir)
  assert.equal(a.lockPath,b.lockPath)
  test={target:a.lockPath,entered:0,opens:0,denied:0}
  return [a,b]
}
async function shared(name,reverse) {
  const pair=setup(name)
  const [a,b]=reverse?pair.reverse():pair
  const other=new Shadow(join(root,name+'-independent'))
  let ready,go
  const start=new Promise(done=>{ready=done}),gate=new Promise(done=>{go=done}),events=[]
  const first=a.withConsistentProjectionRead(async dir=>{
    assert.equal(dir,a.rootDir)
    events.push('a')
    ready()
    await gate
    events.push('A')
  })
  await Promise.race([start,first])
  const originalOwner=fs.readFileSync(a.lockPath,'utf8')
  const second=b.withConsistentProjectionRead(async dir=>{
    assert.equal(dir,b.rootDir)
    assert.notEqual(fs.readFileSync(b.lockPath,'utf8'),originalOwner)
    events.push('b')
  })
  const independent=await other.readiness()
  await delay(55)
  const protectedOwner=fs.readFileSync(a.lockPath,'utf8')===originalOwner&&test.opens===1
  go()
  await Promise.all([first,second])
  return {name,events,opens:test.opens,pass:independent.ready&&protectedOwner&&events.join('')==='aAb'&&
    test.opens===2&&!fs.existsSync(a.lockPath)&&!fs.existsSync(other.lockPath)}
}
async function publication(name,phase,code,count,replace=false) {
  const [a,b]=setup(name)
  Object.assign(test,{phase,code,count,replace})
  const enter=()=>{test.entered++;return 'entered'}
  const outcome=await a.withConsistentProjectionRead(enter).catch(error=>error.code)
  const firstCalls=test.entered,firstOpens=test.opens,denied=test.denied
  const retry=win&&code!=='EACCES'
  const short=retry&&count<=5&&!replace
  const expected=short?'entered':replace&&retry?'ledger_shadow_lock_changed':code
  let preserved=true
  if(replace)preserved=JSON.parse(fs.readFileSync(a.lockPath,'utf8')).token==='successor'
  else {
    test.phase=undefined
    preserved=(await b.withConsistentProjectionRead(enter))==='entered'&&!fs.existsSync(a.lockPath)
  }
  return {name,pass:preserved&&firstOpens===1&&outcome===expected&&firstCalls===Number(short)&&
    test.entered===Number(short)+Number(!replace)&&denied===(retry?Math.min(count,6):1),
    firstCalls,firstOpens,denied,outcome,preserved}
}
async function run() {
  const rows=[await shared('canonical-shadow',false),await shared('shadow-canonical',true)]
  for(const args of [
    ['read-short','open','EPERM',2],['inspect-short','lstat','EBUSY',1],
    ['read-permanent','open','EPERM',99],['read-access','open','EACCES',1],
    ['inspect-replaced','lstat','EPERM',1,true],['read-replaced','open','EBUSY',1,true]
  ])rows.push(await publication(...args))
  const passed=rows.filter(r=>r.pass).length
  console.log(JSON.stringify({passed,total:rows.length,platform:process.platform,rows}))
  if(passed!==rows.length)process.exitCode=1
}
const timeout=setTimeout(()=>{console.error('lock publication fixture exceeded 20 seconds');process.exit(1)},20000)
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(timeout))
