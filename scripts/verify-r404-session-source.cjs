'use strict'
// Source-boundary regression. No real profiles, task stores, engines, windows or IPC transports.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { build, transformSync } = require('esbuild')
const root = path.resolve(__dirname,'..')
const baseline = process.argv.includes('--baseline')
const ref = '18013124c513ede08b014e2542349504459e8665'
const rows = []
function check(name, ok, counts) { rows.push({name, ok:Boolean(ok), counts}) }
const files = new Map()
function source(file) {
  if (!files.has(file)) files.set(file, baseline
    ? execFileSync('git',['show',ref+':'+file], {cwd:root,encoding:'utf8',maxBuffer:4*1024*1024,
        windowsHide:true,env:{ ...process.env,GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1' }})
    : fs.readFileSync(path.join(root,file),'utf8'))
  return files.get(file)
}
function unit(file, mocks = {}, append = '') {
  const module = {exports:{}}
  const output = transformSync(source(file)+append,{format:'cjs',loader:'ts',target:'node22'}).code
  const substitute = key => {
    if (key in mocks) return mocks[key]
    if (key === 'node:crypto') return require(key)
    if (key.endsWith('/shared/session-conversation-source')) return unit('src/shared/session-conversation-source.ts')
    // The private history reader shares a file with the entire engine planner.
    // Never load that dependency tree in the isolated test.
    if (file.endsWith('/session-create-lifecycle.ts')) return {}
    throw Error('Unmocked import '+key+' in '+file)
  }
  new Function('require','module','exports',output)(substitute,module,module.exports)
  return module.exports
}
const selected = {id:'A',sdkSessionId:'sdk-1',cwd:'/fiction/a',title:'same title',unassigned:true,createdAt:101,
  providerId:'mock',model:'demo',businessLineId:'studio',permissionMode:'default',routingScope:'provider',
  driveMode:'core',taskStrategy:'execute',archived:false}
const twin = {...selected,id:'B',createdAt:102}
const other = {...twin,sdkSessionId:'sdk-2',cwd:'/fiction/b'}
const sourceOf = (item,checkpointId) => ({
  id:item.id,sdkSessionId:item.sdkSessionId,createdAt:item.createdAt,cwd:item.cwd,projectId:item.projectId,
  workspaceId:item.workspaceId,personalWorkspaceId:item.personalWorkspaceId,goalId:item.goalId,workItemId:item.workItemId,
  businessLineId:item.businessLineId,unassigned:!!item.unassigned,archived:!!item.archived,checkpointId
})
const fork = (item,checkpointId) => ({cwd:item.cwd,forkFromSdkSessionId:item.sdkSessionId,forkCheckpointId:checkpointId,
  conversationSource:sourceOf(item,checkpointId)})
const resume = item => ({cwd:item.cwd,resumeSdkSessionId:item.sdkSessionId,conversationSource:sourceOf(item)})
const goals=unit('src/main/project-workspace/goal-task-service.ts',{
  '../business-line-ownership':{},'../business-line-registry-reader':{},'./canonical-read-service':{},
  './command-service':{},'./store':{},'../../shared/goal-request-requirements':{}
})
const legacyRequest='unassigned:'+require('node:crypto').createHash('sha256').update('fork:sdk-1:root').digest('hex')
const legacyIds=goals.goalTaskIds('personal',legacyRequest)
function mainFixture(history = [selected], controls = {}) {
  const counts = {workspace:0,task:0,plan:0,managed:0}
  const app = {getPath:()=>'/fiction'}
  const listHistory = () => history
  const selector = unit('src/main/session-conversation-source.ts')
  const {SessionResumeCreationGuard:Guard} = unit('src/main/session-resume-guard.ts',{'./session-conversation-source':selector})
  const {sessionConversationHistory:resolve} = unit('src/main/session-create-lifecycle.ts',{
    electron:{app},'./history':{listHistory},'./session-conversation-source':selector,
    './permission/task-execution-authority-marker':{reconcileTaskExecutionAuthorityMarker:item=>item}
  },'\nexport {sessionConversationHistory}')
  const {createUnassignedSession:personal} = unit('src/main/ipc/unassigned-session.ts',{
    electron:{app},'../session-conversation-source':selector,'../history':{listHistory},
    '../task/conversation-ledger-archive':{restoreConversationLedgerJsonlFromArchive:async()=>{controls.afterPersonalArchive?.()}},
    '../task/task-snapshot':{getTaskSnapshot:async()=>undefined,listTaskRuns:async()=>[
      {updatedAt:1,effects:[]},{updatedAt:2,effects:controls.blocked?[{id:'pending',status:'prepared'}]:[]}
    ]},
    '../checkpoint-effect-boundary':unit('src/main/checkpoint-effect-boundary.ts'),
    '../transcript':{transcriptForkSeedEntries:(sdk,id)=>{
      if (controls.emptyLedger) throw Error('empty ledger')
      if (id && id!=='turn-1') throw Error('checkpoint unavailable')
      return [{sdk,id}]
    }},
    '../project-workspace/managed-personal-workspace':{ensureManagedPersonalWorkspace:async()=>{
      counts.workspace++;controls.afterWorkspace?.();return {workspace:{id:'personal'},cwd:selected.cwd}
    }},
    '../settings':{getSettings:()=>({})},'../../shared/business-line-types':{resolveSelectedBusinessLine:()=>({id:'studio'})},
    '../project-workspace/goal-task-service':goals,
    '../project-workspace/store':{openProjectWorkspaceStore:async()=>({
      getGoal:async id=>controls.legacyGoal && id===legacyIds.goalId?{id}:undefined,
      getWorkItem:async id=>id==='t1'||(controls.legacyItem && id===legacyIds.workItemId)
        ? {projectId:'personal',businessLineId:'studio'}:undefined
    })},
    '../task/task-kernel':{TaskKernel:class {
      async create(input) { counts.task++; controls.onTask?.(input); return {} }
      async plan() { counts.plan++;return {goalId:'G',workItemId:'W',businessLineId:'studio'} }
    }},
    '../sessionManager':{sessionManager:{createManaged:async options=>{
      counts.managed++
      if (controls.manager) return controls.manager.run(options)
      return resolve(options)
    }}}
  })
  return {counts,resolve,personal,Guard,selector,listHistory}
}

function managerFixture(history,controls={}) {
  // Compile precisely the two production methods. Stub task storage, ledger
  // contents and engine creation instead of constructing the singleton.
  const manager=source('src/main/sessionManager.ts')
  const block=(from,to)=>{
    const start=manager.indexOf(from),end=manager.indexOf(to,start)
    if (start<0 || end<=start) throw Error('Missing SessionManager method '+from)
    return manager.slice(start,end)
  }
  const methods=['class SessionBoundary { sessions=new Map()',
    block('private async validatedSessionCreationDraft(', 'private activateSessionCreation('),
    block('private prepareSessionEngine(', 'private acknowledgeSessionCreation('),'}'].join('\n')
  const {selector,listHistory,resolve}=mainFixture(history)
  const counts={archive:0,placement:0,checkpoint:0,engine:0}
  const values={
    ...selector,listHistory,app:{getPath:()=>'/fiction'},
    restoreConversationLedgerJsonlFromArchive:async sdk=>{
      if(sdk) counts.archive++
      controls.afterArchive?.()
    },
    prepareIdentifiedSessionDraft:({options:opts})=>{
      const source=resolve(opts)
      counts.placement++
      const baseMeta={id:'new',conversationForkSourceSessionId:source?.mode==='fork'?source.history.id:undefined,
        conversationForkSourceSdkSessionId:source?.history.sdkSessionId,conversationForkCheckpointId:opts.forkCheckpointId}
      return {opts,baseMeta}
    },
    prepareSessionIdentityForActivation:async meta=>meta,
    getTaskSnapshot:async()=>({run:{id:'latest-run'}}),
    transcriptForkSeedEntries:(sdk,checkpoint)=>{
      counts.checkpoint++
      if(sdk!==selected.sdkSessionId || checkpoint!=='turn-1') throw Error('checkpoint unavailable')
    },
    checkpointRestoreEffectBoundary:()=>({allowed:!controls.blocked,reason:'effects unresolved'}),
    preparePlacedSessionEngine:draft=>{counts.engine++;return {meta:draft.baseMeta,session:{}}}
  }
  const js=transformSync(methods,{format:'cjs',target:'node22',loader:'ts'}).code
  const managerBoundary=new Function(...Object.keys(values),js+'\nreturn new SessionBoundary()')(...Object.values(values))
  return {counts,run:async opts=>{
    const draft=await managerBoundary.validatedSessionCreationDraft(opts)
    controls.beforeEngine?.()
    return managerBoundary.prepareSessionEngine(draft,{})
  }}
}

const navigationCode=transformSync(source('src/renderer/src/components/useHistoryNavigation.tsx'),
  {format:'cjs',loader:'tsx',target:'node22'}).code
async function navigate(entry,live,controls={}) {
  const called={synced:0,selected:[],resumed:0,offline:0,messages:[]}
  const state={history:controls.history??[entry],sessions:{},
    syncSession:async id=>{
      called.synced++
      controls.beforeSync?.(state)
      state.sessions[id]={meta:controls.synced??live.find(item=>item.id===id)}
      return true
    },
    selectSession:id=>called.selected.push(id),
    resumeFromHistory:async()=>{
      called.resumed++
      if (controls.error) throw Error(controls.error)
    }}
  const win={agentDesk:{listSessions:async()=>live,readOfflineHistory:async()=>{called.offline++;return null}}}
  const mock={
    react:{useState:value=>[value,next=>{if(typeof next==='string'&&next) called.messages.push(next)}],
      useRef:current=>({current}),useCallback:fn=>fn,useLayoutEffect:()=>{}},
    '../i18n':{useT:()=>key=>key},'../store':{useStore:Object.assign(fn=>fn(state),{getState:()=>state})},
    '../store/activity-store':{useActivityStore:{getState:()=>({setVisible:()=>{}})}},'./OfflineHistoryDialog':{}
  }
  if(!baseline) mock['../../../shared/session-conversation-source']=unit('src/shared/session-conversation-source.ts')
  const mod={exports:{}}
  new Function('require','module','exports','window',navigationCode)(name=>mock[name],mod,mod.exports,win)
  const hook=mod.exports.useHistoryNavigation(controls.language??'zh',()=>{})
  await hook.openHistoryEntry(entry)
  return called
}
async function attempt(action) {
  try { return {result:await action()} } catch (err) { return {error:String(err?.message)} }
}
const storageKey = 'caogen.welcome-draft.v1'
const legacy = {text:'unsent v5 text',draftVersion:7,projectChoice:'__unassigned__',cwd:selected.cwd,driveMode:'core',
  providerId:'mock',model:'demo',permissionMode:null,routingMode:'provider',computeSelectionSource:'user',
  forkFromSdkSessionId:selected.sdkSessionId,forkSourceTitle:selected.title}
let load
async function compileRenderer() {
  const bundled = await build({entryPoints:[path.join(root,'src/renderer/src/store.ts')],bundle:true,platform:'node',
    target:'node22',format:'cjs',write:false,packages:'external',loader:{'.png':'empty'},
    plugins:baseline?[{name:'source-reference',setup(builder) {
      builder.onLoad({filter:/[\\/]src[\\/]renderer[\\/]src[\\/]store(\.ts|[\\/](welcome-draft(-persistence)?|session-experience)\.ts)$/},
        args=>({loader:'ts',contents:source(path.relative(root,args.path).split(path.sep).join('/'))}))
    }}]:[]})
  load = new Function('require','module','exports','window',bundled.outputFiles[0].text)
}
function windowFixture(data = new Map(), initial) {
  if (initial) data.set(storageKey,JSON.stringify({schemaVersion:5,draft:initial}))
  const storage = {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key),
    get length(){return data.size},key:index=>[...data.keys()][index]}
  const win = Object.assign(new EventTarget(),{localStorage:storage,agentDesk:{},setTimeout,clearTimeout})
  const mod={exports:{}}
  load(require,mod,mod.exports,win)
  const store=mod.exports.useStore
  return {history:history=>store.setState({history}),get:store.getState,hasText:text=>[...data.values()].some(s=>s.includes(text)),
    win,store,data}
}
async function verify() {
  await compileRenderer()
  const owned={...selected,projectId:'project-1',workspaceId:'space-1',goalId:'goal-1',workItemId:'item-1',unassigned:false}
  const personal={...selected,workspaceId:'personal',personalWorkspaceId:'personal',goalId:'g1',workItemId:'t1'}
  const unbound={...selected,unassigned:undefined}
  for(const [name,item] of [['project',owned],['personal',personal],['legacy',unbound]]) {
    const h=mainFixture([item])
    for (const [mode,opts] of [['fork',fork(item)],['checkpoint',fork(item,'turn-1')],['resume',resume(item)],
        ['legacy SDK only',{cwd:item.cwd,forkFromSdkSessionId:item.sdkSessionId}]]) {
      const resolved=await attempt(()=>h.resolve(opts))
      check(name+' exact '+mode,resolved.result?.history.id===item.id)
    }
    const result=await attempt(()=>h.personal({...fork(item),cwd:''}))
    check(name+' through personal entry',name==='project'
      ? result.error && !h.counts.managed && !h.counts.task
      : result.result?.history.id===item.id && h.counts.managed===1 && h.counts.task===(name==='legacy'?1:0),h.counts)
  }
  for(const [name,replacement] of Object.entries({id:'other',sdkSessionId:'other',cwd:'/fiction/next',
      workspaceId:'other',goalId:'other',workItemId:'other',personalWorkspaceId:'other',projectId:'other',
      businessLineId:'assistant',unassigned:true,archived:true,createdAt:103})) {
    const target={...owned,[name]:replacement}
    for(const prefix of ['fork','resume']) {
      const cmd=prefix==='fork'?fork(owned):resume(owned)
      const result=await attempt(()=>mainFixture([target]).resolve(cmd))
      check(prefix+' rejects stale '+name,result.error && /历史|会话|来源/.test(result.error))
    }
  }
  for(const [label,opts] of Object.entries({
    'missing SDK':{cwd:selected.cwd,conversationSource:sourceOf(selected)},
    'empty source':{...fork(selected),conversationSource:null},
    'missing id':{...fork(selected),conversationSource:{...sourceOf(selected),id:undefined}},
    'checkpoint changed':{...fork(selected,'turn-1'),forkCheckpointId:'turn-2'},
    'checkpoint removed':{...fork(selected,'turn-1'),forkCheckpointId:undefined},
    'checkpoint added':{...fork(selected),forkCheckpointId:'turn-1'},
    'resume and fork':{...fork(selected),resumeSdkSessionId:selected.sdkSessionId}
  })) {
    const h=mainFixture()
    const result=await attempt(()=>h.personal(opts))
    check('reject malformed input '+label, result.error && !h.counts.workspace && !h.counts.task,h.counts)
  }
  for (const explicit of [true,false]) {
    const history=[selected]
    const h=mainFixture(history,{afterWorkspace:()=>history[0]=twin})
    const opts=explicit?fork(selected):{forkFromSdkSessionId:selected.sdkSessionId}
    const result=await attempt(()=>h.personal({...opts,cwd:''}))
    check('personal replacement during workspace await, explicit='+explicit,result.error && !h.counts.task && !h.counts.managed,h.counts)
  }
  for(const [stage,checkpointId,blocked] of [['missing checkpoint','missing',false],['pending effect','turn-1',true],
      ['empty ledger',undefined,false],['replaced while restoring',undefined,false],['valid checkpoint','turn-1',false]]) {
    const history=[selected]
    const manager=managerFixture(history,{blocked})
    const h=mainFixture(history,{manager,blocked,emptyLedger:stage==='empty ledger',
      afterPersonalArchive:()=>{if(stage==='replaced while restoring')history[0]=twin}})
    const result=await attempt(()=>h.personal({...fork(selected,checkpointId),cwd:''}))
    check('personal preflight '+stage,stage==='valid checkpoint'
      ? result.result?.meta.conversationForkSourceSessionId===selected.id && h.counts.task===1 && manager.counts.engine===1
      : result.error && !h.counts.task && !h.counts.plan && !manager.counts.engine, {...h.counts,...manager.counts})
  }
  for (const stage of ['before archive','during archive','during legacy archive','before engine','checkpoint missing','effects blocked','match']) {
    const history=[stage==='before archive'?twin:selected]
    const opts=stage==='during legacy archive'?{cwd:selected.cwd,forkFromSdkSessionId:selected.sdkSessionId}
      :fork(selected,stage==='checkpoint missing'?'missing':'turn-1')
    const m=managerFixture(history,{
      afterArchive:()=>{if(stage.startsWith('during')) history[0]=twin},
      beforeEngine:()=>{if(stage==='before engine') history[0]={...selected,workspaceId:'moved'}},
      blocked:stage==='effects blocked'
    })
    const result=await attempt(()=>m.run(opts))
    const ok=stage==='match'
      ? result.result?.meta.conversationForkSourceSessionId===selected.id && m.counts.checkpoint===1 && m.counts.engine===1
      : result.error && /历史|来源|会话|checkpoint unavailable|effects unresolved/.test(result.error) && !m.counts.engine &&
        (stage!=='before archive' || !m.counts.archive) && (!stage.startsWith('during') || !m.counts.placement)
    check('manager '+stage,ok,m.counts)
  }
  const personalKey=async (entry,checkpoint)=>{
    let key
    const h=mainFixture([entry],{onTask:input=>key=input.requestId})
    await h.personal({...fork(entry,checkpoint),cwd:'',initialPrompt:'same objective'})
    return key
  }
  const oldKey=await personalKey(selected)
  check('retries for the same personal fork keep their task key',oldKey && oldKey===await personalKey(selected))
  check('one SDK reused by a new local owner gets a new personal key',oldKey!==await personalKey(twin))
  check('recycled local id with new creation gets a new personal key',oldKey!==await personalKey({...selected,createdAt:666}))
  check('checkpoint fork keeps separate personal key',oldKey!==await personalKey(selected,'turn-1'))
  check('renames, model/provider changes, and archiving do not fork another goal',
    oldKey===await personalKey({...selected,title:'renamed',providerId:'new',model:'new',archived:true}))
  for (const [label,settings] of [['v1 goal',{legacyGoal:true}],['v1 work item',{legacyItem:true}],
      ['both v1 records',{legacyGoal:true,legacyItem:true}]]) {
    const h=mainFixture([selected],settings)
    const result=await attempt(()=>h.personal({...fork(selected),cwd:''}))
    check('preserve and block on '+label,result.error?.includes('[EG_LEGACY_FORK_EXISTS]') &&
      !h.counts.managed && !h.counts.task && !h.counts.plan,h.counts)
  }
  for (const [name,history] of [['duplicate SDK',[selected,twin]],['duplicate local id',[selected,{...other,id:selected.id}]],
    ['replaced record',[twin]],['reused id',[{...selected,createdAt:102}]],['moved workspace',[{...selected,workspaceId:'other'}]]]) {
    const m=mainFixture(history)
    const project=await attempt(()=>m.resolve(fork(selected)))
    check('lifecycle rejects '+name, project.error && /历史|来源|会话/.test(project.error))
    const personal=await attempt(()=>m.personal({...fork(selected),cwd:''}))
    check('personal rejects before creating a task: '+name,personal.error && !m.counts.task && !m.counts.managed,m.counts)
  }
  const {Guard}=mainFixture()
  const guard=new Guard(()=>[{...twin,status:'idle'}])
  const mismatch=await attempt(()=>guard.run(resume(selected),async()=>{throw Error('unexpected create')}))
  check('live resume cannot select another local task',mismatch.error && /历史|来源|会话/.test(mismatch.error))
  for (const [name,history] of [['same',[selected]],['archived',[{...selected,archived:true}]],['replaced',[twin]],
      ['missing',[]],['duplicate',[selected,twin]]]) {
    const g=new Guard(()=>[{...selected,status:'idle'}],()=>history)
    const result=await attempt(()=>g.run(resume(selected),async()=>{throw Error('unexpected create')}))
    check('live reuse checks history '+name,name==='same'?result.result?.id===selected.id:result.error && /历史|来源|会话/.test(result.error))
  }
  for(const language of ['zh','en']) {
    const alias={...unbound,id:'alias'}
    const active=item=>({...item,status:'idle'})
    for(const [name,entry,list,controls,expected] of [
      ['exact first',unbound,[alias,unbound],{},selected.id],
      ['legacy SDK navigation',unbound,[{...unbound,status:'closed'},alias],{},'alias'],
      ['explicit personal alias',personal,[{...personal,id:'alias'}],{}],
      ['explicit project alias',owned,[{...owned,id:'alias'}],{}],
      ['legacy moved cwd',unbound,[{...alias,cwd:'/fiction/different'}],{}],
      ['legacy new creation',unbound,[{...alias,createdAt:999}],{}],
      ['legacy two SDK rows',unbound,[alias],{history:[unbound,twin]}],
      ['different SDK same id',selected,[{...selected,sdkSessionId:'other'}],{}],
      ['same id moved space',owned,[{...owned,workspaceId:'other'}],{}],
      ['changed live after sync',owned,[owned],{synced:active({...owned,createdAt:999})}],
      ['history archived while syncing',selected,[selected],{beforeSync:state=>state.history=[{...selected,archived:true}]}],
      ['restored archive after click',{...selected,archived:true},[selected],{history:[selected]}],
      ['duplicated active alias',unbound,[alias,{...alias,id:'second'}],{}]
    ]) {
      const c=await navigate(entry,list.map(item=>item.status?item:active(item)),{...controls,language})
      check(language+' navigation '+name,!c.resumed && !c.offline && (expected
        ? c.selected.length===1 && c.selected[0]===expected
        : !c.selected.length && c.messages.length>0))
    }
    const mismatch=await navigate(selected,[],{error:'[EG_SESSION_SOURCE_CHANGED] private details',language})
    check(language+' refuses offline fallback to replacement',!mismatch.offline && !mismatch.selected.length &&
      mismatch.messages.length>0 && !mismatch.messages.some(msg=>msg.includes('private')))
  }
  for (const [name,history] of [['first empty history',[]],['ambiguous history',[selected,twin]]]) {
    const w=windowFixture(new Map(),legacy)
    check('hide unverified '+name+' on initial paint', !w.get().welcomeDraft.text)
    w.history(history)
    check('quarantine '+name+' without destroying text', !w.get().welcomeDraft.text && w.hasText(legacy.text))
    w.history([selected])
    if(!history.length) check('late unique source after empty history', w.get().welcomeDraft.text===legacy.text)
    else {
      check('survivor is not proof of ownership',!w.get().welcomeDraft.text && w.hasText(legacy.text))
      const restarted=windowFixture(w.data)
      restarted.history([twin])
      check('other survivor after restart is not proof either',!restarted.get().welcomeDraft.text && restarted.hasText(legacy.text))
    }
  }
  for (const mode of ['fork','checkpoint','resume']) {
    const w=windowFixture()
    w.history([selected])
    let opts
    w.store.setState({createSession:async options=>{opts=options;return selected.id},sendMessage:async()=>{}})
    if(mode==='resume') await attempt(()=>w.get().resumeFromHistory(selected))
    else {
      if(mode==='checkpoint') {
        w.store.setState({activeId:selected.id,sessions:{[selected.id]:{meta:selected}}})
        w.get().forkFromCheckpoint('turn-1','input')
      } else {
        w.get().forkFromHistory(selected)
        w.get().updateWelcomeDraft({text:'input'})
      }
      await w.get().startSessionWithPrompt({cwd:selected.cwd,forkFromSdkSessionId:selected.sdkSessionId,
        forkCheckpointId:mode==='checkpoint'?'turn-1':undefined},'input')
    }
    check('renderer sends selected local identity for '+mode,opts?.conversationSource?.id===selected.id &&
      opts?.conversationSource?.createdAt===selected.createdAt && opts?.conversationSource?.checkpointId===opts?.forkCheckpointId)
  }
  for (const [name,initial] of [['empty',[]],['ambiguous',[selected,twin]]]) {
    const w=windowFixture(new Map(),legacy)
    w.history(initial)
    const fresh='separate home text'
    w.get().updateWelcomeDraft({text:fresh})
    check(name+' new home and old text survive cohabitation',w.hasText(fresh) && w.hasText(legacy.text))
    const next=windowFixture(w.data)
    next.history([selected])
    check(name+' late match cannot overwrite newer home',next.get().welcomeDraft.text===fresh && !next.get().welcomeDraft.forkFromSdkSessionId)
    next.get().forkFromHistory(selected)
    check(name+' explicit selection uses only provable text',next.get().welcomeDraft.text===(initial.length?'':legacy.text))
    next.get().setShowNewSession(true)
    check(name+' branch exit preserves ordinary home',next.get().welcomeDraft.text===fresh && next.hasText(fresh))
    check(name+' only confirmed old record may be retired',next.hasText(legacy.text)===Boolean(initial.length))
  }
  for(const [kind,records] of [['cwd mismatch',[{...selected,cwd:'/different'}]],
      ['project mismatch',[{...selected,unassigned:false,projectId:'p'}]],['archived',[{...selected,archived:true}]],
      ['unrelated first page',[other]],['duplicate local identity',[selected,{...other,id:selected.id}]]]) {
    const first=windowFixture(new Map(),legacy)
    first.history(records)
    check(kind+' cannot show or silently erase old content',first.hasText(legacy.text)&&!first.get().welcomeDraft.text)
    first.get().clearWelcomeDraft()
    check(kind+' clearing ordinary home does not delete unselected older text',first.hasText(legacy.text))
  }
  {
    const first=windowFixture(new Map(),legacy)
    first.history([selected])
    const later=windowFixture(first.data)
    later.history([twin])
    check('once resolved, changing only owner between windows cannot reassign stored text',
      !later.get().welcomeDraft.text && later.hasText(legacy.text))
  }
  for (const source of ['A','B','unrelated']) {
    const w=windowFixture(new Map(),legacy)
    w.history([selected,twin])
    const hadProof=!!JSON.parse(w.data.get(storageKey)||'{}').forkOwners
    w.win.dispatchEvent(Object.assign(new Event('storage'),{
      key:'caogen.composer-drafts-deleted.v1',newValue:JSON.stringify({keys:[source]})}))
    const persisted=JSON.parse(w.data.get(storageKey)||'{}')
    check('deletion notice precedes history refresh for '+source,
      hadProof && !!persisted.forkOwners===(source==='unrelated') && w.hasText(legacy.text))
    const restarted=windowFixture(w.data)
    restarted.history([selected,twin])
    check('confirmed deletion disallows a later same-id preview for '+source,!restarted.get().welcomeDraft.text &&
      !!JSON.parse(restarted.data.get(storageKey)||'{}').forkOwners===(source==='unrelated') && restarted.hasText(legacy.text))
  }
  for(const [caseName,entry] of [['personal',personal],['project',owned]]) {
    for(const mode of ['match','renamed','replacement','wrong SDK','wrong checkpoint','changed directory','changed draft','restore race']) {
      const w=windowFixture()
      const history=[mode==='replacement'?{...entry,id:'other'}:mode==='renamed'?{...entry,title:'new title'}:entry]
      const m=managerFixture(history,{afterArchive:()=>{if(mode==='restore race')history[0]={...entry,createdAt:999}}})
      w.history([entry])
      const transport={creates:0,sends:0}
      w.store.setState({activeId:entry.id,sessions:{[entry.id]:{meta:entry}},
        createSession:async opts=>{transport.creates++;return (await m.run(opts)).meta.id},
        sendMessage:async()=>{transport.sends++}})
      w.get().forkFromCheckpoint('turn-1','retain this')
      const opts={cwd:entry.cwd,forkFromSdkSessionId:entry.sdkSessionId,forkCheckpointId:'turn-1'}
      if(mode==='wrong SDK')opts.forkFromSdkSessionId='other'
      if(mode==='wrong checkpoint')opts.forkCheckpointId='turn-2'
      if(mode==='changed directory')opts.cwd='/fiction/wrong'
      const result=await attempt(()=>w.get().startSessionWithPrompt(opts,mode==='changed draft'?'wrong':'retain this'))
      const positive=['match','renamed'].includes(mode)
      check(caseName+' store → manager '+mode,positive
        ? result.result==='new' && transport.sends===1 && m.counts.engine===1
        : result.error?.includes('[EG_SESSION_SOURCE_CHANGED]') && !transport.sends && !m.counts.engine &&
          w.get().welcomeDraft.text==='retain this' && (['replacement','restore race'].includes(mode)||!transport.creates),
      {...transport,...m.counts})
    }
  }
  for (const [name,replacement] of [['duplicate click',selected],['new creation',{...selected,createdAt:302}],
      ['other workspace',{...selected,workspaceId:'different'}]]) {
    const w=windowFixture()
    let created=0,release,current=true
    const gate=new Promise(done=>release=done)
    w.store.setState({createSession:async()=>{created++;await gate;return selected.id}})
    const calls=[selected,replacement].map(item=>w.get().resumeFromHistory(item,()=>current))
    current=false
    release()
    await Promise.all(calls)
    check('resume pending key '+name,created===(name==='duplicate click'?1:2) && !w.get().activeId)
  }
}
verify().then(()=>{
  const base=path.join(root,'tmp/r404')
  fs.mkdirSync(base,{recursive:true})
  const out=fs.mkdtempSync(path.join(base,'session-source-'))
  const failed=rows.filter(r=>!r.ok)
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({source:baseline?ref:'workspace',rows},null,2))
  console.log(JSON.stringify({out:path.relative(root,out),passed:rows.length-failed.length,total:rows.length,failed}))
  if (failed.length) process.exitCode=1
}).catch(error=>{console.error(error);process.exitCode=1})
