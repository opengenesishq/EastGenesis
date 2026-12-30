// Duplicate labels in two independent documents versus repeated chunks from one.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkRenderer } from './scripts/fixtures/desktop-renderer.mjs'
const require=createRequire(import.meta.url)
const base=mkdtempSync(join(tmpdir(),'knowledge-labels-'))
const routes=new Map(), sent=[]
function stub(name,exports) {
  const id=require.resolve(name)
  require.cache[id]={ id, filename:id, loaded:true, exports }
}
stub('electron', {app:{getPath:()=>base}, BrowserWindow:{fromWebContents:w=>w},
  ipcMain:{handle:(name,fn)=>routes.set(name,fn)}})
stub('./src/main/desktop-window-registry', {desktopWindowRole:()=> 'task'})
stub('./src/main/task-window', {taskSessionForWindow:w=>w.session})
stub('./src/main/sessionManager', {sessionManager:{whenInitialized:async()=>{},get:()=>({meta:{status:'idle'}}),
  send:async (id,r)=>{sent.push({id,text:r.text});return true}}})
require('./src/main/ipc/knowledge-handlers').registerKnowledgeIpc()
const invoke=(action,id,...args)=>routes.get('knowledge:'+action)({sender:{isDestroyed:()=>false,session:id}},id,...args)
const title='交付手册'
const docs=[
  {id:'doc-1798601000001',title,content:'rollout orchid alpha north only'},
  {id:'doc-1798601000002',title,content:'rollout orchid beta south only'}]
const sets={
  collision: docs,
  distinct: docs.map((d,i)=>({...d,source:'archive/'+(i?'south':'north')+'.md'})),
  repeated:[{id:'doc-1798601000003',title,content:'rollout first '+('filler '.repeat(82))+'\n\nrollout next '+('marker '.repeat(82))}]
}
const replies={}
for(const [name,items] of Object.entries(sets)) {
  await invoke('store',name,items)
  const reply=await invoke('ask',name,'rollout')
  assert.equal(reply.hitCount,2)
  assert.equal(reply.sources.length,items.length)
  assert.deepEqual(new Set(reply.citationSources.map(d=>d.docId)),new Set(items.map(d=>d.id)))
  replies[name]=reply
}
assert.equal(sent.length,3)
assert.ok(sent[0].text.includes('north only')&&sent[0].text.includes('south only'))
const {citationSources,...legacy}=replies.collision
replies.legacy=legacy
const entry=[
  "import { createRoot } from 'react-dom/client'",
  "import './src/renderer/src/styles.css'",
  "import KnowledgePanel from './src/renderer/src/components/knowledge/KnowledgePanel'",
  "const root=createRoot(document.querySelector('#root'))",
  "window.forbidden=[]",
  "window.agentDesk=new Proxy({knowledgeAsk:async id=>window.replies[id]}, {get:(o,k)=>k in o ? o[k] : ()=>window.forbidden.push(String(k))})",
  "window.mount=(id,lang)=>{window.language=lang;root.render(<KnowledgePanel key={id+lang} sessionId={id} active={true}/>)}"
].join('\n')
const plugin={name:'same-title',setup(build) {
  build.onResolve({filter:/same-title\.jsx$/},()=>({path:'entry',namespace:'test'}))
  build.onResolve({filter:/^\.\.\/\.\.\/store$/},()=>({path:'store',namespace:'test'}))
  build.onLoad({filter:/.*/,namespace:'test'},({path})=>({resolveDir:process.cwd(),loader:'jsx',
    contents:path==='store'?'export const useStore=read=>read({settings:{language:window.language}})':entry}))
}}
await checkRenderer('same-title.jsx',async ({page,settle,report,check,shot})=>{
  report.scope='Simulated windows and dispatch, actual IPC storage and local offline rendering.'
  report.samples=[]
  await page.evaluate(data=>{window.replies=data},replies)
  for(const [language,width] of [['zh',360],['en',1080]]) {
    await page.setViewport({width,height:640})
    for(const [id,reply] of Object.entries(replies)) {
      await page.evaluate(([key,lang])=>window.mount(key,lang),[id,language])
      await settle()
      await page.type('textarea','rollout')
      await page.click('.knowledge-actions button')
      await settle()
      const visible=await page.$$eval('.knowledge-citations li',els=>els.map(el=>el.innerText.replace(/^\[\d+\]\s*/,'')))
      check(visible.length===2,'two references '+language+' '+id)
      const items=reply.citationSources??reply.sources
      const equal=visible[0]===visible[1]
      const collision=id==='collision'||id==='legacy'
      const distinct=collision ? !equal&&visible.every((text,i)=>text.includes(items[i].docId))
            : (id==='repeated'?equal:!equal)&&visible.every((text,i)=>!text.includes(items[i].docId))
      const overflows=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
      report.samples.push({id,language,width,ids:items.map(d=>d.docId),visible,distinct,overflows})
      if(id==='collision'||id==='repeated')await shot(id+'-'+language+'-'+width)
    }
  }
  for (const sample of report.samples) check(sample.distinct&&!sample.overflows,sample.language+' '+sample.id+' uniquely labeled as needed')
},[plugin])
