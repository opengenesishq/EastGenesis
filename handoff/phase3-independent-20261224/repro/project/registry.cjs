// Exercise the active registry's exact load/prepare/start handoff with a synthetic engine.
'use strict'
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { deepStrictEqual } = require('node:assert')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const { buildSync } = local('esbuild')
const tick = () => new Promise(done => setImmediate(done))
const checks = []
function record(id, expected, actual, detail) {
  checks.push({ id, expected, actual, matched: JSON.stringify(expected) === JSON.stringify(actual), detail })
}
const { transformSync } = local('esbuild')
function loadFile(name, deps = {}) {
  const code = transformSync(readFileSync(name,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
  const current = {exports:{}}
  new Function('module','exports','require',code)(current, current.exports, id => deps[id] ?? {})
  return current.exports
}
const fs=local('node:fs')
const registryFormat=loadFile('src/main/active-session-registry-format.ts')
const {SessionStartCoordinator}=loadFile('src/main/session-start-coordinator.ts')
const noop=()=>{}, identity=x=>x
async function test(mode,format){
  const dir=fs.mkdtempSync(path.join(local('node:os').tmpdir(),'eg-registry-handoff-'))
  const electron={app:{getPath:()=>dir}}
  const sessions=new Map(),generated=[],dispatched=[]
  const fakeEngine={
    createEngine(kind,meta,emit,sdk){
      const trigger=(event)=>{const seq=101+generated.length;generated.push({kind:event.kind,seq});emit(event,seq,{eventId:'evt-'+seq,seq,occurredAt:1})}
      trigger({kind:'init',sdkSessionId:sdk,model:meta.model})
      return {meta,dispose:async()=>{},
        async start(){trigger({kind:'status',status:'idle'})},
        send(){trigger({kind:'user-message',text:'fixture'});trigger({kind:'assistant-message',blocks:[]});trigger({kind:'turn-result',isError:false});trigger({kind:'status',status:'idle'})}
      }
    }
  }
  const helper=loadFile('src/main/session-active-registry-restore.ts',{
    electron,'./engine':fakeEngine,'./task-handoff/execution-gate':{getTaskHostExecutionGate:()=>({assert:noop}),taskHostSubject:identity},
    './digital-worker/session-binding':{bindLegacyUnscopedSessionForRecovery:identity,resolveDigitalWorkerSessionScope:noop}
  })
  const active=loadFile('src/main/session-active-registry.ts',{
    electron,'node:fs':fs,'node:path':path,'node:crypto':local('node:crypto'),
    './active-session-registry-format':registryFormat,'./session-active-registry-restore':helper,
    './projects':{touchProject:()=>({id:'fake'})},'./session-create-lifecycle':{sessionMetaForRecovery:identity},
    './permission/task-execution-authority-marker':{reconcileTaskExecutionAuthorityMarker:identity},
    './session-domain-activation':{prepareSessionDomainOwnershipForActivation:async()=>({})}
  })
  const records=[{id:'unit',engine:'openai',status:mode,unassigned:true,model:'synthetic',title:'test',providerId:'provider',
    cwd:dir,permissionMode:'acceptEdits',sdkSessionId:'fixture',costUsd:0,createdAt:1}]
  fs.writeFileSync(path.join(dir,'active-sessions.json'),JSON.stringify(format==='legacy'?records:registryFormat.activeSessionRegistryDocument(records)))
  const coordinator=new SessionStartCoordinator(id=>sessions.get(id))
  await active.restoreActiveSessionRegistry(new Set(),sessions,new Map(),(id,e,seq,context)=>{
    if(id!=='unit'||context?.eventId!=='evt-'+seq)throw Error('lost identity')
    dispatched.push({kind:e.kind,seq})
  },{startRestoredEngine:(record,engine)=>coordinator.restore(record,engine)})
  await tick()
  const engine=sessions.get('unit')
  if(!engine)throw Error('test setup failed')
  await coordinator.ensure('unit',engine);engine.send();await tick()
  const id=mode+'-'+format
  record(id+'-construction',generated.slice(0,1),dispatched.slice(0,1))
  record(id+'-subsequent',generated.slice(1),dispatched.slice(1),{generated:generated.length,forwarded:dispatched.length})
}
async function main(){
  for(const mode of ['idle','running'])for(const format of ['v1','legacy'])await test(mode,format)
  console.log(JSON.stringify({scope:'Real registry, recovery helper, start coordinator and file formats. Synthetic engine and isolated services.',checks},null,2))
  process.exitCode=checks.every(c=>c.matched)?0:1
}
main().catch(e=>{console.error(e);process.exitCode=2})

