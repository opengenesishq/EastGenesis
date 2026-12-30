'use strict'
// Windows-compatible real, bounded, offline contention on a disposable folder.
// Count operations in the actual lock module. Never replace a syscall result.
const fs=require('node:fs'),io=require('node:fs/promises'),os=require('node:os')
const {join,basename}=require('node:path'),{Module}=require('node:module'),{fork}=require('node:child_process')
const delay=require('node:timers/promises').setTimeout
const assert=require('node:assert/strict')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const root=join(process.cwd(),'tmp','r404')
async function worker(folder,role) {
  assert.match(folder,/^shadow-live-[A-Za-z0-9]{6}$/)
  assert.ok(['local','reader','left','right'].includes(role))
  const mode=role==='left'||role==='right'?'pair':role
  const dir=join(root,folder,mode),path=join(dir,'command-write.lock')
  const stats={role,attempts:0,collisions:0,denials:0,whileActive:0,calls:0,secondary:0,failures:0,errors:[]}
  let active=false
  const original=Module._load
  Module._load=function(name,parent,...rest) {
    const loaded=original.call(this,name,parent,...rest)
    if(name!=='node:fs/promises'||!parent?.filename.endsWith('ledger-shadow-lock.ts'))return loaded
    return {...loaded,async open(file,flags,...args) {
      const count=file===path&&(typeof flags==='number'?!!(flags&fs.constants.O_EXCL):flags.includes('x'))
      if(count) {stats.attempts++;if(active)stats.whileActive++}
      try{return await loaded.open(file,flags,...args)}
      catch(e){
        if(count&&e.code==='EEXIST')stats.collisions++
        if(count&&e.code==='EPERM')stats.denials++
        throw e
      }
    }}
  }
  require('tsx/cjs')
  const {withProjectWorkspaceLedgerShadowLock:lock}=require('../src/main/project-workspace/ledger-shadow-lock.ts')
  Module._load=original
  await new Promise(resolve=>{process.once('message',resolve);process.send('ready')})
  let reader
  const run=async i=>{
    const key=role+'-'+i
    const issue=Object.assign(Error('synthetic callback'),{code:'EPERM'})
    const fault=mode!=='reader'&&i===1
    try {
      const result=await lock(path,Date.now,async()=>{
        stats.calls++
        assert.equal(active,false)
        active=true
        const owner=JSON.parse(await io.readFile(path,'utf8'))
        assert.equal(owner.pid,process.pid)
        await io.appendFile(join(dir,'events'),'enter '+key+'\n')
        if(role==='local'&&i===0)await lock(join(dir,'independent.lock'),Date.now,async()=>{stats.secondary++})
        if(role==='reader'&&i===0)reader=await io.open(path,'r')
        await delay(12)
        assert.deepEqual(JSON.parse(await io.readFile(path,'utf8')),owner)
        await io.appendFile(join(dir,'events'),'exit '+key+'\n')
        active=false
        if(fault)throw issue
        return key
      })
      assert.equal(fault,false)
      assert.equal(result,key)
    }catch(e) {
      if(e===issue&&fault)stats.failures++
      else stats.errors.push(e.code??e.name)
    }
  }
  if(mode==='local')await Promise.all([0,1,2,3].map(run))
  else if(mode==='reader'){
    await run(0)
    const close=delay(160).then(()=>reader?.close())
    await run(1)
    await close
  }else for(let i=0;i<3;i++)await run(i)
  process.send(stats)
}
async function check(home,mode,roles) {
  const dir=join(home,mode)
  fs.mkdirSync(dir)
  if(mode==='pair') {
    const path=join(dir,'command-write.lock'),old=new Date(Date.now()-180000)
    fs.writeFileSync(path,'',{flag:'wx'})
    fs.utimesSync(path,old,old)
  }
  const ready=new Set(),children=[]
  const stats=await Promise.all(roles.map(role=>new Promise(resolve=>{
    const child=fork(__filename,[basename(home),role],{windowsHide:true,timeout:18000})
    children.push(child)
    let report
    child.on('message',data=>{
      if(data!=='ready'){report=data;return}
      ready.add(role)
      if(ready.size===roles.length)for(const other of children)if(other.connected)other.send('start')
    })
    child.once('error',err=>resolve({role,errors:[err.code??err.name]}))
    child.once('close',(code,signal)=>resolve(code===0&&report?report:{role,errors:[signal??String(code)]}))
  })))
  const count=mode==='reader'?2:mode==='local'?4:3
  const keys=roles.flatMap(role=>Array.from({length:count},(_,i)=>role+'-'+i))
  const log=join(dir,'events')
  const rows=fs.existsSync(log)?fs.readFileSync(log,'utf8').trim().split('\n'):[]
  const entered=[]
  let paired=true
  for(let i=0;i<rows.length;i+=2) {
    const key=rows[i].slice(6)
    if(rows[i]!=='enter '+key||rows[i+1]!=='exit '+key)paired=false
    entered.push(key)
  }
  const left=fs.readdirSync(dir).filter(file=>file!=='events').length
  const pass=paired&&left===0&&stats.every(s=>!s.errors.length&&s.attempts>=count&&s.calls===count&&
    s.failures===(mode==='reader'?0:1)&&s.whileActive===0&&
    (mode!=='local'||s.secondary===1&&s.collisions===0))&&
    JSON.stringify([...entered].sort())===JSON.stringify([...keys].sort())
  return {mode,pass,paired,entered,left,stats}
}
async function main() {
  fs.mkdirSync(root,{recursive:true})
  const home=fs.mkdtempSync(join(root,'shadow-live-'))
  const cases=[]
  for(const [mode,roles] of [['local',['local']],['reader',['reader']],['pair',['left','right']]])
    cases.push(await check(home,mode,roles))
  const passed=cases.filter(c=>c.pass).length
  console.log(JSON.stringify({platform:process.platform,passed,total:cases.length,cases}))
  if(passed!==cases.length)process.exitCode=1
}
const task=process.send?worker(...process.argv.slice(2)):main()
task.catch(e=>{console.error(e);process.exitCode=1})
