'use strict'
// Run real receipt IPC, the SessionManager queue, native aggregate accounting,
// charge ownership and renderer rollback. Every ledger and engine here is a
// local fixture. No remote transport, actual Electron window or user profile.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { mkdtempSync, writeFileSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { Socket } = require('node:net')
require('tsx/cjs')
const root = mkdtempSync(join(tmpdir(), 'r404-charge-'))
Object.assign(process.env, { HOME:root, USERPROFILE:root, APPDATA:root, LOCALAPPDATA:root,
  CAOGEN_TEMPORARY_PROFILE_ID:'charges-fixture', ELECTRON_OVERRIDE_DIST_PATH:root })
let transport = 0, modals = 0, writes = 0, history = [], active = [], failures = [], frozenFailure
global.fetch = Socket.prototype.connect = () => { transport++; throw Error('Network disabled') }
const channels = new Map()
const sender = {}, event = { sender, senderFrame:{} }, win = { isDestroyed:() => false }
let role = 'main', task = 'parent', trusted = true, language = 'zh'
const electron = {
  app:{ getPath:() => root, isPackaged:false }, BrowserWindow:{ fromWebContents:() => win, getAllWindows:() => [] },
  ipcMain:{ handle:(name,handler) => channels.set(name,handler) },
  dialog:{ showMessageBox:() => { modals++; throw Error('No confirmation expected') } }
}
const main = resolve(__dirname,'../src/main')
const managerFile = join(main,'sessionManager.ts')
const ipcFile = join(main,'ipc.ts')
const chargeFile = join(main,'ipc/task-charge-handlers.ts')
const get = path => require(join(main,path + '.ts'))
const mock = (path, exports) => {
  const id = require.resolve(join(main,path + '.ts'))
  require.cache[id] = { id, filename:id, loaded:true, exports }
}
const nop = () => {}
const settings = { getSettings:() => ({ language, budgetUsdPerSession:0, budgetUsdPerMonth:0 }) }
mock('settings',settings)
mock('history',{ listHistory:() => history })
mock('model/drive',{ settingsForCaoGenDrive:settings => settings })
mock('providers',{ listProviders:() => [{id:'local',engine:'openai',models:['valid']}],
  resolveProviderEngine:item=>item.engine, getProvider:() => undefined })
mock('council/council-request-guard',{ councilBudgetConstraints:() => ({ budgets:[], observed:[] }), assertCouncilSend:nop })
const original = Module._load
let manager, diagnostics
const stubs = {
  './session-execution-ownership':{ assertPersistedSessionExecutionAllowed:nop },
  './task/frozen-routing-continuation':{ lastSuccessfulContinuationAttempt:nop },
  './task/frozen-routing-from-session':{ frozenPolicyForSessionRun:() => ({ fixture:true }) },
  './task/frozen-routing-binding':{ bindFrozenRunRoutingPolicy:({ sessionId }) => {
    if (frozenFailure) throw frozenFailure
    return manager.taskRuns.get(sessionId)
  } },
  './task/task-snapshot':{ listTaskSnapshots:() => [] },
  './session-runtime-continuation':{ prepareRuntimeContinuation:({ session }) => session },
  './digital-worker/session-action-policy':{ configureDigitalWorkerActionPolicyRoot:nop, digitalWorkerSendPolicyError:nop },
  './task-handoff/execution-gate':{ taskHostSubject:nop, getTaskHostExecutionGate:() => ({
    claim:nop, withPermit:(_,fn) => fn(), withPermitSync:(_,fn) => fn()
  }) }
}
Module._load = function(name,parent,...rest) {
  if (name === 'electron') return electron
  if (parent?.filename === managerFile && Object.hasOwn(stubs,name)) return stubs[name]
  // Real session control and typed error. Only the policy evaluator's result
  // is injected so mixed diagnostics can be tested deterministically.
  if (parent?.filename === join(main,'session-routing-control.ts')) {
    if (name === './routing-service/session-routing-capture') return {
      captureSessionRouting:() => ({ context:{ userIntent:{ kind:'global_auto' } }, snapshots:{ providers:[] } }) }
    if (name === './model/routing-policy/routing-policy-evaluator') return {
      evaluateRoutingRuleSet:() => ({ status:'blocked', diagnostics }) }
  }
  if (parent?.filename === chargeFile) {
    if (name === '../desktop-window-registry') return { desktopWindowRole:() => role }
    if (name === '../task-window') return { taskSessionForWindow:() => task }
    if (name === './workflow-ledger-handlers') return { assertTrustedWorkflowLedgerSender:ev => {
      if (ev !== event || !trusted) throw Error('untrusted')
    } }
  }
  if (parent?.filename === ipcFile && name.startsWith('.') &&
    !['./sessionManager','./ipc/session-ready-handler','./ipc/session-message-input','./model/native-request-budget',
      './ipc/task-charge-handlers','./session-routing-control'].includes(name)) {
    // No unrelated main-process services or UI registrations in this fixture.
    return new Proxy({}, { get:(_,key) => key === '__esModule' ? true :
      ['browserViewManager','terminalManager'].includes(key) ? { subscribe:nop } : nop })
  }
  return original.call(this,name,parent,...rest)
}
const { pendingGoalChargeNotice, nativeBudgetSnapshot } = get('model/native-request-budget')
const store = get('budget/request-budget-store')
const { goalChargeNotice, isPendingGoalNotice } = get('../shared/task-charge-types')
const { FrozenRoutingPolicyError } = get('task/frozen-routing-policy')
get('session-routing-control')
const { withSessionOperationQueue } = get('session-operation-queue')
const { sendActiveSessionMessage } = require('../src/renderer/src/store/session-send.ts')
manager = get('sessionManager').sessionManager
manager.whenInitialized = async () => {}
manager.taskPlans = { authorizeSend:() => true, withFirstModelBinding:(_id,fn) => fn() }
manager.taskSnapshotReplay = { blocksOrdinarySend:() => false }
manager.supervisor = { blocksSend:() => false, authorizeSend:nop, settleAcceptedSend:nop }
manager.council = { loadSnapshots:nop }
manager.modelAttemptRecoveryGate = { refreshBeforeSend:nop, decideSend:() => ({ allowed:true }), acceptedSend:nop }
manager.sessionStarts = { ensure:nop }
manager.writeTaskSnapshot = async () => { writes++ }
manager.list = () => active
get('ipc').registerIpc()
Module._load = original
const invoke = (name,...args) => channels.get(name)(event,...args)
const now = Date.now() - 120000
const meta = (id, extra = {}) => ({ id, workspaceId:'project', goalId:'goal', workItemId:'work-'+id,
  sdkSessionId:'sdk-'+id, providerId:'local', createdAt:now, status:'idle', costUsd:0, budgetUsd:0,
  businessLineId:'studio', model:'auto', routingScope:'global', engine:'openai', taskStrategy:'view', ...extra })
const parent = meta('parent'), first = meta('first'), second = meta('second')
const work = [parent,first,second,meta('old'),meta('pending'),meta('shadow')]
const project = { schemaVersion:1, revision:1, workspaces:[{ id:'project', status:'active' }],
  goals:[{ id:'goal', projectId:'project', budget:{ amount:1, currency:'USD' } }],
  workItems:work.map(m => ({ id:m.workItemId, projectId:'project', goalId:'goal' })), events:[] }
const save = () => writeFileSync(join(root,'project-workspace.json'),JSON.stringify(project))
const ledger = join(root,'request-budget-reservations.json')
const owner = m => ({ projectId:m.workspaceId, goalId:m.goalId, workItemId:m.workItemId, createdAt:m.createdAt })
const scope = m => ({ sessionId:m.id, sdkSessionId:m.sdkSessionId, taskOwner:owner(m), sessionTextCostUsd:0,
  monthlyTextSpentUsd:0, observedSessions:[], aggregateBudgetIds:['goal:project:goal'] })
function hold(m, id, { estimatedUsd = .1, legacy = false, inFlight = false } = {}) {
  const binding = scope(m)
  if (legacy) delete binding.taskOwner
  store.reserveRequestBudget({ rootDir:root, id, scope:binding, kind:'model', model:'private-model',
    providerId:'private-provider', estimatedUsd:inFlight ? undefined : estimatedUsd })
  if (!inFlight) store.settleRequestBudget({ rootDir:root, id, status:'unknown', observedUsd:.02 })
}
const settle = (id, cost) => store.settleRequestBudget({ rootDir:root, id, status:'settled', actualUsd:cost })
const sent = []
const engine = { meta:parent, pendingPermissions:()=>[], rejectSend:text => failures.push(text), send:p => { sent.push(p); return true } }
manager.sessions.set(parent.id,engine)
active = [parent, first]
history = [first, second]
const list = flag => invoke('taskCharges:list',parent.id,flag)
const send = (receipt = true, payload = { text:'do not replay' }) => invoke('sessions:send',parent.id,payload,receipt)
const pending = (action='send') => goalChargeNotice(action,language === 'zh',true)
const pass = []
async function check(label, fn) {
  try { await fn() } catch (e) { console.error('FAIL',label,failures); throw e }
  pass.push(label)
  console.log('PASS',label)
}
async function run() {
  save()
  await check('no prompt for healthy, unbound or unrelated session',async () => {
    assert.equal(pendingGoalChargeNotice(parent,'send'),undefined)
    assert.equal(pendingGoalChargeNotice(undefined,'send'),undefined)
    assert.equal(pendingGoalChargeNotice(meta('other',{ goalId:undefined }),'send'),undefined)
    assert.deepEqual(await send(true,{ text:'  ' }),{ accepted:false })
  })
  await check('while queued an unpriced request starts, no review or run',async () => {
    let release
    const locked = withSessionOperationQueue(parent.id,()=>new Promise(resolve => { release=resolve }))
    await Promise.resolve()
    const sending = send()
    await new Promise(resolve => setImmediate(resolve))
    hold(first,'in-flight',{ inFlight:true })
    release()
    await locked
    const response = await sending
    assert.deepEqual(response,{ accepted:false, reason:goalChargeNotice('send',true,false) })
    assert.equal(isPendingGoalNotice(response.reason),false)
    assert.deepEqual((await list(true)).sources,[])
    assert.equal(writes,0)
    assert.deepEqual(sent,[])
  })
  await check('two active holds and a historical sibling are visible only as links',async () => {
    hold(first,'charge-1'); hold(first,'charge-2'); hold(second,'charge-3')
    assert.deepEqual(await send(),{ accepted:false, reason:pending() })
    assert.equal(await send(false),false)
    assert.equal(writes,0)
    assert.deepEqual(failures,[])
    assert.deepEqual(sent,[])
    assert.equal(manager.taskRuns.get(parent.id),undefined)
    const data = await list(true)
    assert.deepEqual(data.sources,[{sessionId:'first',createdAt:now,pending:2},{sessionId:'second',createdAt:now,pending:1}])
    assert.deepEqual(data.rows,[])
    assert.doesNotMatch(JSON.stringify(data),/private|sdk-|charge-|token|observed|estimate|reference/i)
    for (const flag of [undefined,false,'true',1,{}]) assert.equal((await list(flag)).sources,undefined)
    assert.equal(nativeBudgetSnapshot(parent).aggregateUsage[0].uncertainCount,4)
  })
  await check('original task and trusted window required, no dialog',async () => {
    role='task'; task='first'
    await assert.rejects(list(true),/unavailable/)
    task=parent.id; trusted=false
    await assert.rejects(list(true),/unavailable/)
    trusted=true; role='popup'
    await assert.rejects(list(true),/unavailable/)
    role='task'; assert.equal((await list(true)).sources.length,2)
    const row = store.listOwnCharges(root,{ ...owner(first),sessionId:first.id,sdkSessionId:first.sdkSessionId }).rows[0]
    assert.equal(await invoke('taskCharges:confirm',parent.id,{ token:row.token, amount:'0.10', referenceHash:'a'.repeat(64) }),'stale')
    role='main'
  })
  await check('owner creation, SDK, work, goal, desktop and ambiguous history boundaries',async () => {
    for (const change of [{createdAt:now-1},{sdkSessionId:'other'},{sdkSessionId:''},{workspaceId:'foreign'},
      {workItemId:first.workItemId},{goalId:'foreign'},{desktopAssistMode:'teach'}]) {
      history = [first,{ ...second,...change }]
      assert.deepEqual((await list(true)).sources.map(t=>t.sessionId),['first'])
    }
    history = [first,second,second]
    assert.deepEqual((await list(true)).sources.map(t=>t.sessionId),['first'])
    history = [first,second]
    const old = meta('old')
    hold(old,'old-unbound',{ legacy:true })
    history.push(old)
    assert.equal((await list(true)).sources.length,2)
    settle('old-unbound',.01)
  })
  await check('unbounded goal does not acquire an invented cap',async () => {
    const original = project.goals[0].budget
    delete project.goals[0].budget; save()
    assert.equal(pendingGoalChargeNotice(parent,'send'),undefined)
    project.goals[0].budget = original; save()
  })
  await check('corrupt ledger is masked and never converted to manual review',async () => {
    const bytes = readFileSync(ledger)
    try {
      writeFileSync(ledger,'{"private":')
      const response = await send()
      assert.equal(response.accepted,false)
      assert.match(response.reason,/无法读取目标预算/)
      assert.doesNotMatch(response.reason,/private|json|charge-|[\\\/]/i)
      await assert.rejects(list(true),/unavailable/)
    } finally { writeFileSync(ledger,bytes) }
  })
  await check('only explicit budget-only routing failures are attributed to this goal',async () => {
    const budget = { code:'HARD_CONSTRAINT_EXCLUDED', path:'$.budget', message:'budget fixture' }
    const invalid = { ...budget, code:'TARGET_UNAVAILABLE', path:'$.selection', message:'bad connection' }
    const control = providerId => ({kind:'locked',target:{providerId,model:'valid'}})
    for (const channel of ['sessions:setModel','sessions:setRoutingControl']) {
      const valid = channel === 'sessions:setModel' ? 'valid' : control('local')
      for (language of ['zh','en']) {
        await assert.rejects(invoke('sessions:setModel',parent.id,''),/有效模型/)
        await assert.rejects(invoke('sessions:setRoutingControl',parent.id,control('deleted')),/Provider 不存在/)
        for (diagnostics of [[invalid],[budget,invalid],[],[{...budget,path:'$.selection'}]]) {
          await assert.rejects(invoke(channel,parent.id,valid),e => !isPendingGoalNotice(e.message) && /路由不可执行/.test(e.message))
        }
        diagnostics=[budget]
        await assert.rejects(invoke(channel,parent.id,valid),e => e.message===pending('switch'))
        assert.equal(parent.modelChange,undefined)
        assert.equal(isPendingGoalNotice("Error invoking remote method '"+channel+"': Error: "+pending('switch')),true)
        assert.equal(isPendingGoalNotice('fake reason '+pending('switch')),false)
      }
    }
    language='zh'
  })
  await check('composer rolls back only its temporary row and retains the entire draft',async () => {
    const originalItem = {kind:'user',id:'prior',text:'paid and complete',messageId:'prior'}
    const draft = {text:'  draft\nsecond line  ',images:[],documents:[]}, before = structuredClone(draft)
    const state = {activeId:parent.id,sessions:{parent:{meta:{...parent},items:[originalItem]}},settings:{language:'zh'}}
    const access = { getState:()=>state,setState:patch=>Object.assign(state,typeof patch==='function'?patch(state):patch),
      nextId:()=> 'candidate' }
    const runtime = new EventTarget()
    runtime.agentDesk = { sendMessageWithReceipt:(_id,payload) => send(true,payload) }
    global.window=runtime
    for (let i=0;i<2;i++) {
      await assert.rejects(sendActiveSessionMessage(access,draft,draft),e=>e.message === pending())
      assert.deepEqual(draft,before)
      assert.deepEqual(state.sessions.parent.items,[originalItem])
      assert.equal(state.sessions.parent.meta.status,'idle')
    }
    runtime.agentDesk.sendMessageWithReceipt=async () => {
      state.sessions.parent.items.at(-1).messageId='authoritative'
      throw Error('lost reply')
    }
    await assert.rejects(sendActiveSessionMessage(access,draft,draft),/lost reply/)
    assert.equal(state.sessions.parent.items.at(-1).messageId,'authoritative')
    assert.equal(writes,0)
    assert.deepEqual(sent,[])
  })
  await check('late receipts are idempotent, conflict stays rejected, no resubmission',async () => {
    settle('in-flight',.002); settle('charge-1',.011); settle('charge-1',.011)
    assert.throws(()=>settle('charge-1',.012),/cannot be replaced/)
    assert.deepEqual((await list(true)).sources.map(s=>s.pending),[1,1])
    settle('charge-2',.013)
    assert.deepEqual((await list(true)).sources.map(s=>s.sessionId),['second'])
    assert.equal(pendingGoalChargeNotice(parent,'send'),pending())
    settle('charge-3',.015)
    assert.deepEqual((await list(true)).sources,[])
    assert.equal(pendingGoalChargeNotice(parent,'send'),undefined)
    assert.equal(writes,0)
    assert.deepEqual(sent,[])
    assert.equal(nativeBudgetSnapshot(parent).aggregateUsage[0].uncertainCount,0)
  })
  await check('executed frozen run rejects direct reuse with recovery and approval guidance',async () => {
    frozenFailure = new FrozenRoutingPolicyError('RUN_ALREADY_STARTED','private fixture')
    for (language of ['en','zh']) {
      const response=await send()
      assert.equal(response.accepted,false)
      assert.match(response.reason,language==='zh'?/恢复中心.*新版本.*审批/:/Recovery.*approve a new version/)
      assert.doesNotMatch(response.reason,/private/)
      assert.equal(failures.at(-1),response.reason)
    }
    assert.deepEqual(sent,[])
    frozenFailure = undefined
  })
  await check('only a later deliberate click dispatches once with a main-issued id',async () => {
    const response = await send(true,{text:'deliberate',messageId:'untrusted'})
    assert.equal(response.accepted,true)
    assert.equal(response.sessionId,parent.id)
    assert.equal(sent.length,1)
    assert.notEqual(sent[0].messageId,'untrusted')
    assert.equal(sent[0].messageId,response.messageId)
    assert.equal(sent[0].text,'deliberate')
  })
  assert.equal(modals,0); assert.equal(transport,0)
  console.log(JSON.stringify({checks:pass.length,transport,modals,manualDispatches:sent.length}))
}
run().catch(error => { console.error(error); process.exitCode=1 })
