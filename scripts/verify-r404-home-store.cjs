'use strict'
// No browser. The actual store runs in a separate, in-memory Window per case.
const assert=require('node:assert/strict')
const { buildSync }=require('esbuild')
const root=require('node:path').resolve(__dirname,'..')
const compiled=buildSync({entryPoints:[root+'/src/renderer/src/store.ts'],bundle:true,platform:'node',
  target:'node22',format:'cjs',write:false,packages:'external',loader:{'.png':'empty'}}).outputFiles[0].text
const load=new Function('require','module','exports','window',compiled)
const key='caogen.welcome-draft.v1'
const entry={id:'A',sdkSessionId:'source-a',cwd:'/fiction/a',title:'same name',unassigned:true,providerId:'mock',
  model:'demo',permissionMode:'default',routingScope:'provider',driveMode:'core',taskStrategy:'execute',archived:false}
const other={...entry,id:'B',sdkSessionId:'source-b',cwd:'/fiction/b'}
const legacy={text:'prior private text',draftVersion:7,projectChoice:'__unassigned__',cwd:entry.cwd,driveMode:'core',
  providerId:'mock',model:'demo',permissionMode:null,routingMode:'provider',computeSelectionSource:'user',
  forkFromSdkSessionId:entry.sdkSessionId,forkSourceTitle:entry.title}
function fixture(version, initial=legacy, data=new Map()) {
  if(version)data.set(key,JSON.stringify({schemaVersion:version,draft:initial}))
  const storage={getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key),
    get length(){return data.size},key:index=>[...data.keys()][index]}
  const win=Object.assign(new EventTarget(),{localStorage:storage,agentDesk:{
    setHistoryArchived:async()=>{},listHistory:async()=>[{...entry,archived:true},other]
  },setTimeout,clearTimeout})
  const mod={exports:{}}
  load(require,mod,mod.exports,win)
  const store=mod.exports.useStore
  const history=(rows=[entry,other])=>store.setState({history:rows})
  history()
  return {history,get:store.getState,stored:()=>JSON.parse(storage.getItem(key)||'{}').draft,win,store}
}
const rows=[]
function check(name,ok){ rows.push({name,ok:!!ok}) }
async function run(){
  for(let v=1;v<=5;v++){
    const f=fixture(v),g=f.get
    check('read v'+v,g().welcomeDraft.text===legacy.text && g().welcomeDraft.forkFromSdkSessionId===entry.sdkSessionId)
    g().updateWelcomeDraft({text:'private edit'})
    g().setShowNewSession(true)
    check('detach v'+v,!g().welcomeDraft.text && !g().welcomeDraft.cwd && !f.stored()?.text)
    g().forkFromHistory(entry)
    check('reopen v'+v,g().welcomeDraft.text==='private edit' && g().welcomeDraft.forkFromSdkSessionId===entry.sdkSessionId)
    const old=fixture(v)
    await old.get().archiveHistory('A',true)
    check('archive v'+v,!old.get().welcomeDraft.text && !old.stored()?.text)
  }
  for(const kind of ['archive','replace','clear','other-window-delete']) {
    const f=fixture(5),g=f.get
    if(kind==='archive')f.history([{...entry,archived:true}])
    if(kind==='replace')f.history([{...entry,sdkSessionId:'source-z'}])
    if(kind==='clear')f.history([])
    if(kind==='other-window-delete')f.win.dispatchEvent(Object.assign(new Event('storage'),{
      key:'caogen.composer-drafts-deleted.v1',newValue:JSON.stringify({keys:['A']})}))
    check('old active record removed on '+kind,!g().welcomeDraft.text&&!f.stored()?.text)
  }
  const a=fixture(),b=fixture()
  a.get().updateWelcomeDraft({text:'private home A',localPlanOnly:true})
  a.get().forkFromHistory(entry)
  a.get().updateWelcomeDraft({text:'private first branch'})
  b.get().forkFromHistory(entry)
  check('same ID in another window sees no private branch text',!b.get().welcomeDraft.text)
  check('no fork text in persistent slot',a.stored()?.text==='private home A'&&!b.stored()?.text)
  a.get().forkFromHistory(other)
  a.get().updateWelcomeDraft({text:'private second branch'})
  a.win.dispatchEvent(Object.assign(new Event('storage'),{
    key:'caogen.composer-drafts-deleted.v1',newValue:JSON.stringify({keys:['A']})}))
  check('deletion keeps unrelated active source',a.get().welcomeDraft.text==='private second branch')
  a.get().setShowNewSession(true)
  a.get().forkFromHistory(entry)
  check('late old source cannot reappear after deletion',a.get().welcomeDraft.text==='private home A')
  for(const action of ['back','archive','clear-fork']) {
    const data=new Map()
    const first=fixture(undefined,undefined,data)
    first.get().updateWelcomeDraft({text:'earlier home'})
    first.get().forkFromHistory(entry)
    first.get().updateWelcomeDraft({text:'private fork in first window'})
    const second=fixture(undefined,undefined,data)
    check('restart sees only home during '+action,second.get().welcomeDraft.text==='earlier home' &&
      !second.get().welcomeDraft.forkFromSdkSessionId)
    second.get().updateWelcomeDraft({text:'newer home from second window'})
    if(action==='archive')await first.get().archiveHistory(entry.id,true)
    if(action==='back')first.get().setShowNewSession(true)
    if(action==='clear-fork')first.get().clearWelcomeDraft()
    check('return via '+action+' does not overwrite newer durable text',second.stored()?.text==='newer home from second window')
  }
  for(const action of ['back','archive','switch']) {
    const data=new Map()
    const first=fixture(5,legacy,data)
    const second=fixture(undefined,undefined,data)
    second.get().setShowNewSession(true)
    second.get().updateWelcomeDraft({text:'newer home from second window'})
    if(action==='archive')await first.get().archiveHistory(entry.id,true)
    if(action==='back')first.get().setShowNewSession(true)
    if(action==='switch')first.get().forkFromHistory(other)
    check('legacy '+action+' keeps newer durable text',second.stored()?.text==='newer home from second window')
  }
  const failed=rows.filter(r=>!r.ok)
  console.log(JSON.stringify({passed:rows.length-failed.length,total:rows.length,failed:failed.map(r=>r.name)}))
  assert.equal(failed.length,0)
}
run().catch(error=>{console.error(error);process.exitCode=1})
