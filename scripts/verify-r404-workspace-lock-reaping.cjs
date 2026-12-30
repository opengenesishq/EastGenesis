'use strict'
// Real child exits and real I/O. IPC delays two observers at the same
// generation and at the first recovery election, never faking syscall results.
const fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict')
const {join}=require('node:path'),{fork}=require('node:child_process'),{Module}=require('node:module')
const {createHash}=require('node:crypto'),delay=require('node:timers/promises').setTimeout
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(process.cwd(),'tmp','r404')
const modes=['dead-owner','dead-reaper','new-holder']
const dir=(folder,mode)=>join(base,folder,mode)
const hash=value=>createHash('sha256').update(value).digest('hex')
const read=file=>fs.readFileSync(file,'utf8')
const load=()=>{
  require('tsx/cjs')
  return require('../src/main/project-workspace/ledger-shadow-lock.ts').withProjectWorkspaceLedgerShadowLock
}
function evidence(file) {
  const {ino,dev,birthtimeNs}=fs.lstatSync(file,{bigint:true})
  return [ino,dev,birthtimeNs,hash(read(file))].join('-')
}
async function child(folder,mode,role) {
  assert.match(folder,/^lock-reap-[A-Za-z0-9]{6}$/)
  assert(modes.includes(mode)&&['exit','left','right'].includes(role))
  const home=dir(folder,mode),path=join(home,'command-write.lock')
  const target=mode==='dead-reaper'?path+'.reap':path
  if(role==='exit') {
    const lock=load()
    return lock(path,Date.now,async()=>{
      if(target!==path)return lock(target,Date.now,async()=>process.exit(0))
      process.exit(0)
    })
  }
  const wait=(type,value)=>new Promise(done=>{
    process.once('message',reply=>{assert.equal(reply,type);done()})
    process.send({type,value})
  })
  let saw=false,elected=false,have=false,protectedSeen=false
  const state={role,retired:0,entries:0,held:false,delayMs:0}
  const original=Module._load
  Module._load=function(name,parent,...args) {
    const loaded=original.call(this,name,parent,...args)
    if(name!=='node:fs/promises'||!parent?.filename.endsWith('ledger-shadow-lock.ts'))return loaded
    return {...loaded,
      async readFile(file,...rest) {
        const data=await loaded.readFile(file,...rest)
        if(file===target&&!saw) {
          saw=true
          await wait('observed',hash(data))
        } else if(mode==='new-holder'&&file===path&&!protectedSeen&&JSON.parse(data).pid===process.ppid) {
          protectedSeen=true
          process.send({type:'live',value:hash(data)})
        }
        return data
      },
      async open(file,...rest) {
        if(file===target+'.reap'&&!elected) {
          elected=true
          let handle
          try {handle=await loaded.open(file,...rest)}
          catch(error){await wait('election',error.code);throw error}
          await wait('election','acquired')
          return handle
        }
        const handle=await loaded.open(file,...rest)
        if(file===target)have=true
        return handle
      },
      async unlink(file) {
        await loaded.unlink(file)
        if(file===target&&!have)state.retired++
      }
    }
  }
  const lock=load()
  Module._load=original
  const start=performance.now()
  await lock(path,Date.now,async()=>{
    state.entries++
    state.delayMs=Math.round(performance.now()-start)
    const own=evidence(path)
    assert.equal(JSON.parse(read(path)).pid,process.pid)
    fs.appendFileSync(join(home,'events'),'+'+role+'\n')
    await delay(35)
    state.held=own===evidence(path)
    fs.appendFileSync(join(home,'events'),'-'+role+'\n')
  })
  process.send({type:'finished',value:state})
}
function start(folder,mode,role) {
  const task=fork(__filename,[folder,mode,role],{windowsHide:true,execArgv:[],stdio:['ignore','ignore','pipe','ipc']})
  const card={task,notes:{},error:''}
  task.stderr.on('data',data=>{card.error=(card.error+data).slice(-900)})
  task.on('message',message=>{card.notes[message.type]=message.value})
  task.on('error',e=>{card.error=e.message})
  task.on('close',code=>{card.exit=code})
  return card
}
async function test(folder,mode) {
  const home=dir(folder,mode),path=join(home,'command-write.lock'),events=join(home,'events')
  fs.mkdirSync(home)
  const target=mode==='dead-reaper'?path+'.reap':path
  const initial=start(folder,mode,'exit'),workers=[]
  const deadline=performance.now()+20000
  const until=async(cards,type)=>{
    for(;;) {
      for(const card of cards) {
        if(card.exit!==undefined&&card.exit!==0)throw Error(type+' failed '+card.error)
      }
      if(cards.every(card=>type==='close'?card.exit===0:card.notes[type]!==undefined))return
      if(performance.now()>deadline)throw Error(mode+' timed out at '+type)
      await delay(8)
    }
  }
  const unblock=type=>workers.forEach(card=>card.task.send(type))
  let stable=true,protectedMs=null
  try {
    await until([initial],'close')
    assert.equal(JSON.parse(read(target)).pid,initial.task.pid)
    assert.throws(()=>process.kill(initial.task.pid,0),{code:'ESRCH'})
    const prior=hash(read(target))
    workers.push(start(folder,mode,'left'),start(folder,mode,'right'))
    await until(workers,'observed')
    assert(workers.every(card=>card.notes.observed===prior))
    const proceed=async()=>{
      unblock('observed')
      await until(workers,'election')
      unblock('election')
    }
    if(mode==='new-holder')await load()(path,Date.now,async()=>{
      const start=performance.now(),active=evidence(path),digest=hash(read(path))
      await proceed()
      await until(workers,'live')
      await delay(65)
      protectedMs=Math.round(performance.now()-start)
      stable=workers.every(card=>card.notes.live===digest)&&evidence(path)===active&&!fs.existsSync(events)
    })
    else await proceed()
    await until(workers,'close')
    const election=workers.map(card=>card.notes.election).sort()
    const records=workers.map(card=>card.notes.finished)
    const retired=records.reduce((total,item)=>total+item.retired,0)
    const order=read(events).trim().split('\n')
    const paired=['left','right'].every(role=>order.indexOf('+'+role)>=0&&order.indexOf('-'+role)===order.indexOf('+'+role)+1)
    const clean=fs.readdirSync(home).join()==='events'
    return {mode,pass:stable&&clean&&paired&&order.length===4&&retired===(mode==='new-holder'?0:1)&&
      election.join()==='EEXIST,acquired'&&records.every(item=>item.held&&item.entries===1),
      stable,protectedMs,retired,clean,election,order,records}
  } finally {
    for(const card of [initial,...workers])if(card.exit===undefined&&card.task.exitCode===null)card.task.kill()
  }
}
async function main() {
  if(process.send)return child(...process.argv.slice(2))
  fs.mkdirSync(base,{recursive:true})
  const folder=fs.mkdtempSync(join(base,'lock-reap-')).slice(base.length+1),rows=[]
  for(const mode of modes)rows.push(await test(folder,mode))
  const passed=rows.filter(row=>row.pass).length
  console.log(JSON.stringify({passed,total:rows.length,rows}))
  if(passed!==rows.length)process.exitCode=1
}
const limit=setTimeout(()=>{console.error('reaping process deadline');process.exit(1)},process.send?20000:65000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  clearTimeout(limit)
  if(process.connected)process.disconnect()
})
