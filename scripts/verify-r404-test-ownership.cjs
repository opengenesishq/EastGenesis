'use strict'

// Memory-only hook harness. No browser, timers, DOM, project or application.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const Module=require('node:module')
const ts=require('typescript')
const {invalidateProjectTestResult:change}=require('../src/renderer/src/store/project-test-review.ts')
const baseline=process.argv.includes('--baseline')
const state={activeId:'a',sessions:{}}
const store=Object.assign(select=>select(state),{getState:()=>state})
const record=(cwd,extra={})=>({meta:{id:'a',createdAt:10,projectId:'same',title:'task',cwd,...extra}})
const command={id:'unit',label:'npm run test'}
const callbacks=new Set(),requests=[]
global.window={agentDesk:{
  discoverProjectTests:async()=>({ok:true,commands:[command]}),getProjectTestActivity:async()=>null,
  onProjectTestActivity:(fn,review)=>{if (!baseline) assert.equal(review,true);callbacks.add(fn);return()=>callbacks.delete(fn)},
  runProjectTest:()=>new Promise(resolve=>requests.push(resolve))
}}
const memory=[],scheduled=[]
let cursor
const hooks={
  useRef(value){const i=cursor++;return memory[i]??={current:value}},
  useState(value){const i=cursor++;if(!(i in memory))memory[i]=value
    return [memory[i],v=>{memory[i]=typeof v==='function'?v(memory[i]):v}]},
  useEffect(run,deps){const i=cursor++,prior=memory[i]
    if(!prior || !deps.every((item,index)=>Object.is(item,prior.deps[index])))scheduled.push(()=>{
      prior?.end?.();memory[i]={deps,end:run()}
    })}
}
const path=join(__dirname,'../src/renderer/src/components/workbench/useProjectTests.ts')
const mod=new Module(path)
mod.require=name=>{
  if(name==='react')return hooks
  if(name==='../../store')return {useStore:store}
  if(name==='../../store/project-test-review')return require('../src/renderer/src/store/project-test-review.ts')
  assert.fail(name)
}
mod._compile(ts.transpileModule(readFileSync(path,'utf8'),{fileName:path,compilerOptions:{
  target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,path)
function render() {
  cursor=0
  const view=mod.exports.useProjectTests()
  while(scheduled.length)scheduled.shift()()
  return view
}
async function view(){render();await Promise.resolve();return render()}
let serial=0
async function start(){
  const tests=await view()
  const promise=tests.run(command)
  const resolve=requests.shift()
  assert.ok(resolve)
  const id='run-'+ ++serial
  return async()=>{
    resolve({commandId:command.id,requestId:id,status:'passed',runId:id,evidenceId:id,exitCode:0,stdout:'private-'+id})
    await promise
  }
}
const counts={leaks:0,late:0,missed:0,unrelated:0}
async function main(){
  const base='D:\\Fixture\\Main'
  state.sessions.a=record(base)
  for(const changed of [
    record('D:\\Fixture\\Other'),record(base,{createdAt:11}),record(base,{workItemId:'other'}),
    record(base,{isolated:true,worktreePath:base,worktreeState:'removed'}),
    record(base,{executionEnvironment:{kind:'wsl',distribution:'sample',guestCwd:'/mnt/data'}})
  ]) {
    state.sessions.a=record(base)
    await (await start())()
    assert.ok((await view()).result)
    state.sessions.a=changed
    if((await view()).result) counts.leaks++
    state.sessions.a=record(base)
    const finish=await start()
    state.sessions.a=changed
    await view();await finish()
    if((await view()).result) counts.late++
  }
  state.sessions.a=record(base)
  const checks=[
    [base,true],['d:/fixture/Main/',true],[base+'\\lib',true],['D:\\Fixture',true],
    [base+'-other',false],['D:\\Fixture\\Other',false],
    [base+'\\.trees\\child',false,{isolated:true,worktreePath:base+'\\.trees\\child'}],
    [base,false,{executionEnvironment:{kind:'wsl',distribution:'other'}}]
  ]
  for(const [cwd,related,extra] of checks) {
    state.sessions.b=record(cwd,{...extra,id:'b'})
    await (await start())()
    assert.equal((await view()).stale,false)
    change('b')
    if((await view()).stale!==related) counts[related?'missed':'unrelated']++
  }
  state.sessions.a.meta.title='A new title'
  assert.ok((await view()).result)
  change('a')
  assert.ok((await view()).stale)
  state.activeId='b'
  await view()
  assert.equal((await view()).result,null)
  state.activeId='a'
  const delayed=await start()
  state.activeId='b'
  await view(); await delayed()
  assert.equal((await view()).result,null)
  if(!baseline) {
    const notify=(item={})=>callbacks.forEach(fn=>fn({sessionId:'b',phase:'stale',requestId:'run-'+serial,
      commandId:command.id,...item}))
    const pending=await start()
    notify({phase:'running'})
    notify({phase:'finished',outcome:'passed'})
    notify()
    await pending()
    assert.equal((await view()).stale,true)
    notify({phase:'finished',outcome:'passed'})
    assert.equal((await view()).stale,true)
    const prior='run-'+serial
    const current=await start()
    notify({phase:'running'})
    notify({sessionId:'a'})
    notify({commandId:'other'})
    notify({requestId:prior})
    for(let i=0;i<12;i++) notify({requestId:'old-'+i})
    await current()
    assert.equal((await view()).stale,false)
    notify({requestId:prior})
    notify({commandId:'other'})
    notify({sessionId:'a'})
    assert.equal((await view()).stale,false)
    notify()
    const stale=await view()
    assert.equal(stale.stale,true)
    assert.equal(stale.result.stdout,'private-run-'+serial)
    assert.equal(stale.runningHere,false)
    assert.equal(stale.canCancel,false)
    for(const item of memory) item?.end?.()
    memory.length=0
    assert.equal(callbacks.size,0)
    await view()
    notify()
    const opened=await view()
    assert.equal(opened.result,null)
    assert.equal(opened.runningHere,false)
    assert.equal(opened.stale,false)
    const reopened=await start()
    notify({phase:'running'})
    notify()
    for(let i=0;i<12;i++) notify({requestId:'even-older-'+i})
    await reopened()
    assert.equal((await view()).stale,true)
  }
  for (const item of memory) item?.end?.()
  assert.equal(callbacks.size,0)
  console.log(JSON.stringify(counts))
  assert.deepEqual(counts,baseline?{leaks:5,late:5,missed:4,unrelated:0}:{leaks:0,late:0,missed:0,unrelated:0})
}
main().catch(error=>{console.error(error);process.exitCode=1})
