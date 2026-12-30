'use strict'
// Run from a repository root with its local dependencies installed.
// node /absolute/path/store-stream.cjs [new-result.json]
// All output goes beside this script. The renderer store is bundled in memory without altering it.
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const basename = process.argv[2] ?? 'run-' + Date.now() + '-' + process.pid + '.json'
if (!/^[a-z0-9_-]+\.json$/i.test(basename)) throw Error('Choose an unused JSON filename without directories')
const destination = path.join(__dirname, basename)
if (fs.existsSync(destination)) throw Error('Evidence already exists: ' + basename)
const hash = value => createHash('sha256').update(value).digest('hex')
const storePath = 'src/renderer/src/store.ts'
const eventKey = (id, seq) => id + '/entry/' + seq
const meta = id => ({ id, sdkSessionId: 'sdk-' + id, status: 'idle', businessLineId: 'assistant', taskStrategy: 'execute' })
const row = (id, seq, event) => ({seq, eventId:eventKey(id,seq), event})
const question = (id, seq=1, text=id+'-q') => row(id,seq,{kind:'user-message',messageId:id+'-msg-'+seq,text})
const answer = (id, seq=2, text=id+'-a') => row(id,seq,{kind:'assistant-message',blocks:[{type:'text',text}]})
const pair = id => [question(id),answer(id)]
const texts = id => [id+'-q',id+'-a']
const delta = (id,seq,text,kind='text-delta') => row(id,seq,{kind,text})
const init = (id,seq=3) => row(id,seq,{kind:'init',sdkSessionId:'sdk-'+id,model:'live-model',tools:['inspect']})
const result = {
 scope:'Complete bundled renderer store, real session event handlers, hydration and state subscriptions. In-memory synthetic IPC, controlled frame callbacks, no Electron or application window.',
 limits:'No provider, real approval, tool execution, filesystem transcript, product bridge, main process, restart, UI rendering or real frame timing. Checkpoint tests cover chat mode. Counts concern only this suite.',
 node:process.version, sha256:{[path.basename(__filename)]:hash(fs.readFileSync(__filename))},
 checks:[], observations:[], checkpointCalls:[], transcriptReads:{}, pendingReads:{}, attempts:[], errors:[], result:'incomplete'
}
const check = (id, actual, expected) => result.checks.push({id, pass:isDeepStrictEqual(actual,expected), actual, expected})
const yieldIPC = () => new Promise(done=>setImmediate(done))
function readStore() {
 const esbuild=local('esbuild')
 result.esbuild=esbuild.version
 const filename=path.resolve(root,'store-stream-in-memory.cjs')
 const bundle=esbuild.buildSync({
   entryPoints:[storePath],absWorkingDir:root,platform:'node',target:'node24',format:'cjs',bundle:true,packages:'external',
   outfile:filename,write:false,metafile:true,loader:{'.png':'empty','.svg':'empty'}
 })
 const inputs=[...new Set(Object.keys(bundle.metafile.inputs).map(p=>p.split('?')[0]))].sort()
 if(!inputs.includes(storePath)||inputs.some(p=>p.startsWith('src/main/')))throw Error('Unexpected store graph')
 const fingerprint=()=>hash(inputs.map(p=>p+'\t'+hash(fs.readFileSync(path.join(root,p)))+'\n').join(''))
 const original=fingerprint()
 result.graph={modules:inputs.length,sourceDigest:original}
 for(const p of [storePath,'src/renderer/src/store/session-transcript-hydrator.ts','package-lock.json']){
  result.sha256[p]=hash(fs.readFileSync(path.join(root,p)))
 }
 const mod={exports:{}}
 const output=bundle.outputFiles.find(file=>file.path.endsWith('.cjs'))
 new Function('require','module','exports','__filename','__dirname',output.text)(local,mod,mod.exports,filename,root)
 return {store:mod.exports.useStore,stable:()=>fingerprint()===original}
}
async function run() {
 delete globalThis.window
 globalThis.fetch=async()=>{result.attempts.push('fetch');throw Error('No network in this probe')}
 const {store, stable}=readStore()
 const app=()=>store.getState()
 result.storeNotifications=0
 const unsubscribe=store.subscribe(()=>{result.storeNotifications++})
 const current=id=>app().sessions[id]
 const state=id=>{
   const s=current(id)
   return {messages:s.items.filter(x=>x.kind==='user'||x.kind==='assistant').map(x=>x.kind==='user'?x.text:x.blocks.map(b=>b.text).join('')),
     stream:s.streamText,thinking:s.streamThinking,first:s.firstSeq,last:s.lastSeq,status:s.meta.status,model:s.effectiveModel,tools:s.tools,
     pending:s.pendingPermissions.map(p=>p.requestId),results:Object.keys(s.toolResults).sort(),running:Object.keys(s.runningTools).sort()}
 }
 const observe=(id,label)=>{const view=state(id);result.observations.push({id,label,...view});return view}
 const deltaState=id=>[state(id).stream,state(id).thinking,state(id).last]
 const messages=id=>state(id).messages
 const frames=new Map()
 let frameId=0
 globalThis.requestAnimationFrame=cb=>{frames.set(++frameId,cb);return frameId}
 globalThis.cancelAnimationFrame=id=>frames.delete(id)
 const flush=()=>{for(const [id,cb] of [...frames])if(frames.delete(id))cb(id*16)}
 const noop=()=>{},empty=async()=>[]
 const ids=['boot','init','stream','unflushed','live','replace','async-buffer','async-complete','late-prefix','other','after-checkpoint']
 const sessions=ids.map(meta)
 const transcripts=new Map(ids.map(id=>[id,pair(id)]))
 const holds=new Map(),pendingHolds=new Map(),checkpoints=new Map()
 const hold=(map,id)=>{if(map.has(id))throw Error('Duplicate IPC gate '+id);const g=Promise.withResolvers();map.set(id,g);return g}
 const take=(map,id)=>{const gate=map.get(id);map.delete(id);return gate}
 const count=(map,id)=>{map[id]=(map[id]??0)+1}
 let receive
 globalThis.window={setTimeout,clearTimeout,requestAnimationFrame,cancelAnimationFrame,agentDesk:{
  onSessionEvent(fn){receive=fn},onTerminalEvent:noop,onBrowserEvent:noop,onMemorySuggestion:noop,onSettingsChanged:noop,onDesktopNotification:noop,
  listSessions:async()=>structuredClone(sessions),getSettings:async()=>({experienceMode:'assistant',language:'zh'}),
  getTranscript:async id=>{count(result.transcriptReads,id);const gate=take(holds,id);return structuredClone(gate?await gate.promise:transcripts.get(id)??[])},
  listPendingPermissions:async id=>{count(result.pendingReads,id);const gate=take(pendingHolds,id);return gate?await gate.promise:[]},
  restoreCheckpoint:async(id,checkpointId,mode,dryRun)=>{
   result.checkpointCalls.push({id,checkpointId,mode,dryRun})
   const gate=take(checkpoints,id)
   if(!gate)throw Error('Missing checkpoint fixture')
   return {checkpointId,mode,canRewind:true,applied:!dryRun,transcript:structuredClone(await gate.promise)}
  },
  respondPermission:async()=>{result.attempts.push('permission');throw Error('No approvals in this probe')},
  setBrowserContextVisible:empty,listHistory:empty,listProviders:empty,listProjects:empty,listProjectWorkspaces:empty,
  listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty
 }}
 const send=(id,item)=>receive(id,structuredClone(item.event),item.seq,item.eventId)
 const select=async id=>{app().selectSession(id);await yieldIPC()}
 const checkpoint=(id,tag,dryRun=false)=>{
   if(app().activeId!==id)throw Error('Checkpoint was not sent to active session')
   const gate=hold(checkpoints,id)
   const promise=app().restoreCheckpoint(tag,'chat',dryRun)
   return {finish:async transcript=>{gate.resolve(transcript);await promise;await yieldIPC()}}
 }
 const begin=hold(holds,'boot')
 const starting=app().init()
 await yieldIPC()
 send('boot',row('boot',3,{kind:'status',status:'running'}))
 send('boot',delta('boot',4,'starting'))
 flush()
 begin.resolve(pair('boot'))
 await starting
 check('initial-hydrate-prefix',observe('boot','initial history arrived after live output').messages,texts('boot'))
 check('initial-hydrate-keeps-stream',[...deltaState('boot'),state('boot').status],['starting','',4,'running'])

 // init arrives before a slower transcript. Preserve a newer user row and both live text buffers.
 {
  const id='init',load=hold(holds,id)
  send(id,init(id))
  send(id,question(id,4,'follow-up'))
  send(id,delta(id,5,'分析','thinking-delta'));send(id,delta(id,6,'答'));send(id,delta(id,7,'复'))
  send(id,delta(id,7,'duplicate'))
  flush()
  check('init-live-before-history',deltaState(id),['答复','分析',7])
  load.resolve([answer(id),question(id),answer(id)])
  await yieldIPC()
  const v=observe(id,'init before historical pair, followed by live user and chunks')
  check('history-init-first',v.messages,[...texts(id),'follow-up'])
  check('prefix-preserves-live-state',[v.first,v.last,v.model,v.tools,v.stream,v.thinking],[1,7,'live-model',['inspect'],'答复','分析'])
  for(let i=0;i<3;i++)await select(id)
  check('repeat-select-active-stream',[messages(id),...deltaState(id)],[[...texts(id),'follow-up'],'答复','分析',7])
  send(id,answer(id,8,'答复'));send(id,answer(id,8,'答复'))
  check('final-answer-replaces-stream-once',[messages(id),...deltaState(id)],[[...texts(id),'follow-up','答复'],'','',8])
 }
 {
  const id='stashed'
  send(id,row(id,3,{kind:'status',status:'idle'}))
  send(id,delta(id,4,'early'))
  sessions.push(meta(id));transcripts.set(id,pair(id))
  await app().syncSession(id);await select(id)
  check('history-stashed',observe(id,'live event before session registration').messages,texts(id))
  check('history-stashed-preserves-stream',deltaState(id),['early','',4])
  await select(id);check('stashed-repeat-select',messages(id),texts(id))
 }
 // First frame is made entirely of live deltas. The held history can arrive either side of it.
 for(const [id,before] of [['stream',true],['unflushed',false]]) {
  const load=hold(holds,id)
  await select(id)
  send(id,delta(id,3,'a'));send(id,delta(id,4,'b'));send(id,delta(id,5,'x','thinking-delta'))
  check(id+'-coalesced-frame',frames.size,1)
  if(before)flush()
  if(before)check('first-delta-sequence',state(id).first,3)
  await select('other')
  app().selectSession(id);app().selectSession(id)
  await yieldIPC()
  check(id+'-single-read-during-reselection',result.transcriptReads[id],1)
  load.resolve(pair(id));await yieldIPC()
  flush()
  const v=observe(id,before?'frame before history':'history before frame')
  check(id+'-messages',v.messages,texts(id))
  check(id+'-text-thinking-and-sequence',[v.first,...deltaState(id)],[1,'ab','x',5])
  await select(id)
  check(id+'-second-read-does-not-duplicate',[messages(id),...deltaState(id)],[texts(id),'ab','x',5])
 }
 {
  const id='live'
  const load=hold(holds,id)
  await select(id)
  send(id,question(id,6,'new turn'));send(id,delta(id,7,'partial'))
  send(id,answer(id,8,'live final'))
  send(id,row(id,9,{kind:'tool-result',toolUseId:'same',content:'new value',isError:false}))
  send(id,row(id,10,{kind:'tool-start',toolUseId:'active',name:'fixture'}))
  load.resolve([...pair(id),row(id,3,{kind:'tool-result',toolUseId:'old',content:'history',isError:false}),
    row(id,4,{kind:'tool-result',toolUseId:'same',content:'old value',isError:false}),
    row(id,5,{kind:'status',status:'error'}),question(id,6,'new turn'),answer(id,8,'live final')])
  await yieldIPC();flush()
  const v=observe(id,'history overlaps live final response and tool result metadata')
  check('overlap-does-not-duplicate-final',v.messages,[...texts(id),'new turn','live final'])
  check('historical-results-and-live-precedence',[v.results,current(id).toolResults.same.content,v.running,v.status,v.last],[['old','same'],'new value',['active'],'idle',10])
 }
 {
  const id='late-prefix'
  send(id,question(id,5,'third'))
  transcripts.set(id,[question(id,3,'second'),answer(id,4,'second reply')])
  await select(id)
  check('incremental-prefix-1',messages(id),['second','second reply','third'])
  transcripts.set(id,[...pair(id),...transcripts.get(id)])
  await select(id);await select(id)
  check('incremental-prefix-2',observe(id,'two consecutive prefix extensions').messages,[...texts(id),'second','second reply','third'])
 }
 {
  const id='replace'
  await select(id)
  send(id,question(id,3,'rewind me'));send(id,answer(id,4,'rewind reply'))
  const cp=checkpoint(id,'same-ids')
  await cp.finish([answer(id),question(id),answer(id)])
  check('checkpoint-retain-chat',observe(id,'replace with the same first two event IDs').messages,texts(id))
  check('checkpoint-authoritative-truncation',[state(id).first,state(id).last],[1,2])
  await checkpoint(id,'repeat').finish(pair(id))
  await select(id)
  check('checkpoint-repeat-replace-and-reselect',messages(id),texts(id))
  await checkpoint(id,'dry',true).finish([])
  check('checkpoint-dry-run-preserves-history',messages(id),texts(id))
  send(id,question(id,3,'new branch'));send(id,answer(id,4,'new answer'))
  check('checkpoint-reused-tail-ids-on-new-branch',messages(id),[...texts(id),'new branch','new answer'])
 }
 {
  const id='async-buffer'
  await select(id)
  const firstReads=result.transcriptReads[id]
  const cp=checkpoint(id,'during-buffer')
  send(id,delta(id,3,'正在'));send(id,delta(id,4,'输出'));send(id,delta(id,5,'想法','thinking-delta'))
  check('checkpoint-reply-before-paint',frames.size,1)
  await cp.finish([question(id)])
  const v=observe(id,'stale checkpoint response while a frame is queued')
  check('checkpoint-buffer-forces-resync',result.transcriptReads[id]-firstReads,1)
  check('checkpoint-flushes-unpainted-frames',[v.messages,...deltaState(id),frames.size],[texts(id),'正在输出','想法',5,0])
  flush();await select(id)
  check('checkpoint-buffer-no-second-flush',deltaState(id),['正在输出','想法',5])
 }
 {
  const id='async-complete'
  await select(id)
  const cp=checkpoint(id,'during-answer')
  send(id,question(id,3,'live question'))
  send(id,delta(id,4,'新','thinking-delta'));send(id,delta(id,5,'现场'))
  flush()
  check('checkpoint-visible-during-answer',deltaState(id),['现场','新',5])
  send(id,answer(id,6,'live reply'))
  await select('other')
  const other=state('other')
  await cp.finish([question(id)])
  const v=observe(id,'late checkpoint response after final answer and navigation')
  check('checkpoint-keeps-newer-final',[v.messages,...deltaState(id)],[[...texts(id),'live question','live reply'],'','',6])
  check('checkpoint-does-not-switch-view',[app().activeId,state('other')],['other',other])
  await select(id)
  check('checkpoint-repeat-start-session',messages(id),[...texts(id),'live question','live reply'])
 }
 {
  const id='after-checkpoint'
  await select(id)
  const pending=hold(pendingHolds,id)
  const completing=checkpoint(id,'pending-lookup').finish(pair(id))
  await yieldIPC()
  check('checkpoint-replaced-before-pending-read',[pendingHolds.size,messages(id)],[0,texts(id)])
  send(id,delta(id,3,'after'));send(id,delta(id,4,' checkpoint'))
  flush()
  pending.resolve([]);await completing
  check('late-pending-read-keeps-new-stream',[observe(id,'new output while listPendingPermissions is held').messages,...deltaState(id)],[texts(id),'after checkpoint','',4])
 }
 check('all-ipc-gates-and-frames-drained',[holds.size,pendingHolds.size,checkpoints.size,frames.size],[0,0,0,0])
 check('no-approval-or-web-attempt',result.attempts,[])
 unsubscribe()
 check('source-files-unchanged',stable(),true)
 result.result=result.checks.every(c=>c.pass)?'passed':'failed'
 if(result.result!=='passed')process.exitCode=1
}
run().catch(e=>{result.errors.push(String(e.message||e));console.error(e);process.exitCode=2}).finally(()=>{
 result.passed=result.checks.filter(t=>t.pass).length
 result.total=result.checks.length
 fs.writeFileSync(destination,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
 console.log(JSON.stringify({result:result.result,passed:result.passed,total:result.total,failed:result.checks.filter(x=>!x.pass),errors:result.errors,destination}))
})

