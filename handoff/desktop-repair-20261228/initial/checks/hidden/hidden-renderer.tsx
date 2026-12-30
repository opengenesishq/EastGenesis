import React from 'react'
import {createRoot} from 'react-dom/client'
import {useStore} from './src/renderer/src/store'
import PermissionBar from './src/renderer/src/components/PermissionBar'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/conversation-layout.css'

const fixture=window.fixture
window.addEventListener('unhandledrejection',e=>fixture.error(e.reason))
window.addEventListener('error',e=>fixture.error(e.message))
function App(){
  const active=useStore(s=>s.activeId)
  const rows=useStore(s=>s.sessions[active]?.pendingPermissions)
  return <main className="chat" style={{width:'100%',padding:12,display:'block'}} data-session={active}>
    <h3>离线会话 {active}</h3>
    <PermissionBar sessionId={active} requests={rows||[]}/>
    {!rows?.length && <p>无待办</p>}
  </main>
}
const pause=(ms=35)=>new Promise(resolve=>setTimeout(resolve,ms))
function capture(){
 const state=useStore.getState(),frame=document.querySelector('main')
 const queues=Object.fromEntries(Object.entries(state.sessions).map(([id,v])=>[id,v.pendingPermissions.map(p=>p.requestId)]))
 const cards=[...frame.querySelectorAll('.permission-card')].map(node=>{
   const buttons=[...node.querySelectorAll('.permission-actions button')]
   const status=node.querySelector('[role=status]'),title=node.querySelector('.permission-title'),pre=node.querySelector('pre')
   const box=el=>{const {left,top,width,height}=el.getBoundingClientRect();return {left,top,width,height}}
   const look=el=>{const css=getComputedStyle(el);return {fg:css.color,bg:css.backgroundColor,border:css.borderTopColor,weight:css.fontWeight,box:box(el)}}
   return {
     buttonStyle:buttons.map(look),titleBox:box(title),preBox:box(pre),statusStyle:status?look(status):null,
     slot:JSON.parse(node.querySelector('pre').textContent).item,
     names:buttons.map(x=>x.innerText),disabled:buttons.map(x=>x.disabled),
     componentButtons:buttons.every(b=>b.classList.contains('eg-btn')&&b.type==='button'),
     status:node.querySelector('[role=status]')?.innerText??null
   }
 })
 const lastSeq=Object.fromEntries(Object.entries(state.sessions).map(([id,v])=>[id,v.lastSeq]))
 return {active:frame.dataset.session,lastSeq,queues,cards,offline:!navigator.onLine,rendered:frame.clientWidth>0,
  noNode:typeof window.require==='undefined'&&typeof window.process==='undefined',
  overflow:document.documentElement.scrollWidth>innerWidth}
}
async function handle({task,session,slot,count,theme}){
 if(task==='select'){
   if(!['A','B'].includes(session))throw Error('invalid synthetic session')
   useStore.getState().selectSession(session)
 } else if(task==='deny'){
   if(useStore.getState().activeId!==session)throw Error('Wrong active session')
   const card=document.querySelector('.permission-card')
   if(!card||JSON.parse(card.querySelector('pre').textContent).item!==slot)throw Error('Wrong synthetic slot')
   const btn=card.querySelector('.permission-actions button:last-child')
   if(btn?.innerText!=='拒绝'||!btn.matches('.eg-btn[type=button]'))throw Error('Expected rejection target')
   for(let i=0;i<count;i++)btn.click()
 } else if(task==='theme'){
   document.documentElement.dataset.theme=theme
 } else if(task!=='snapshot')throw Error('Unexpected test step')
 await pause()
 return capture()
}
async function init(){
 await useStore.getState().init()
 createRoot(document.getElementById('root')).render(<App/>)
 for(let i=0;i<100&&!document.querySelector('main[data-session="A"]');i++)await pause(10)
 if(!document.querySelector('main[data-session="A"]'))throw Error('Render did not initialize')
 fixture.listen(handle)
 fixture.ready()
}
init().catch(e=>fixture.error(e.message))
