// Offline, direct renderer data. Exercise display rules independently of retrieval.
import { checkRenderer } from './scripts/fixtures/desktop-renderer.mjs'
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
  ['empty',[doc('doc-first',' '),doc('doc-last','')],false]
]
const replies={}
for(const [id,items] of samples) replies[id]={
  accepted:true,hitCount:items.length,citations:items.map((d,i)=>'['+(i+1)+'] '+d.title),
  sources:[...new Map(items.map(d=>[d.docId,d])).values()],
  ...(id==='legacy'?{}:{citationSources:items})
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
  report.scope='Real isolated component in Chrome. Simulated replies, no OS screen reader or desktop.'
  report.samples=[]
  await page.evaluate(data=>{window.replies=data},replies)
  for(const [lang,width] of [['zh',320],['en',1080]]) {
    await page.setViewport({width,height:760})
    for(const [key,items,expectId] of samples) {
      await page.evaluate(([key,lang])=>window.mount(key,lang),[key,lang])
      await settle()
      await page.type('textarea','rollout')
      await page.keyboard.down('Control')
      await page.keyboard.press('Enter')
      await page.keyboard.up('Control')
      await settle()
      const ui=await page.$$eval('.knowledge-citations li',els=>els.map(el=>({
        visible:el.innerText.replace(/^\[\d+\]\s*/,''),
        ids:[...el.querySelectorAll('bdi')].map(x=>x.textContent),
        overflow:el.scrollWidth>el.clientWidth+1,
        markup:!!el.querySelector('em'),
        number:el.querySelector('.knowledge-citation-tag').textContent
      })))
      const expected=lang==='zh'?'文档标识':'Document ID'
      const ax=[]
      for(const handle of await page.$$('.knowledge-citations li')) {
        const node=await page.accessibility.snapshot({root:handle,interestingOnly:false})
        ax.push({role:node?.role,text:node?textNodes(node).join(''):''})
        await handle.dispose()
      }
      const overflow=ui.some(r=>r.overflow)||await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)
      const numbered=ui.length===items.length&&ui.every((r,i)=>r.number==='['+(i+1)+']')
      const exact=ui.every((r,i)=>expectId ? r.ids.length===1 && r.ids[0]===items[i].docId : r.ids.length===0)
      const names=ui.map(r=>canonical(r.visible))
      const visible=items.every((item,i)=>names[i] && items.every((other,j)=> (item.docId===other.docId)===(names[i]===names[j])))
      const accessible=ax.length===items.length&&ax.every((node,i)=>{
        const item=items[i], text=canonical(node.text)
        const display=canonical(item.title)||item.docId
        return node.role==='listitem'&&text.includes('['+(i+1)+']')&&text.includes(display)
          && (!item.source||text.includes(item.source))&&(!expectId||(text.includes(expected)&&text.includes(item.docId)))
      })
      const valid=!!visible&&exact&&accessible&&numbered&&!overflow&&!ui.some(r=>r.markup)
      report.samples.push({lang,width,key,valid,visible,exact,numbered,accessible,overflow,ui,ax})
      if(['grouped','long','same-path'].includes(key))await shot(key+'-'+lang+'-'+width)
    }
  }
  for (const item of report.samples) check(item.valid,item.lang+' '+item.key+' clear labels, placement and accessibility tree')
},[plugin])
