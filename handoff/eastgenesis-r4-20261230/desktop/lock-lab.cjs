'use strict'
// Isolated synthetic failures. Never open or remove an existing user lock.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const io=require('node:fs/promises')
const path=require('node:path')
const os=require('node:os')
const {compileFunction}=require('node:vm')
const {createHash}=require('node:crypto')
const {transformSync}=require('esbuild')
const [before,after,output]=process.argv.slice(2)
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const code=file=>transformSync(fs.readFileSync(file,'utf8'),{loader:'ts',target:'node20',format:'cjs'}).code
const compile=file=>compileFunction(code(file),['module','require','process','Date','setTimeout'])
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const error=(code,syscall='open')=>Object.assign(new Error('synthetic '+code), {code,syscall})
const lockName='command-write.lock'
const exactFlags=fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY
const scenarios=[
  {key:'control'},
  {key:'once',denials:1},
  {key:'twice',denials:2},
  {key:'permanent',denials:Infinity},
  {key:'near-deadline',denials:1,spent:59995},
  {key:'timer-wake-after-deadline',denials:1,oversleep:true},
  {key:'wrong-syscall',denials:1,syscall:'write'},
  {key:'access-denied',denials:1,code:'EACCES'},
  {key:'missing-directory',denials:1,code:'ENOENT'},
  {key:'non-windows',denials:1,platform:'linux'},
  {key:'failed-owner-write',fault:'writeFile'},
  {key:'failed-owner-sync',fault:'sync'},
  {key:'callback-refused',fault:'callback'},
  {key:'lock-held',held:true},
  {key:'lock-held-after-one-denial',held:true,denials:1}
]
function load(file,fixture) {
  const mod={exports:{}}, errors={exports:{}}
  compile(path.join(path.dirname(file),'errors.ts'))(errors,require,process,Date,setTimeout)
  function local(id) {
    if(id==='./errors') return errors.exports
    if(id==='node:fs/promises') return fixture.io
    assert(['node:crypto','node:fs','node:path'].includes(id))
    return require(id)
  }
  compile(file)(mod,local,fixture.process,fixture.date,fixture.timer)
  return mod.exports.withProjectWorkspaceLedgerShadowLock
}
const fixtureRoot=fs.mkdtempSync(path.join(os.tmpdir(),'eg-lock-study-'))
const lockPath=()=>path.join(fs.mkdtempSync(path.join(fixtureRoot,'run-')),lockName)
async function trial(file,c,proposed) {
  const target=lockPath()
  const sentinel=JSON.stringify({schemaVersion:1,pid:process.pid,token:'occupied-local-test',createdAt:Date.now()})
  if(c.held)await io.writeFile(target,sentinel,{flag:'wx'})
  let elapsed=0
  const trace={opens:0,created:0,writes:0,syncs:0,callbacks:0,releases:0,delays:[],error:null}
  const fixture={
    process:{platform:c.platform||'win32',pid:process.pid,kill:(pid,signal)=>{
      assert.equal(pid,process.pid);assert.equal(signal,0);return true
    }},
    date:{now:()=>1_900_000_000_000+elapsed},
    timer:(fn,ms)=>{
      trace.delays.push(ms)
      assert.equal(ms,20)
      elapsed+=c.oversleep || (c.held && trace.opens>(c.denials||0)) ? 60001 : ms
      queueMicrotask(fn)
    },
    io:{...io,
      open:async(p,flags,mode)=>{
        assert.equal(p,target);assert.equal(flags,exactFlags);assert.equal(mode,0o600)
        trace.opens++
        if(trace.opens<=(c.denials||0)) {
          elapsed+=c.spent||0
          throw error(c.code||'EPERM',c.syscall||'open')
        }
        const handle=await io.open(p,flags,mode)
        trace.created++
        return {
          async writeFile(...args){
            trace.writes++
            if(c.fault==='writeFile')throw error('EPERM','write')
            return handle.writeFile(...args)
          },
          async sync(){
            trace.syncs++
            if(c.fault==='sync')throw error('EPERM','fsync')
            return handle.sync()
          },
          async close(){return handle.close()}
        }
      },
      unlink:async p=>{
        assert.equal(p,target)
        assert(!c.held,'Existing lock must not be removed')
        assert.equal(trace.created,1)
        assert.equal(trace.callbacks,1)
        trace.releases++
        return io.unlink(p)
      }
    }
  }
  const use=load(file,fixture)
  try {
    await use(target,fixture.date.now,async()=>{
      trace.callbacks++
      assert.equal(trace.created,1)
      const owner=JSON.parse(await io.readFile(target,'utf8'))
      assert.equal(owner.pid,process.pid)
      assert.equal(owner.schemaVersion,1)
      assert(owner.token && owner.token!=='occupied-local-test')
      if(c.fault==='callback')throw error('EPERM','open')
      return 'done'
    })
  } catch(e) {
    if(!['EPERM','EACCES','ENOENT','ledger_shadow_lock_timeout'].includes(e.code))throw e
    trace.error=e.code
  }
  if(c.held) assert.equal(await io.readFile(target,'utf8'),sentinel)
  const accepted=proposed && ['once','twice','permanent','timer-wake-after-deadline','lock-held-after-one-denial'].includes(c.key)
  const success=c.key==='control'||accepted&&['once','twice'].includes(c.key)
  const timedOut=c.key==='lock-held'||accepted&&['lock-held-after-one-denial','timer-wake-after-deadline'].includes(c.key)
  assert.equal(trace.error,success?null:timedOut?'ledger_shadow_lock_timeout':c.code||'EPERM',c.key)
  const times=accepted&&c.key!=='timer-wake-after-deadline'?Math.min(c.denials,2)+1:1
  assert.equal(trace.opens,times,c.key)
  assert.equal(trace.callbacks,Number(success||c.fault==='callback'),c.key)
  assert.equal(trace.writes,Number(success||!!c.fault),c.key)
  assert.equal(trace.created,trace.writes,c.key)
  assert.equal(trace.releases,trace.callbacks,c.key)
  assert(trace.delays.length<=2)
  return trace
}
async function contention(file) {
  const use=load(file,{io,process,date:Date,timer:setTimeout})
  const target=lockPath()
  let active=0,peak=0
  const seen=new Set()
  const outcomes=await Promise.allSettled(Array.from({length:10},(_,id)=>use(target,Date.now,async()=>{
    active++
    peak=Math.max(peak,active)
    assert(!seen.has(id))
    seen.add(id)
    const lease=await io.readFile(target,'utf8')
    await sleep(3)
    assert.equal(await io.readFile(target,'utf8'),lease)
    active--
  })))
  const failures=outcomes.filter(x=>x.status==='rejected').map(x=>x.reason.code)
  assert.equal(peak,1)
  assert.equal(active,0)
  assert(failures.every(code=>code==='EPERM'))
  assert.equal(seen.size+failures.length,outcomes.length)
  return {requests:outcomes.length,executed:seen.size,peak,failures}
}
;(async()=>{
  const report={source:hash(before),proposal:hash(after),suite:hash(__filename),cases:[],contention:{}}
  for(const c of scenarios){
    const original=await trial(before,c,false)
    const candidate=await trial(after,c,true)
    report.cases.push({key:c.key,original,candidate})
    console.log(c.key,original.opens,original.error,candidate.opens,candidate.error)
  }
  report.contention.original=await contention(before)
  report.contention.candidate=await contention(after)
  report.passed=report.contention.candidate.failures.length===0
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  assert(report.passed)
})().catch(e=>{console.error(e);process.exitCode=1})
