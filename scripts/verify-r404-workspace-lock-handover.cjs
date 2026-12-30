'use strict'
// Isolated lock instances only. The old module is the frozen lock-v2 source.
// Use synthetic PIDs for liveness. The real two-process probe is separate.
const fs=require('node:fs'),io=require('node:fs/promises'),os=require('node:os')
const {join,resolve,sep}=require('node:path')
const {createHash}=require('node:crypto'),{compileFunction}=require('node:vm')
const ts=require('typescript'),assert=require('node:assert/strict')
const delay=require('node:timers/promises').setTimeout
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(process.cwd(),'tmp','r404')
fs.mkdirSync(base,{recursive:true})
const root=fs.mkdtempSync(join(base,'lock-handover-'))
const current=join(process.cwd(),'src/main/project-workspace')
const old=join(process.cwd(),'handoff/eastgenesis-r4-20261230/desktop/r403/lock-v2/fixture/src/main/project-workspace')
const load=(file,digest)=>{
  const source=fs.readFileSync(file,'utf8')
  if(digest)assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'),digest)
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}})
  return compileFunction(code.outputText,['exports','require','process','Date','setTimeout','clearTimeout'])
}
const errors={}
load(join(current,'errors.ts'))(errors)
const active=load(join(current,'ledger-shadow-lock.ts'))
const previous=load(join(old,'ledger-shadow-lock.ts'),'61d8c74d495c4c3f755ae023dcceb0dd30b1e360cf2a7afd78325a29a96d2fe6')
function instance(module,pid,storage=io,clock=Date,timer=setTimeout) {
  const api={},proc={platform:'win32',pid,kill(id,signal){
    assert.equal(signal,0)
    if(id===53)throw Object.assign(Error('exited'),{code:'ESRCH'})
    return true
  }}
  module(api,name=>{
    if(name==='node:fs/promises')return storage
    if(name==='./errors')return errors
    if(['node:crypto','node:path','node:fs'].includes(name))return require(name)
    throw Error(name)
  },proc,clock,timer,clearTimeout)
  return api.withProjectWorkspaceLedgerShadowLock
}
const owner=(pid,token)=>JSON.stringify({schemaVersion:1,pid,token,createdAt:1})+'\n'
const content=path=>fs.existsSync(path)?fs.readFileSync(path,'utf8'):null
function setup(name) {
  const dir=join(root,name)
  fs.mkdirSync(dir)
  return {dir,path:join(dir,'command-write.lock')}
}
async function coexist(name,first,second) {
  const {dir,path}=setup(name)
  const alias=dir+sep+'.'+sep+(process.platform==='win32'?'COMMAND-WRITE.LOCK':'command-write.lock')
  let ready,go,opens=0
  const start=new Promise(ok=>{ready=ok}),gate=new Promise(ok=>{go=ok})
  const storage={...io,async open(file,...args){opens++;return io.open(file,...args)}}
  const left=instance(first,51,storage),right=first===second?left:instance(second,52,storage)
  const events=[]
  const task=left(path,Date.now,async()=>{events.push('a');ready();await gate;events.push('A')})
  await Promise.race([task,start])
  const snapshot=content(path)
  const alternate=content(alias)===snapshot?alias:dir+sep+'.'+sep+'command-write.lock'
  const contender=right(alternate,Date.now,async()=>events.push('b'))
  await delay(58)
  const untouched=content(path)===snapshot,requests=opens
  go()
  await Promise.all([task,contender])
  return {name,pass:untouched&&events.join('')==='aAb'&&!fs.readdirSync(dir).length&&
    (first!==second||requests===1),requests,events}
}
async function turnover(name) {
  const {dir,path}=setup(name),guard=path+'.reap'
  const initial=Date.now(),old=new Date(initial-180000)
  let ticks=0,attempt=0,reads=0,calls=0,denied=0,swaps=0,released=false
  const clock={now:()=>initial+ticks}
  const wait=(done,ms)=>{
    if(ms>=60000)return setTimeout(done,4000)
    ticks+=ms
    if(ticks>1000)ticks+=60001
    queueMicrotask(done)
  }
  const fail=syscall=>{denied++;throw Object.assign(Error('sharing'),{code:'EPERM',errno:-4048,syscall})}
  const owned=owner(52,'peer'),dead=owner(53,'finished')
  const setupStale=name.startsWith('reaper-')||name==='refreshed-empty'
  if(setupStale) {
    fs.writeFileSync(path,name==='refreshed-empty'?'':dead)
    fs.utimesSync(path,old,old)
    if(name==='reaper-occupied')fs.writeFileSync(guard,owned)
    if(name==='reaper-exited')fs.writeFileSync(guard,dead)
  }
  const storage={...io,
    async open(file,flags,...rest) {
      if(resolve(file)===path&&released&&name==='queued-release'&&ticks<140)fail('open')
      return io.open(file,flags,...rest)
    },
    async readFile(file,...rest) {
      if(resolve(file)!==path)return io.readFile(file,...rest)
      if(name==='delayed-read'&&calls===1&&ticks<180)fail('open')
      const data=await io.readFile(file,...rest)
      reads++
      if(name==='refreshed-empty'&&reads===1) {
        fs.utimesSync(path,new Date(initial),new Date(initial))
        swaps++
      }
      if(name==='reaper-replaced'&&!swaps&&fs.existsSync(guard)) {
        fs.renameSync(guard,guard+'.old')
        fs.writeFileSync(guard,owned,{flag:'wx'})
        swaps++
      }
      return data
    },
    async unlink(file) {
      if(resolve(file)!==path)return io.unlink(file)
      if(name==='delayed-unlink'&&ticks<180||name==='retired-copy'&&attempt===1)fail('unlink')
      await io.unlink(file)
      released=true
    }
  }
  const lock=instance(active,51,storage,clock,wait)
  const results=[]
  let queued
  const run=async()=>{
    attempt++
    try{
      return await lock(path,clock.now,async()=>{
        if(++calls===1&&name==='queued-release')queued=run()
        return 'ok'
      })
    }catch(e){return e.code??e.name}
  }
  results.push(await run())
  if(name==='retired-copy') {
    fs.renameSync(path,path+'.old')
    fs.copyFileSync(path+'.old',path)
    swaps++
  }
  if(queued||!setupStale)results.push(await (queued??run()))
  const after=content(path),remaining=content(guard)
  const success=name==='reaper-exited'?calls===1&&after===null&&fs.readdirSync(dir).length===0:
    name==='reaper-occupied'?calls===0&&remaining===owned&&after===dead:
    name==='reaper-replaced'?swaps===1&&calls===0&&remaining===owned&&after===dead:
    name==='refreshed-empty'?swaps===1&&calls===0&&after==='':
    name==='retired-copy'?swaps===1&&calls===1&&after===content(path+'.old'):
    results.join()==='ok,ok'&&calls===2&&denied>0&&!fs.readdirSync(dir).length
  return {name,pass:success,calls,denied,swaps,results}
}
async function main() {
  const rows=[await coexist('old-then-new',previous,active),await coexist('new-then-old',active,previous),
    await coexist('same-path-alias',active,active)]
  for(const mode of ['refreshed-empty','reaper-exited','reaper-occupied','reaper-replaced',
    'delayed-unlink','delayed-read','retired-copy','queued-release'])rows.push(await turnover(mode))
  const passed=rows.filter(row=>row.pass).length
  console.log(JSON.stringify({passed,total:rows.length,rows}))
  if(passed!==rows.length)process.exitCode=1
}
const limit=setTimeout(()=>{console.error('lock handover fixture exceeded 20 seconds');process.exit(1)},20000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(limit))
