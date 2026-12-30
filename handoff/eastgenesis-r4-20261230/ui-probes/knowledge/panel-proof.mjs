import {readFileSync} from 'node:fs'
import {checkRenderer} from './scripts/fixtures/desktop-renderer.mjs'
import {fileURLToPath} from 'node:url'
const root = fileURLToPath(new URL('.',import.meta.url))
const source = `
  import {createRoot} from 'react-dom/client'
  import './src/renderer/src/styles.css'
  import KnowledgePanel from './src/renderer/src/components/knowledge/KnowledgePanel'
  const root=createRoot(document.getElementById('root'))
  window.forbidden=[]
  window.calls=[]
  window.agentDesk=new Proxy({
    knowledgeAsk: async (id, query) => {
      window.calls.push({id,query})
      return window.replies[id]
    }
  },{get:(o,k)=>k in o ? o[k] : ()=>window.forbidden.push(String(k))})
  window.mount = (id) => root.render(<KnowledgePanel sessionId={id} active={true}/>)
`
const plugin={name:'session-replay',setup(build){
 build.onResolve({filter:/knowledge-observe\.jsx$/},()=>({path:'entry',namespace:'test'}))
 build.onResolve({filter:/^\.\.\/\.\.\/store$/},()=>({path:'store',namespace:'test'}))
 build.onLoad({filter:/.*/,namespace:'test'},({path})=>({resolveDir:root,loader:'jsx',
  contents:path==='store'?'export const useStore=read=>read({settings:{language:"zh"}})':source}))
}}
const {first,second,third}=JSON.parse(readFileSync(process.argv[3],'utf8'))
await checkRenderer('knowledge-observe.jsx',async ({report,page,settle,check,shot})=>{
 report.scope='Real renderer with recorded replies from the session probe. Offline. No model generation.'
 report.observed=[]
 await page.evaluate(replies=>window.replies=replies,{north:first,south:second,multi:third})
 for (const [id,q,expected] of [['north','alpha beta gamma',['Exact','Scattered']],['south','alpha beta gamma',['Secondary']],['multi','canary',['Two passages','Two passages']]]) {
   await page.evaluate(id=>window.mount(id),id)
   await settle()
   check(await page.$eval('textarea',el=>!el.value&&!document.querySelector('.knowledge-result')),id+' changed session drops old draft and citations')
   await page.type('textarea',q)
   if(id==='south')await page.click('.knowledge-actions button')
   else {
    await page.keyboard.down('Control')
    await page.keyboard.press('Enter')
    await page.keyboard.up('Control')
   }
   await settle()
   const rows=await page.$$eval('.knowledge-citations li',els=>els.map(el=>[el.querySelector('.knowledge-citation-tag').textContent,el.querySelector('.knowledge-citation-title').textContent]))
   const wanted=expected.map((title,i)=>['['+(i+1)+']',title])
   report.observed.push({id,rows,wanted,aligned:JSON.stringify(rows)===JSON.stringify(wanted)})
   await shot(id)
 }
 report.calls=await page.evaluate(()=>window.calls)
 check(report.calls.map(x=>x.id).join(',')==='north,south,multi','two keyboard requests and one click reach the correct sessions')
},[plugin])
