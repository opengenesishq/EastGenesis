// Run from the EastGenesis root with Node 24. Uses real source and synthetic IPC.
// The original 11 scenarios come from the startup experiment of 2026-12-24.
// No comparison patch, Electron instance, real credentials or external effects.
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
const cases = [
  ['history-only', []], ['live', ['1']], ['resolved-pair', []], ['resolve-after', []],
  ['slow-transcript', []], ['slow-list', []], ['resolved-in-transcript', []],
  ['new-live-request', ['1']], ['two-requests', ['2']], ['allow-while-waiting', []], ['list-only', ['1']]
]
async function run(text) {
  delete globalThis.window
  const store = storeFrom(text)
  const metas = cases.map(([id]) => ({ id, sdkSessionId: 'sdk-' + id,
    status: id === 'history-only' ? 'idle' : 'running', businessLineId: 'assistant', taskStrategy: 'execute' }))
  const hold = Promise.withResolvers()
  const empty = async () => []
  const reads = new Set()
  let receive
  const waitOnTranscript = new Set(['slow-transcript', 'new-live-request', 'two-requests', 'allow-while-waiting'])
  globalThis.window = { agentDesk: {
    onSessionEvent(fn) { receive = (id, item) => fn(id, item.event, item.seq, item.eventId) },
    onMemorySuggestion() {}, onTerminalEvent() {}, onBrowserEvent() {}, onSettingsChanged() {}, onDesktopNotification() {},
    listSessions: async () => metas, getSettings: async () => ({ experienceMode: 'assistant' }),
    async listPendingPermissions(id) {
      reads.add(id)
      const snapshot = ['resolved-pair','history-only','new-live-request'].includes(id) ? [] : [request(id)]
      if (id === 'two-requests') snapshot.push(request(id, '2'))
      if (id === 'slow-list') await hold.promise
      return snapshot
    },
    async getTranscript(id) {
      if (waitOnTranscript.has(id)) await hold.promise
      if (id === 'resolved-pair' || id === 'resolved-in-transcript') return [ask(id), resolve(id)]
      if (id === 'two-requests') return [ask(id), ask(id, 2)]
      if (id === 'list-only' || id === 'new-live-request') return []
      return [ask(id)]
    },
    listHistory: empty, listProviders: empty, listProjects: empty, listProjectWorkspaces: empty,
    listTaskSnapshots: empty, listModelAttemptReconciliations: empty, listProjectWorkItems: empty, listSupervisorRuns: empty
  }}
  const starting = store.getState().init()
  await new Promise(done => setImmediate(done))
  deepStrictEqual(reads, new Set(metas.map(m => m.id)))
  for (const id of ['slow-transcript', 'slow-list']) receive(id, resolve(id))
  receive('allow-while-waiting', resolve('allow-while-waiting', 2, 'allow'))
  receive('new-live-request', ask('new-live-request'))
  receive('two-requests', resolve('two-requests', 3))
  const pending = id => store.getState().sessions[id].pendingPermissions.map(r => r.requestId).sort()
  for (const id of ['slow-transcript', 'slow-list', 'allow-while-waiting']) deepStrictEqual(pending(id), [])
  hold.resolve()
  await starting
  receive('resolve-after', resolve('resolve-after'))
  return cases.map(([id, suffixes]) => {
    const expected = suffixes.map(suffix => request(id, suffix).requestId)
    const actual = pending(id)
    return { id, expected, actual, lastSeq: store.getState().sessions[id].lastSeq,
      matched: JSON.stringify(expected) === JSON.stringify(actual) }
  })
}

const tick = () => new Promise(done => setImmediate(done))
const checks = []
function record(id, expected, actual, detail) {
  checks.push({ id, expected, actual, matched: JSON.stringify(expected) === JSON.stringify(actual), detail })
}
async function replayPaths() {
  delete globalThis.window
  const store = storeFrom(source)
  const state = () => store.getState()
  const meta = (id, status = 'idle') => ({
    id, sdkSessionId: 'sdk-' + id, status, businessLineId: 'assistant', taskStrategy: 'execute'
  })
  const counts = {}
  const calls = {}
  const metas = [meta('active'), meta('lazy'), meta('nonempty'), meta('from-init'),
    meta('failed-query', 'running'), meta('live-order', 'running'), meta('duplicate', 'running')]
  const pending = id => state().sessions[id].pendingPermissions.map(item => item.requestId).sort()
  const read = id => ({ pending: pending(id), listCalls: counts[id] || 0, transcriptCalls: calls[id] || 0 })
  let receive
  let queryDown = true
  const empty = async () => []
  const hold = Promise.withResolvers()
  globalThis.window = {agentDesk: {
    onSessionEvent(fn) { receive = (id, item) => fn(id, item.event, item.seq, item.eventId) },
    onMemorySuggestion() {}, onTerminalEvent() {}, onBrowserEvent() {}, onSettingsChanged() {}, onDesktopNotification() {},
    listSessions: async () => metas, getSettings: async () => ({experienceMode:'assistant'}),
    async listPendingPermissions(id) {
      counts[id] = 1 + (counts[id] || 0)
      if (id === 'failed-query' && queryDown) throw 'synthetic IPC failure'
      return ['failed-query','nonempty','duplicate','live-order'].includes(id) ? [request(id)] : []
    },
    async getTranscript(id) {
      calls[id] = 1 + (calls[id] || 0)
      if (id === 'live-order') await hold.promise
      if (id === 'active' || id === 'nonempty') return []
      return [ask(id, id === 'from-init' ? 2 : 1)]
    },
    createSession: async () => meta('history'),
    recoverTaskSnapshot: async () => meta('snapshot'),
    restoreCheckpoint: async id => ({ applied:true, transcript:[ask(id)] }),
    setBrowserContextVisible: empty, listHistory: empty, listProviders: empty, listProjects: empty,
    listProjectWorkspaces: empty, listTaskSnapshots: empty, listModelAttemptReconciliations: empty,
    listProjectWorkItems: empty, listSupervisorRuns: empty
  }}
  const starting = state().init()
  await tick()
  receive('live-order',resolve('live-order',3))
  receive('live-order',ask('live-order'))
  hold.resolve()
  await starting
  record('resolve-before-old-request',[],pending('live-order'),read('live-order'))
  const afterFailure = read('failed-query')
  queryDown = false
  state().selectSession('failed-query')
  await tick()
  record('retry-on-select',['failed-query-1'],pending('failed-query'),{afterFailure,afterReturn:read('failed-query')})
  for (const id of ['lazy','nonempty']) {
    state().selectSession(id)
    await tick()
    record('select-'+id, id === 'lazy' ? [] : [id+'-1'],pending(id),read(id))
  }
  receive('from-init',{seq:1,eventId:'fresh-init',event:{kind:'init',sdkSessionId:'sdk-from-init'}})
  await tick()
  record('init-history-only',[],pending('from-init'),read('from-init'))
  await state().createSession({resumeSdkSessionId:'sdk-history'})
  record('resume-history-only',[],pending('history'),read('history'))
  await state().recoverTaskSnapshot('test-snapshot')
  record('snapshot-history-only',[],pending('snapshot'),read('snapshot'))
  state().selectSession('active')
  await tick()
  await state().restoreCheckpoint('synthetic-message','chat',false)
  record('checkpoint-history-only',[],pending('active'),read('active'))
  receive('duplicate',{...ask('duplicate'),seq:2,eventId:'duplicate/event/2'})
  record('same-request-new-envelope',['duplicate-1'],pending('duplicate'),read('duplicate'))
  receive('duplicate',resolve('duplicate',3))
  record('resolve-removes-copies',[],pending('duplicate'),read('duplicate'))
  delete globalThis.window
}

const { transformSync } = local('esbuild')
function loadFile(name, deps = {}) {
  const code = transformSync(readFileSync(name,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
  const current = {exports:{}}
  new Function('module','exports','require',code)(current, current.exports, id => deps[id] ?? {})
  return current.exports
}
async function checkDenials() {
  const reason = loadFile('src/main/native-tool-denial-reason.ts')
  const audit = []
  const none = () => undefined
  const failGrant = () => { throw Error('synthetic grant failure') }
  let cancelFails = false
  const {NativeToolRuntime} = loadFile('src/main/native-tool-runtime.ts',{
    'node:crypto':local('node:crypto'),
    './native-tool-denial-reason':reason,
    './permission/permission-manager':{
      GUI_TEMPORARY_GRANT_MESSAGE:'temporary-gui', TOOL_TEMPORARY_GRANT_MESSAGE:'temporary-tool',
      grantTemporaryGuiAutomation:failGrant,grantTemporaryToolCapability:failGrant,
      temporaryGuiGrantScopeLabel:none,temporaryToolGrantScopeLabel:none
    },
    './permission/tool-capabilities':{classifyToolCapabilities:()=>[]},
    './permission/audit-log':{writeSessionAuditLog:(_,data)=>audit.push(data)},
    './task/effect-runtime':{cancelEffectExecution:async()=>{if(cancelFails)throw Error('synthetic ledger failure')}}
  })
  for (const test of ['deny','temporary-tool','temporary-gui','interrupt','change','ledger']) {
    const events = []
    audit.length = 0
    const runtime = new NativeToolRuntime({id:'fixture',cwd:'.'},event=>events.push(event))
    const waiting = runtime.requestToolPermission(test === 'temporary-gui' ? 'gui_click' : 'write_file',{},'unit')
    const req = runtime.pendingPermissions()[0]
    const grant = test.startsWith('temporary-')
    if (test === 'interrupt') runtime.rejectAllPending('synthetic interruption')
    else if (test === 'change') runtime.rejectAllPending('synthetic change','authorization-lost')
    else runtime.respondPermission(req.requestId,grant,grant ? test : undefined)
    runtime.respondPermission(req.requestId,true)
    const decision = await waiting
    cancelFails = test === 'ledger'
    const result = await runtime.settlePermissionDenial({id:'synthetic-effect'},decision)
    const kind = reason.classifyDenialReason(decision)
    const resolved = events.filter(e=>e.kind === 'permission-resolved')
    const falselyAttributed = kind === 'user-denied' || audit.some(a=>a.source === 'user' && a.action === 'deny')
    const detail = {kind,reasonInEvent:resolved[0]?.reasonKind ?? null,reasonInResult:result.reasonKind ?? null,
      audit:audit.map(a=>({action:a.action,source:a.source,kind:a.reasonKind ?? null})),output:result.output}
    record('response-'+test, {blocked:true,oneResolution:true,attributedToUser:test==='deny'||test==='ledger',
      status:test==='ledger'?'waiting_reconciliation':'abandoned'},
      {blocked:decision.allow === false && !result.ok,oneResolution:resolved.length === 1 && runtime.pendingPermissions().length === 0,
      attributedToUser:falselyAttributed,status:result.effectStatus},detail)
  }
}
function keyRouting() {
  const {selectProviderKey} = loadFile('src/main/providerKeyRouting.ts')
  const start = 100000000, key = { id:'A',sessionOnly:true,lastFailureAt:start }
  const other = { id:'B',sessionOnly:true }
  for (const [id,keys,offset,mode,expected,options] of [
    ['before',[key],299999,'preferred','失败冷却中'],
    ['at',[key],300000,'preferred','A'],
    ['after',[key],300001,'preferred','A'],
    ['manual',[key,other],1,'manual','失败冷却中'],
    ['automatic',[key,other],1,'automatic','B'],
    ['preferred',[key,other],1,'preferred','B'],
    ['no-key',[{id:'A'}],1,'automatic','缺少凭据'],
    ['unavailable',[key],1,'preferred','凭据当前不可解密',{available:()=>false}],
    ['disabled',[{...key,disabled:true}],1,'preferred','已禁用'],
    ['budget',[{...key,policy:{monthlyBudgetUsd:5}}],300001,'preferred','已达到月度预算',
      {metrics:new Map([['A',{monthlySpendUsd:5}]])}],
    ['balance',[{...key,policy:{minimumBalanceUsd:5}}],300001,'preferred','余额低于保留底线',
      {metrics:new Map([['A',{balanceRemainingUsd:4}]])}]
  ]) {
    const actual = selectProviderKey(keys,{activeKeyId:'A',routingMode:mode,now:start+offset,...options})
    record('key-'+id,expected,actual.key?.id ?? actual.blocked.get('A') ?? null,{offsetMs:offset,mode})
  }
}
function providerViews() {
  const routing = loadFile('src/main/providerKeyRouting.ts')
  const records = loadFile('src/main/provider/providerKeyRecords.ts',{'../providerKeyRouting':routing})
  const fake = {safeValue:''}
  const providers = loadFile('src/main/providers.ts',{
    './providerKeyRouting':routing, './provider/providerKeyRecords':records,
    './provider/providerStoreRepository':{ProviderStoreRepository:class {}},
    './provider/providerConnectionStore':{providerConnectionStore:()=>({})},
    './provider/providerCredentialMetrics':{providerCredentialMetrics:()=>new Map()},
    './providerCredentialRuntime':{inspectProviderCredential:()=>({storage:'session',available:true})},
    './providerCredentialBroker':{inspectProviderBaseUrl:()=>fake,inspectProviderCustomHeaders:()=>fake},
    './provider/providerCredentialHeaders':{resolvedProviderCredentialHeaderNames:()=>[]},
    './provider/providerEngine':{resolveProviderEngine:()=> 'openai'}
  })
  const key = {id:'A',label:'synthetic',encryptedToken:'',sessionOnly:true,createdAt:1}
  const base = {id:'synthetic',name:'fixture',activeKeyId:'A',authMode:'api-key',apiKeys:[key]}
  for (const [id,change,expected] of [
    ['normal',{},[true,true,true,true,false]],
    ['cooldown',{apiKeys:[{...key,lastFailureAt:Date.now()}]},[true,true,false,false,false]],
    ['migration',{credentialMigrationRequired:true},[false,false,false,false,true]],
    ['disabled',{apiKeys:[{...key,disabled:true}]},[false,false,false,false,false]],
    ['empty',{apiKeys:[]},[false,false,false,false,false]],
    ['no-auth',{authMode:'none',apiKeys:[]},[false,true,false,true,false]]
  ]) {
    const p = {...base,...change}
    const v = providers.toView(p)
    const decision = providers.selectProviderCredential(p)
    const observed = [v.hasToken,v.ready,!!v.activeKeyId,decision.available,v.credentialMigrationRequired]
    record('view-'+id,expected,observed,{
      fields:['hasToken','ready','hasActiveKey','selectionAvailable','migrationRequired'],
      providerHasToken:providers.providerHasToken(p),blocked:v.apiKeys[0]?.routingBlockedReason
    })
  }
}
async function sidebar() {
  const input = readFileSync('src/renderer/src/components/Sidebar.tsx','utf8').replace(/\r\n/g,'\n')
  const start = input.indexOf('  const openHistoryEntry = async')
  const end = input.indexOf('\n  }',start)
  if (start<0 || end<0) throw Error('Check the openHistoryEntry source anchor')
  const body = transformSync(input.slice(start,end+4),{loader:'tsx',target:'node24'}).code
  for (const [scenario,live,expected] of [
    ['absent',[],'resume:old'],['exact',['old'],'select-synced:old'],
    ['unique',['new'],'select-synced:new'],['ambiguous',['new','other'],'message']
  ]) {
    const sessions = {}
    const liveMetas = live.map(id=>({id,sdkSessionId:'sdk',status:'idle'}))
    const syncSession = async id => {
      const meta = liveMetas.find(m=>m.id === id)
      if (meta) sessions[id] = {meta}
      return Boolean(meta)
    }
    const output = []
    const selectSession = id => output.push((sessions[id]?'select-synced:':'select-missing:')+id)
    const impl = new Function('window','useStore','syncSession','selectSession','resumeFromHistory','setStatusMessage','language',
      body+'\nreturn openHistoryEntry')
    const open = impl({agentDesk:{listSessions:async()=>liveMetas}},
      {getState:()=>({sessions,syncSession,selectSession})},syncSession,selectSession,
      async entry=>output.push('resume:'+entry.id),()=>output.push('message'),'zh')
    await open({id:'old',sdkSessionId:'sdk'})
    record('history-'+scenario,[expected],output)
  }
}
async function main() {
  const groups = {}
  const original = await run(source)
  groups.startup = original
  for(const [name,test] of Object.entries({replay:replayPaths,denials:checkDenials,keys:keyRouting,views:providerViews,history:sidebar})) {
    const start = checks.length
    await test()
    groups[name] = checks.slice(start)
  }
  const counts = Object.fromEntries(Object.entries(groups).map(([k,v])=>[k,{passed:v.filter(x=>x.matched).length,total:v.length}]))
  const files = [sourcePath,'src/renderer/src/store/session-transcript-hydrator.ts',
    'src/renderer/src/components/Sidebar.tsx','src/main/native-tool-runtime.ts','src/main/native-tool-denial-reason.ts',
    'src/main/providerKeyRouting.ts','src/main/providers.ts','src/main/provider/providerKeyRecords.ts','scripts/native-tool-denial-reason.spec.ts']
  const sha256LF = Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(f,'utf8').replace(/\r\n/g,'\n')).digest('hex')]))
  console.log(JSON.stringify({node:process.version,platform:process.platform,synthetic:true,releaseClaim:false,counts,sha256LF,groups},null,2))
  if (original.concat(checks).some(x=>!x.matched)) process.exitCode = 1
}
main().catch(error=>{console.error(error);process.exitCode=2})
