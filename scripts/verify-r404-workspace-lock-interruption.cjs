'use strict'
// Real files and handles. Only fault timing, liveness and elapsed time are simulated.
const fs=require('node:fs'),io=require('node:fs/promises'),os=require('node:os')
const {join}=require('node:path'),{compileFunction}=require('node:vm')
const ts=require('typescript'),assert=require('node:assert/strict')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(process.cwd(),'tmp','r404')
fs.mkdirSync(base,{recursive:true})
const root=fs.mkdtempSync(join(base,'lock-interruption-'))
const load=name=>{
  const source=fs.readFileSync(join(__dirname,'../src/main/project-workspace',name+'.ts'),'utf8')
  return compileFunction(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022
  }}).outputText,['exports','require','process','Date','setTimeout','clearTimeout'])
}
const install=load('ledger-shadow-lock'),errors={}
load('errors')(errors)
const plans=[
  ['written','resume'],['stat-first','resume'],['written-close','resume'],['stat-first-close','resume'],
  ['written-queued','resume'],['guard-written','resume'],['written-stat-denied','hold'],['stat-always','hold'],
  ['identity-read-denied','hold'],['partial','hold'],['partial-restored','hold'],['corrupt-restored','hold'],
  ['copy-before-error','hold'],['copy-before-resume','hold'],['different-owner','hold']
]
const error=(code,syscall)=>Object.assign(Error('fixture '+syscall),{code,syscall})
const bytes=file=>fs.existsSync(file)?fs.readFileSync(file,'utf8'):null
async function test([name,goal]) {
  const dir=join(root,name),path=join(dir,'command-write.lock'),guard=path+'.reap'
  const target=name==='guard-written'?guard:path,firstStat=name.startsWith('stat-')
  fs.mkdirSync(dir)
  const owner=(pid,token)=>JSON.stringify({schemaVersion:1,pid,token,createdAt:1})+'\n'
  if(target===guard)fs.writeFileSync(path,owner(53,'dead'))
  const primary=error('EIO',firstStat?'fstat':'write'),cleanup=error('EPERM','close')
  let ticks=0,waited=0,turn=0,writes=0,closes=0,stats=0,completed=false,expected,actual,queued
  const calls=[],clock={now:()=>started+ticks},started=Date.now()
  const timer=(done,ms)=>{
    if(ms===60000)return setTimeout(done,4000)
    waited+=ms
    ticks+=ms
    if(ticks>=2000)ticks+=60001
    queueMicrotask(done)
  }
  const proc={pid:51,platform:'win32',kill(pid,signal){
    assert.equal(signal,0)
    if(pid===53)throw error('ESRCH','kill')
    return true
  }}
  const copy=()=>{fs.renameSync(target,target+'.old');fs.copyFileSync(target+'.old',target)}
  const storage={...io,
    async readFile(file,...args) {
      if(turn===1&&file===target&&name==='identity-read-denied')throw error('EACCES','open')
      return io.readFile(file,...args)
    },
    async open(file,...args) {
      const handle=await io.open(file,...args)
      if(turn!==1||file!==target)return handle
      const write=handle.writeFile.bind(handle),stat=handle.stat.bind(handle),close=handle.close.bind(handle)
      handle.writeFile=async value=>{
        writes++
        expected=value
        actual=value
        if(name.startsWith('partial'))actual=value.slice(0,15)
        if(name==='corrupt-restored')actual=value.replace('"pid":51','"pid":52')
        await write(actual,'utf8')
        await handle.sync()
        completed=true
        if(name==='copy-before-error')copy()
        if(!firstStat)throw primary
      }
      handle.stat=async(...rest)=>{
        if(completed) {
          stats++
          if(firstStat&&stats===1)throw primary
          if(['stat-always','written-stat-denied'].includes(name))throw error('EACCES','fstat')
        }
        return stat(...rest)
      }
      handle.close=async()=>{
        closes++
        await close()
        if(name==='written-queued')queued=run(2)
        if(name.endsWith('-close'))throw cleanup
      }
      return handle
    }
  }
  const api={}
  install(api,key=>{
    if(key==='node:fs/promises')return storage
    if(key==='./errors')return errors
    if(['node:crypto','node:path','node:fs'].includes(key))return require(key)
    throw Error(key)
  },proc,clock,timer,clearTimeout)
  async function run(id) {
    turn=id
    try {
      return await api.withProjectWorkspaceLedgerShadowLock(path,clock.now,async()=>{
        calls.push(id)
        return 'ok'
      })
    } catch(e) {return e===primary?'primary':e===cleanup?'close':e.code??e.name}
  }
  const first=await run(1)
  const readable=bytes(target)===actual,firstWait=waited
  if(name.endsWith('-restored'))fs.writeFileSync(target,expected)
  if(name==='copy-before-resume')copy()
  if(name==='different-owner')fs.writeFileSync(path,owner(52,'successor'))
  const before=bytes(target),second=await (queued??run(2))
  const kept=before!==null&&bytes(target)===before
  const outcome=goal==='resume'?second==='ok'&&calls.join()==='2'&&bytes(path)===null&&bytes(guard)===null:
    second==='ledger_shadow_lock_timeout'&&!calls.length&&kept
  return {name,pass:first==='primary'&&completed&&readable&&writes===1&&closes===1&&stats<=2&&outcome,
    first,second,calls,writes,closes,stats,readable,kept,firstWait,secondWait:waited-firstWait}
}
async function main() {
  const rows=[]
  for(const plan of plans)rows.push(await test(plan))
  const passed=rows.filter(row=>row.pass).length
  console.log(JSON.stringify({passed,total:rows.length,rows}))
  if(passed!==rows.length)process.exitCode=1
}
const limit=setTimeout(()=>{console.error('lock interruption fixture exceeded 20 seconds');process.exit(1)},20000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>clearTimeout(limit))
