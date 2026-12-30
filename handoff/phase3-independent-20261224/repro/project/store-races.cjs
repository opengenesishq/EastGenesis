// Read-only acceptance checks using real store and Sidebar, timed synthetic IPC.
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
const request = (session, suffix = '1') => ({
  toolName: 'write_file', requestId: session + '-' + suffix,
  toolUseId: 'tool-' + session + '-' + suffix, input: { path: 'fixture.txt' }
})
const ask = (session, seq = 1) => ({ seq, eventId: session + '/event/' + seq,
  event: { kind: 'permission-request', request: request(session, String(seq)) } })
const resolve = (session, seq = 2, behavior = 'deny') => ({ seq, eventId: session + '/event/' + seq,
  event: { kind: 'permission-resolved', requestId: request(session).requestId, behavior } })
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
const empty=async()=>[]
const meta=id=>({id,sdkSessionId:'sdk-'+id,status:'idle',businessLineId:'assistant',taskStrategy:'execute'})
const previous=id=>[
  {seq:1,eventId:id+'-q',event:{kind:'user-message',messageId:id+'q',text:'first'}},
  {seq:2,eventId:id+'-a',event:{kind:'assistant-message',blocks:[{type:'text',text:'reply'}]}}
]
async function runStore(){
  delete globalThis.window
  const store=storeFrom(source),s=()=>store.getState()
  const live=['base','settled','added','old-list','offline','init-down','init-first','checkpoint','clean','reload'].map(meta)
  let receive
  const holds=new Map()
  const reads={}
  const failing=new Set()
  const known=new Map(),transcripts=new Map()
  const pending=id=>s().sessions[id].pendingPermissions.map(it=>it.requestId)
  const roles=id=>s().sessions[id].items.filter(x=>['user','assistant'].includes(x.kind)).map(x=>x.kind)
  const select=async id=>{s().selectSession(id);await tick()}
  const deliver=(id,item)=>receive(id,item.event,item.seq,item.eventId)
  const init=id=>deliver(id,{seq:3,eventId:id+'live',event:{kind:'init',sdkSessionId:'sdk-'+id}})
  globalThis.window={agentDesk:{
    onSessionEvent(fn){receive=fn},onMemorySuggestion(){},onTerminalEvent(){},onBrowserEvent(){},onSettingsChanged(){},onDesktopNotification(){},
    listSessions:async()=>live,getSettings:async()=>({experienceMode:'assistant'}),
    getTranscript:async id=>transcripts.get(id)??[],
    async listPendingPermissions(id){
      reads[id]=(reads[id]||0)+1
      if(failing.has(id))throw new Error('test IPC unavailable')
      if(holds.has(id)){const h=holds.get(id);holds.delete(id);return h.promise}
      return known.get(id)??[]
    },
    createSession:async opts=>meta(opts.forkFromSdkSessionId?'fork':'resume'),
    recoverTaskSnapshot:async()=>meta('snapshot'),restoreCheckpoint:async id=>({applied:true,transcript:[ask(id)]}),
    setBrowserContextVisible:empty,listHistory:empty,listProviders:empty,listProjects:empty,listProjectWorkspaces:empty,
    listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty
  }}
  await s().init()
  for(const id of ['settled','added','old-list']){
    const latch=Promise.withResolvers()
    holds.set(id,latch)
    const old=id==='added'?[]:[request(id)]
    if(id==='settled') deliver(id,ask(id))
    await select(id)
    if(holds.has(id))throw Error('pending list was never called')
    if(id==='settled')deliver(id,resolve(id))
    if(id==='added')deliver(id,ask(id))
    if(id==='old-list')await select(id)
    const before=pending(id)
    latch.resolve(old)
    await tick()
    record('select-'+id,id==='added'?[id+'-1']:[],pending(id),{beforeDelayedResponse:before,latestSeq:s().sessions[id].lastSeq,reads:reads[id]})
  }
  for(const id of ['offline','init-down']){
    deliver(id,ask(id))
    const before=pending(id)
    failing.add(id)
    if(id==='offline')await select(id);else {init(id);await tick()}
    record(id+'-keep-known',[id+'-1'],pending(id),{before,reads:reads[id],permissionStateFields:Object.keys(s().sessions[id]).filter(k=>/permiss/i.test(k))})
    failing.delete(id);known.set(id,[request(id)]);await select(id)
    record(id+'-retry',[id+'-1'],pending(id))
  }
  for (const id of ['resume','fork','snapshot','checkpoint']){
    failing.add(id);transcripts.set(id,[ask(id)])
    if(id==='resume')await s().createSession({resumeSdkSessionId:'sdk-'+id})
    if(id==='fork')await s().createSession({forkFromSdkSessionId:'sdk-'+id})
    if(id==='snapshot')await s().recoverTaskSnapshot('rec')
    if(id==='checkpoint'){await select(id);await s().restoreCheckpoint('synthetic','chat',false)}
    await tick()
    record('failed-list-'+id,[],pending(id),{liveConfirmed:0,reads:reads[id]})
    failing.delete(id);await select(id)
    record('successful-list-'+id,[],pending(id))
  }
  {
    const id='fresh-checkpoint'
    live.push(meta(id)); await s().syncSession(id);await select(id)
    failing.add(id);await s().restoreCheckpoint('synthetic','chat',false)
    record('failed-list-new-checkpoint-event',[],pending(id),{reads:reads[id]})
    failing.delete(id);await select(id);record('retry-list-new-checkpoint-event',[],pending(id))
  }
  {
    const id='delayed-snapshot'
    const latch=Promise.withResolvers()
    transcripts.set(id,[ask(id)]);holds.set(id,latch)
    window.agentDesk.recoverTaskSnapshot=async()=>meta(id)
    const snapshot=s().recoverTaskSnapshot('deferred')
    await tick()
    record('history-while-waiting-for-confirmation',[],pending(id))
    latch.resolve([]);await snapshot
    record('history-after-confirmed-empty',[],pending(id))
  }
  for(const id of ['clean','init-first','stashed','reload']){
    transcripts.set(id,previous(id))
    if(id==='init-first'){init(id);await tick()}
    if(id==='stashed'){
      deliver(id,{seq:3,eventId:id+'live',event:{kind:'status',status:'idle'}})
      live.push(meta(id));await s().syncSession(id)
    }
    if(id==='reload'){
      await select(id)
      const before=roles(id)
      window.agentDesk.restoreCheckpoint=async()=>({applied:true,transcript:previous(id)})
      await s().restoreCheckpoint('synthetic','chat',false)
      record('checkpoint-retain-chat',['user','assistant'],roles(id),{before})
    }else{
      await select(id)
      record('history-'+id,['user','assistant'],roles(id),{lastSeq:s().sessions[id].lastSeq})
    }
  }
  await tick()
  delete globalThis.window
}
async function sidebar() {
  const input = readFileSync('src/renderer/src/components/Sidebar.tsx','utf8').replace(/\r\n/g,'\n')
  const start = input.indexOf('  const openHistoryEntry = async')
  const end = input.indexOf('\n  }',start)
  if (start<0 || end<0) throw Error('Check the openHistoryEntry source anchor')
  const body = transformSync(input.slice(start,end+4),{loader:'tsx',target:'node24'}).code
  const impl=new Function('window','useStore','syncSession','selectSession','resumeFromHistory','setStatusMessage','language',body+'\nreturn openHistoryEntry')
  for (const test of ['same','switch','late-fail']){
    const latch=Promise.withResolvers()
    const selected=[],resumes=[],alerts=[]
    const list=[meta('A'),meta('B')]
    let calls=0
    const listSessions=async()=>++calls===1?latch.promise:test==='same'?[]:list
    const selectSession=id=>selected.push(id)
    const syncSession=async()=>true
    const open=impl({agentDesk:{listSessions}},{getState:()=>({selectSession,syncSession})},syncSession,selectSession,async e=>resumes.push(e.id),()=>alerts.push(true),'zh')
    const late=open(meta('A')); await open(meta(test==='same'?'A':'B'))
    if(test==='late-fail')latch.reject(new Error('stale')); else latch.resolve(test==='same'?[]:list)
    await late
    const detail={calls,selected,resumeCalls:resumes.length,alerts:alerts.length}
    if(test==='same')record('same-history-double-open',1,resumes.length,detail)
    if(test==='switch')record('A-then-B-owner','B',selected.at(-1),detail)
    if(test==='late-fail')record('late-error-after-switch',0,alerts.length,detail)
  }
}
async function main(){
 await runStore(); await sidebar()
 const mismatches=checks.filter(x=>!x.matched).length
 console.log(JSON.stringify({scope:'Store + Sidebar function with simulated IPC, no execution',total:checks.length,mismatches,checks},null,2))
 if(mismatches)process.exitCode=1
}
main().catch(e=>{console.error(e);process.exitCode=2})

