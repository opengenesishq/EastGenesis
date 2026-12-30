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
const doc=(docId,title='交付手册',source)=>({docId,title,source})
const a=doc('doc-alpha'),b=doc('doc-beta')
const path='archive/同名资料.md'
const longPath='reports/'+('abcdefghij'.repeat(36))+'/release.pdf'
const longTitle='Handbook'.repeat(30)
const samples = [
  ['grouped',[a,b,a],true],
  ['one-document',[a,a],false],
  ['legacy',[a,b],true],
  ['same-path',[doc('doc-alpha',a.title,path),doc('doc-beta',b.title,path)],true],
  ['different-path',[doc('doc-alpha',a.title,path),doc('doc-beta',b.title,'archive/north.md')],false],
  ['long',[doc('id-'+('a'.repeat(320)),longTitle,longPath),doc('id-'+('b'.repeat(320)),longTitle,longPath)],true],
  ['escaped',[doc('id-south','<em>North</em>'),doc('id-west','<em>North</em>')],true],
  ['spaces',[doc('letter-A','Shared    handbook'),doc('letter-B','Shared handbook')],true],
  ['normalized',[doc('accent-A','Résumé'),doc('accent-B','Re\u0301sume\u0301')],true],
  ['empty',[doc('doc-first',' '),doc('doc-last','')],true]
]
const cases = [
  ['collision',replies.collision.citationSources,[1,2]],
  ['legacy',replies.legacy.sources,[1,2]],
  ['distinct',replies.distinct.citationSources,[0,0]],
  ['repeated',replies.repeated.citationSources,[0,0]],
  ['reordered',[b,a,b],[2,1,2]],
  ['mixed',[b,a,b,doc('doc-gamma','different')],[2,1,2,0]],
  ['separators',[doc('id-0','Manual · X'),doc('id-1','Manual','X')],[1,2]],
  ['bidirectional',[doc('key-1','Manual\u202e'),doc('key-2','Manual')],[1,2]],
  ['mixed-script',[doc('key-1','ספר הוראות'),doc('key-2','ספר הוראות')],[1,2]],
  ['hidden',[doc('private-address-a'),doc('private-address-b')],[1,2]],
  ['hidden-missing',[doc('private-address-a',''),doc('private-address-b',' ')],[1,2]],
  ['missing-source',[doc('opaque-A','Manual',' '),doc('opaque-B','Manual')],[1,2]],
  ['single-untitled',[doc('opaque-private','')],[0]],
  ...samples.filter(([key])=>key!=='legacy').map(([key,items,extra])=>
    [key,items,extra ? key==='grouped'?[1,2,1]:[1,2] : [0,0]])
]
assert.equal(new Set(cases.map(([key])=>key)).size,cases.length)
for(const [key,items] of cases) replies[key]??={
  accepted:true,hitCount:items.length,citations:items.map((d,i)=>'['+(i+1)+'] '+d.title),
  sources:[...new Map(items.map(d=>[d.docId,d])).values()],citationSources:items
}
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

const textNodes=node=>node.role==='StaticText'?[node.name]: (node.children||[]).flatMap(textNodes)
const canonical=text=>text.normalize('NFC').trim().replace(/\s+/g,' ')
await checkRenderer('same-title.jsx',async ({page,settle,report,check,shot})=>{
  report.scope='Chrome UI, 3 IPC replies, one legacy response and synthetic boundaries. Simulated window and dispatch. No live desktop, provider or OS screen reader.'
  report.samples=[]
  await page.evaluate(data=>{window.replies=data},replies)
  for(const [lang,width] of [['zh',320],['en',1080]]) {
    await page.setViewport({width,height:760})
    for(const [key,items,numbers] of cases) {
      await page.evaluate(([key,lang])=>window.mount(key,lang),[key,lang])
      await settle()
      await page.type('textarea','rollout')
      await page.keyboard.down('Control')
      await page.keyboard.press('Enter')
      await page.keyboard.up('Control')
      await settle()
      const ui=await page.$$eval('.knowledge-citations li',els=>els.map(el=>({
        visible:el.innerText.replace(/^\[\d+\]\s*/,''),
        doc:el.querySelector('.knowledge-citation-document')?.innerText.trim()||'',
        name:el.querySelector('.knowledge-citation-title')?.innerText,
        overflow:el.scrollWidth>el.clientWidth+1,
        markup:!!el.querySelector('em'),
        tag:el.querySelector('.knowledge-citation-tag')?.textContent
      })))
      const ax=[]
      for(const handle of await page.$$('.knowledge-citations li')) {
        const node=await page.accessibility.snapshot({root:handle,interestingOnly:false})
        ax.push({role:node?.role,text:node?textNodes(node).join(''):''})
        await handle.dispose()
      }
      const overflow=ui.some(r=>r.overflow)||await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
      const expected=items.map((item,i)=>{
        const source=canonical((item.source||'').replace(/\p{Bidi_Control}/gu,''))
        const name=canonical((item.title||'').replace(/\p{Bidi_Control}/gu,''))||
          (lang==='zh'?'未命名文档':'Untitled document')
        const suffix=numbers[i]?('· '+(lang==='zh'?'本次文档 ':'Document in this answer ')+numbers[i]+
          (source?'':lang==='zh'?'（未注明来源）':' (source unavailable)')):''
        return {name,source,suffix}
      })
      const numbered=ui.length===items.length&&ui.every((r,i)=>r.tag==='['+(i+1)+']')
      const visible=ui.map(row=>canonical(row.visible))
      const distinct=items.every((item,i)=>visible[i]&&items.every((other,j)=>
          (item.docId===other.docId)===(visible[i]===visible[j])))
      const readable=ui.length===items.length&&ui.every((row,i)=>canonical(row.doc)===expected[i].suffix&&
        canonical(row.name||'')===expected[i].name&&(!expected[i].source||visible[i].includes(expected[i].source)))
      const accessible=ax.length===items.length&&ax.every((row,i)=>{
        const text=canonical(row.text)
        return row.role==='listitem'&&text.includes('['+(i+1)+']')&&text.includes(expected[i].name)
           &&text.includes(expected[i].source)&&text.includes(expected[i].suffix)
      })
      const leak=items.some(d=>JSON.stringify([ui,ax]).includes(d.docId))
      const safe=!leak&&!/\p{Bidi_Control}/u.test(JSON.stringify([ui,ax]))&&!ui.some(r=>r.markup)
      const valid=!!distinct&&readable&&accessible&&numbered&&!overflow&&safe
      report.samples.push({lang,width,key,valid,distinct,readable,numbered,accessible,overflow,safe,ui,ax})
      if(['collision','reordered','distinct','long'].includes(key))await shot(key+'-'+lang+'-'+width)
    }
  }
  for (const item of report.samples) check(item.valid,item.lang+' '+item.key+' label, privacy and accessibility')
},[plugin])
