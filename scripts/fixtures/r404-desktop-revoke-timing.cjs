'use strict'
if (!require('node:worker_threads').isMainThread) return
// Diagnostic preload for the isolated revoke test only. The original checks,
// schedules and data remain in the main script. Never record file paths,
// message content, endpoints, account details, permission IDs or native handles.
const path = require('node:path')
const root = path.resolve(__dirname, '../..')
const entry = path.join(root, 'scripts/verify-r404-desktop-revoke.cjs')
if (path.resolve(process.argv[1] || '') !== entry) throw Error('Only the isolated revoke runner is supported')
const { data, manager, work } = require(path.join(root,'scripts/fixtures/r404-desktop-revoke.cjs'))
const { AnthropicEngine } = require(path.join(root, 'src/main/anthropicEngine.ts'))
const { AnthropicModelAttemptTracker } = require(path.join(root, 'src/main/task/anthropic-model-attempt-runtime.ts'))
const { SupervisorStateStore } = require(path.join(root, 'src/main/task/supervisor-state.ts'))
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const { syncBuiltinESMExports } = require('node:module')
const start = performance.now()
const trace = []
function now() {return Math.round(performance.now()-start)}
function append(kind, ms, phase='') {
  trace.push({kind,ms,duration:now()-ms,...(phase ? {phase} : {})})
}
function wrap(target,method,kind,filter) {
  const fn = target[method]
  if (typeof fn !== 'function') throw Error('No timing target: '+kind)
  target[method] = function (...args) {
    const scope = filter?.(args)
    if (filter && !scope) return Reflect.apply(fn,this,args)
    const begin = now()
    const end = handle => {
      if (kind==='open' && handle) {
        for (const method of ['sync','writeFile','close']) wrap(handle,method,'handle.'+method,()=>scope)
      }
      append(kind,begin,scope)
    }
    let result
    try {result = Reflect.apply(fn,this,args)}
    catch(error) {end();throw error}
    if (result?.then) result.then(end,()=>end())
    else end(result)
    return result
  }
}
function classify([file]) {
  if (typeof file!=='string'||!file.startsWith(data+path.sep))return
  const basename=path.basename(file)
  if (basename.startsWith('task-snapshots.db')) return 'snapshots'
  if (basename.startsWith('supervisor-state')) return 'supervisor'
  if (basename.startsWith('request-budget-reservations')) return 'budget'
  if (file.includes(path.sep+'project-workspace-ledger-shadow'+path.sep))return 'workspace'
  if (file.includes(path.sep+'transcripts'+path.sep))return 'transcript'
  return 'other'
}
for(const method of ['open','readFile','rename','mkdir']) wrap(fsp,method,method,classify)
for(const method of ['openSync','closeSync','writeFileSync','renameSync','readFileSync']) wrap(fs,method,method,classify)
syncBuiltinESMExports()
for(const method of ['requestMessage','executeMessageAttempt','executeNativeTool']) wrap(AnthropicEngine.prototype,method,'messages.'+method)
wrap(AnthropicModelAttemptTracker.prototype,'execute','messages.tracker')
wrap(SupervisorStateStore.prototype,'observeRun','supervisor.observeRun')
wrap(manager.supervisor,'writeSnapshot','supervisor.snapshot',args=>args[3]??'other')
wrap(manager,'writeTaskSnapshot','snapshot',args=>args[3]??'other')
wrap(global,'fetch','mock.fetch')
manager.subscribe(({event})=>append(event.kind,now(),event.kind==='status'?event.status:undefined))
let previous = now()
const timer=setInterval(()=>{
  const current=now()
  if(current-previous>60)append('timer.gap',previous)
  previous=current
},10)
timer.unref()
process.on('exit',()=>{
  clearInterval(timer)
  fs.writeFileSync(path.join(work,'timing.json'),JSON.stringify(trace.sort((a,b)=>a.ms-b.ms),null,2)+'\n')
})
