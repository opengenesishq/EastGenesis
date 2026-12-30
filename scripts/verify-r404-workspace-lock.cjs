'use strict'
// Deterministic scheduling and fault injection on disposable files. Same
// assertions for both revisions. No product entry point or service calls.
const assert=require('node:assert/strict')
const fs=require('node:fs'),io=require('node:fs/promises'),os=require('node:os')
const {join}=require('node:path'),{compileFunction}=require('node:vm'),ts=require('typescript')
os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
const workspace=join(process.cwd(),'tmp','r404')
fs.mkdirSync(workspace,{recursive:true})
const base=fs.mkdtempSync(join(workspace,'shadow-fault-'))
const compile=name=>{
  const file=join(__dirname,'../src/main/project-workspace',name+'.ts')
  const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const execute=compileFunction(js,['exports','module','require','process','Date','setTimeout','clearTimeout'])
  return (module,...args)=>execute(module.exports,module,...args)
}
const errors={exports:{}}
compile('errors')(errors)
const install=compile('ledger-shadow-lock')
const fail=(code,syscall)=>Object.assign(Error('synthetic '+syscall),{code,syscall,...(code==='EPERM'?{errno:-4048}:{})})
const cases=[
  ['clean','ok'],['open-twice','ok'],['no-file','EPERM'],['no-right','EACCES'],['posix','EPERM'],
  ['held-open','ok'],['held-forever','busy'],['held-same-pid','protected'],['pid-unknown','protected'],
  ['read-denied','protected'],['read-io','protected'],['read-recovers','ok'],['unknown-format','protected'],
  ['new-empty','protected'],['old-empty','ok'],['dead','ok'],['empty-replaced','protected'],['dead-replaced','protected'],
  ['publication-replaced','protected'],['owner-time-changed','kept'],['owner-inode-changed','kept'],
  ['release-read-swap','kept'],['release-read-once','again'],['release-unlink-once','again'],
  ['release-busy-once','again'],['release-then-swap','kept'],['release-unlink-blocked','again'],
  ['release-blocked-swap','retained'],['sync-interrupted','publish'],['close-interrupted','publish'],
  ['callback-interrupted','callback'],['write-interrupted','EPERM']
]
async function test([name,expected]) {
  const home=join(base,name),path=join(home,'command-write.lock')
  fs.mkdirSync(home)
  const clock={now:()=>started+ticks},started=Date.now()
  const mine=process.pid,peer=mine+100,dead=mine+101
  const encode=(pid,token)=>JSON.stringify({schemaVersion:1,pid,token,createdAt:started-200000})+'\n'
  const successor=encode(peer,'new'),prior=encode(peer,'live')
  let ticks=0,opens=0,callbacks=0,denials=0,overlap=0,removals=0,replacements=0,reads=0
  let run=0,held,retired=false,forced=false
  const state=()=>fs.existsSync(path)?fs.readFileSync(path,'utf8'):null
  const heldAtStart=['held-open','held-forever','held-same-pid','pid-unknown','read-denied','read-io','read-recovers',
    'empty-replaced','dead-replaced','unknown-format','new-empty','old-empty','dead'].includes(name)
  if(heldAtStart) {
    const content=name.includes('empty')?'':name.startsWith('dead')?encode(dead,'dead'):
      name==='unknown-format'?prior.replace('"schemaVersion":1','"schemaVersion":2'):
      name==='held-same-pid'?encode(mine,'sibling'):prior
    fs.writeFileSync(path,content,{flag:'wx'})
    if(!['held-open','held-forever','new-empty','held-same-pid'].includes(name)){
      fs.utimesSync(path,new Date(started-200000),new Date(started-200000))
    }
    if(!['old-empty','dead'].includes(name))held=content
  }
  function replace(content=successor) {
    if(fs.existsSync(path))fs.renameSync(path,join(home,'retired-'+replacements))
    fs.writeFileSync(path,content,{flag:'wx'})
    replacements++
    held=content
  }
  function reject(code,syscall) {denials++;throw fail(code,syscall)}
  function inspect(read) {
    return async(...args)=>{
      reads++
      if(name==='read-denied'||name==='read-io'||name==='read-recovers'&&reads===1)
        reject(name==='read-io'?'EIO':'EPERM','open')
      if(name==='release-read-once'&&callbacks===1&&!denials)reject('EPERM','open')
      const bytes=await read(...args)
      if(!replacements&&(name==='empty-replaced'&&reads===1||name==='dead-replaced'&&reads===2||
        name==='release-read-swap'&&callbacks===1))replace()
      return bytes
    }
  }
  const virtual={...io,
    async readFile(file,...args) {
      return file===path?inspect(io.readFile)(file,...args):io.readFile(file,...args)
    },
    async open(file,flags,...args) {
      if(file!==path)return io.open(file,flags,...args)
      const exclusive=typeof flags==='number'?!!(flags&fs.constants.O_EXCL):flags.includes('x')
      if(!exclusive) {
        const handle=await io.open(file,flags,...args)
        handle.readFile=inspect(handle.readFile.bind(handle))
        return handle
      }
      opens++
      if(name==='open-twice'&&opens<3||['no-file','posix','no-right'].includes(name)||
        ['held-open','held-forever'].includes(name)&&!retired)reject(name==='no-right'?'EACCES':'EPERM','open')
      const handle=await io.open(file,flags,...args)
      const write=handle.writeFile.bind(handle),sync=handle.sync.bind(handle),close=handle.close.bind(handle)
      handle.writeFile=async(...args)=>{
        if(name==='write-interrupted')reject('EPERM','write')
        return write(...args)
      }
      handle.sync=async()=>{
        if(name==='sync-interrupted'&&run===1)reject('EPERM','fsync')
        return sync()
      }
      handle.close=async()=>{
        await close()
        if(name==='close-interrupted'&&run===1)reject('EPERM','close')
        if(name==='publication-replaced'&&!replacements)replace()
      }
      return handle
    },
    async unlink(file) {
      if(file!==path)return io.unlink(file)
      if(held!==undefined&&state()===held)removals++
      if(['release-unlink-once','release-busy-once','callback-interrupted'].includes(name)&&!denials)
        reject(name==='release-busy-once'?'EBUSY':'EPERM','unlink')
      if(['release-unlink-blocked','release-blocked-swap'].includes(name)&&run===1)reject('EPERM','unlink')
      await io.unlink(path)
      if(name==='release-then-swap'&&!replacements){replace();reject('EPERM','unlink')}
    }
  }
  const proc={pid:mine,platform:name==='posix'?'linux':'win32',kill(pid,signal) {
    assert.equal(signal,0)
    if(pid===dead)throw fail('ESRCH','kill')
    if(name==='pid-unknown')throw fail('EPERM','kill')
    return true
  }}
  function wait(done,ms) {
    assert.ok(ms>0&&ms<=60000)
    ticks+=ms
    if(ticks>=100&&['held-open','read-recovers'].includes(name)&&!retired) {
      if(state()===prior)fs.unlinkSync(path)
      held=undefined
      retired=true
    }
    // Skip the remainder only for a persistent holder or after retries.
    if(ticks>2500&&!forced){forced=true;ticks+=60001}
    queueMicrotask(done)
  }
  const module={exports:{}}
  install(module,key=>{
    if(key==='node:fs/promises')return virtual
    if(key==='./errors')return errors.exports
    if(['node:crypto','node:fs','node:path'].includes(key))return require(key)
    throw Error('unknown dependency '+key)
  },proc,clock,wait,()=>{})
  const lock=module.exports.withProjectWorkspaceLedgerShadowLock
  const outcomes=[]
  async function attempt() {
    run++
    const marker=fail('EPERM','callback')
    try {
      const result=await lock(path,clock.now,async()=>{
        callbacks++
        if(held!==undefined||JSON.parse(state()).pid!==mine)overlap++
        if(name==='owner-time-changed') {
          const owner=JSON.parse(state())
          replace(JSON.stringify({...owner,createdAt:owner.createdAt+1})+'\n')
        }
        if(name==='owner-inode-changed')replace(state())
        if(name==='callback-interrupted'&&run===1)throw marker
        return 'ok'
      })
      outcomes.push(result)
    }catch(error){outcomes.push(error===marker?'callback':error.code??error.name)}
  }
  await attempt()
  if(expected==='retained')replace()
  if(['again','publish','callback','retained'].includes(expected))await attempt()
  const end=state(),kept=held!==undefined&&end===held
  const startedOnce=outcomes[0]==='ok'&&callbacks===1
  const ok=expected==='ok'?startedOnce&&end===null:
    expected==='busy'?outcomes[0]==='ledger_shadow_lock_timeout'&&callbacks===0&&kept:
    expected==='protected'?outcomes[0]!=='ok'&&callbacks===0&&kept:
    expected==='kept'?startedOnce&&kept&&replacements===1:
    expected==='again'?outcomes.join()==='ok,ok'&&callbacks===2&&end===null:
    expected==='retained'?startedOnce&&outcomes[1]!=='ok'&&kept:
    expected==='publish'?outcomes.join()==='EPERM,ok'&&callbacks===1&&end===null:
    expected==='callback'?outcomes.join()==='callback,ok'&&callbacks===2&&end===null:
    outcomes[0]===expected&&callbacks===0
  const bound=name==='no-file'?opens===3:['posix','no-right','write-interrupted'].includes(name)?opens===1:opens<200
  const ran=!['empty-replaced','dead-replaced','publication-replaced'].includes(name)||replacements===1
  return {name,pass:Boolean(ok&&bound&&ran&&!overlap&&!removals),outcomes,callbacks,opens,denials,overlap,removals,
    remaining:kept?'protected':end===null?'none':'other'}
}
async function main() {
  const rows=[]
  for(const item of cases)rows.push(await test(item))
  const passed=rows.filter(row=>row.pass).length
  console.log(JSON.stringify({passed,total:rows.length,rows}))
  if(passed!==rows.length)process.exitCode=1
}
main().catch(e=>{console.error(e);process.exitCode=1})
