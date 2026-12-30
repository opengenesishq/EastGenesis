'use strict'
// Compile the renderer store, send a previously observed, synthetic event and
// inspect its state on direct delivery, duplicate delivery and session replay.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const root = path.resolve(process.argv[2] || path.join(__dirname,'../../..'))
const compiled = buildSync({
  entryPoints:[path.join(root,'src/renderer/src/store.ts')],bundle:true,platform:'node',
  target:'node22',format:'cjs',write:false,packages:'external',loader:{'.png':'empty'}
}).outputFiles[0].text
const turn = JSON.parse(fs.readFileSync(path.join(__dirname,'cp402q1/museum/result.json'),'utf8')).turns[3]
const detail = turn.statusCorrections[0]
assert.match(detail,/^#19 \[3, 4\] /)
const entries = [
  {kind:'user-message',messageId:'test',text:'Current records'},
  {kind:'hook-event',event:'quoted-id-status',detail},
  {kind:'assistant-message',blocks:[{type:'text',text:turn.answer}]}
].map((event,i)=>({seq:i+1,eventId:'notice-'+(i+1),event}))
for(const replay of [false,true])test(replay?'restored correction':'live correction and duplicate suppression',async t=>{
  const id='status-review'
  const session={id,status:'idle',sdkSessionId:'review',createdAt:100,taskStrategy:'view',
    permissionMode:'default',businessLineId:'assistant',model:'fixture',providerId:'local'}
  const mod={exports:{}}
  new Function('require','module','exports','__filename','__dirname',compiled)(
    require,mod,mod.exports,path.join(root,'fixture.cjs'),root)
  const get=()=>mod.exports.useStore.getState()
  const noop=()=>{}, empty=async()=>[]
  let receive
  const api={
    onSessionEvent(fn){receive=fn},onMemorySuggestion:noop,onTerminalEvent:noop,
    onBrowserEvent:noop,onSettingsChanged:noop,onDesktopNotification:noop,
    listSessions:async()=>[{...session}],getSettings:async()=>({experienceMode:'assistant'}),
    getTranscript:async()=>replay?entries:entries.slice(0,1),listPendingPermissions:empty,
    listHistory:empty,listProviders:empty,listProjects:empty,listProjectWorkspaces:empty,
    listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,
    listSupervisorRuns:empty,setBrowserContextVisible:empty
  }
  globalThis.window={agentDesk:api,setTimeout,clearTimeout}
  t.after(()=>{delete globalThis.window})
  await get().init()
  if(!replay)for(const i of [1,1,2]) {
    const e=entries[i]
    receive(id,e.event,e.seq,e.eventId)
  }
  const state=get().sessions[id]
  assert.deepEqual(state.items.map(i=>i.kind),['user','notice','assistant'])
  const n=state.items[1]
  assert.ok(n.text.includes('状态交换两个编号')&&n.text.endsWith(detail))
  assert.ok(n.english.includes('Swapped two IDs')&&n.english.endsWith(detail))
  assert.equal(state.items[2].blocks[0].text,turn.answer)
  assert.equal(state.pendingPermissions.length,0)
})
