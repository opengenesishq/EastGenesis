// Native permission map and two real renderer stores. Synthetic transport. No actual tool execution.
'use strict'
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { deepStrictEqual } = require('node:assert')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const { buildSync } = local('esbuild')
const sourcePath = 'src/renderer/src/store.ts'
const source = readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n')
function storeFrom(text) {
  const compiled = buildSync({
    stdin: { contents: text, loader: 'ts', sourcefile: sourcePath, resolveDir: path.dirname(path.resolve(sourcePath)) },
    platform: 'node', target: 'node24', format: 'cjs', bundle: true, write: false,
    packages: 'external', loader: { '.png': 'empty' }
  }).outputFiles[0].text
  const result = { exports: {} }
  const filename = path.join(root, 'eg-approval-in-memory.cjs')
  new Function('require', 'module', 'exports', '__filename', '__dirname', compiled)(local, result, result.exports, filename, root)
  return result.exports.useStore
}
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
async function main(){
  const listeners=[],events=[],rows=[]
  const {NativeToolRuntime}=loadFile('src/main/native-tool-runtime.ts',{
    'node:crypto':local('node:crypto'),
    './permission/permission-manager':{GUI_TEMPORARY_GRANT_MESSAGE:'temporary-gui',TOOL_TEMPORARY_GRANT_MESSAGE:'temporary-tool',temporaryGuiGrantScopeLabel:()=>undefined,temporaryToolGrantScopeLabel:()=>undefined},
    './permission/tool-capabilities':{classifyToolCapabilities:()=>[]},
    './permission/audit-log':{writeSessionAuditLog:(_,e)=>rows.push({action:e.action,source:e.source})}
  })
  const meta={id:'unit',sdkSessionId:'sdk-unit',businessLineId:'assistant',status:'running',taskStrategy:'execute'}
  const runtime=new NativeToolRuntime(meta,e=>{
    const seq=events.length+1
    events.push({seq,eventId:'item-'+seq,event:e})
    for (const receive of listeners) receive(meta.id,e,seq,'item-'+seq)
  })
  const stores=[storeFrom(source),storeFrom(source),storeFrom(source)]
  const empty=async()=>[]
  windowSetup()
  function windowSetup(){
    globalThis.window={agentDesk:{
      onSessionEvent(cb){listeners.push(cb)},onMemorySuggestion(){},onTerminalEvent(){},onBrowserEvent(){},onSettingsChanged(){},onDesktopNotification(){},
      listSessions:async()=>[meta],getSettings:async()=>({experienceMode:'assistant'}),getTranscript:async()=>[...events],
      listPendingPermissions:async()=>runtime.pendingPermissions(),
      setBrowserContextVisible:empty,listHistory:empty,listProviders:empty,listProjects:empty,listProjectWorkspaces:empty,
      listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty
    }}
  }
  const actual=()=>[runtime.pendingPermissions(),...stores.slice(0,listeners.length).map(s=>s.getState().sessions.unit.pendingPermissions)].map(list=>list.map(x=>x.toolUseId).sort())
  await stores[0].getState().init()
  const pending=[runtime.requestToolPermission('write_file',{},'one'),runtime.requestToolPermission('bash',{},'two')]
  const [first,second]=runtime.pendingPermissions()
  await stores[1].getState().init()
  record('second-view-with-both',Array(3).fill(['one','two']),actual())
  runtime.respondPermission(first.requestId,false)
  runtime.respondPermission(first.requestId,true)
  await tick()
  record('one-denial-others-retained',Array(3).fill(['two']),actual())
  await stores[2].getState().init()
  record('fresh-view-after-settlement',Array(4).fill(['two']),actual())
  runtime.respondPermission(second.requestId,true)
  runtime.respondPermission(second.requestId,false)
  const decisions=await Promise.all(pending)
  await tick()
  record('finished',Array(4).fill([]),actual())
  record('first-response-wins',[false,true],decisions.map(d=>d.allow))
  record('unique-resolution-count',2,events.filter(t=>t.event.kind==='permission-resolved').length)
  record('user-decision-count',2,rows.length)
  console.log(JSON.stringify({scope:'Two pending requests, three live stores via synthetic IPC, no executed commands',checks},null,2))
  process.exitCode=checks.every(x=>x.matched)?0:1
}
main().catch(e=>{console.error(e);process.exitCode=2})

