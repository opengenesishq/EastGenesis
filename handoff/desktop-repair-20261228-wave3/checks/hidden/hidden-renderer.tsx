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
   const reason=node.querySelector('.permission-reason:not([role=status])'),actions=node.querySelector('.permission-actions')
   const box=el=>{const {left,top,width,height}=el.getBoundingClientRect();return {left,top,width,height}}
   const look=el=>{const css=getComputedStyle(el);return {fg:css.color,bg:css.backgroundColor,border:css.borderTopColor,weight:css.fontWeight,box:box(el)}}
   return {
     buttonStyle:buttons.map(look),titleBox:box(title),preBox:box(pre),statusStyle:status?look(status):null,
     reasonBox:box(reason),actionsBox:box(actions),cardBox:box(node),infoBox:box(node.querySelector('.permission-info')),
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
// Scroll each visual text line and each button into the queue's visible region.
// Check the DOM hit targets without activating controls or moving native focus.
function inspectLayout(){
 const bar=document.querySelector('.permission-bar'),bounds=bar.getBoundingClientRect()
 const visible=(el,rect)=>{
   const center=(rect.left+rect.right)/2,y=(rect.top+rect.bottom)/2
   const inside=rect.top>=bounds.top-1&&rect.bottom<=bounds.bottom+1&&rect.left>=bounds.left-1&&rect.right<=bounds.right+1
   return inside&&el.contains(document.elementFromPoint(center,y))
 }
 const scrollTo=(rect)=>{bar.scrollTop+=(rect.top+rect.bottom-bounds.top-bounds.bottom)/2}
 const checkLines=(el,nested=false)=>{
   const info=el.closest('.permission-info')
   info.scrollTop=0
   if(nested)el.scrollTop=0
   const range=document.createRange()
   range.selectNodeContents(el)
   const rects=[...range.getClientRects()]
   let seen=0,total=0
   for(const [i,orig] of rects.entries()){
     if(orig.width<1)continue
     total++
     if(nested){
       const bounds=el.getBoundingClientRect(),r=range.getClientRects()[i]
       el.scrollTop+=(r.top+r.bottom-bounds.top-bounds.bottom)/2
     }
     if(info.scrollHeight>info.clientHeight){
       const b=info.getBoundingClientRect(),r=range.getClientRects()[i]
       info.scrollTop+=(r.top+r.bottom-b.top-b.bottom)/2
     }
     scrollTo(range.getClientRects()[i])
     const rect=range.getClientRects()[i]
     if(visible(el,rect))seen++
   }
   const result={seen,total,scrollHeight:el.scrollHeight,clientHeight:el.clientHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,
    infoHeight:info.clientHeight,infoScrollHeight:info.scrollHeight,infoWidth:info.clientWidth,infoScrollWidth:info.scrollWidth}
   info.scrollTop=0
   if(nested)el.scrollTop=0
   return result
 }
 const trace=[...bar.querySelectorAll('.permission-card')].map(node=>{
   const pre=node.querySelector('pre'),reason=node.querySelector('.permission-reason:not([role=status])')
   const controls=node.querySelector('.permission-actions'),info=node.querySelector('.permission-info')
   const a=controls.getBoundingClientRect(),b=info.getBoundingClientRect()
   const item=JSON.parse(pre.textContent).item,status=node.querySelector('[role=status]')
   const initial={buttons:[...controls.querySelectorAll('button')].map(btn=>visible(btn,btn.getBoundingClientRect())),status:status?visible(status,status.getBoundingClientRect()):null}
   const parameters=checkLines(pre,true),description=checkLines(reason)
   const buttons=[...controls.querySelectorAll('button')].map(btn=>{
     scrollTo(btn.getBoundingClientRect())
     const r=btn.getBoundingClientRect()
     return {name:btn.innerText,enabled:!btn.disabled,hit:visible(btn,r),top:r.top,bottom:r.bottom,scrollTop:bar.scrollTop}
   })
   return {item,initial,position:getComputedStyle(controls).position,wrapped:a.top>=b.bottom,
     disjoint:a.left>=b.right||a.top>=b.bottom,parameters,description,buttons}
 })
 const result={width:document.querySelector('main').clientWidth,queue:{clientWidth:bar.clientWidth,scrollWidth:bar.scrollWidth,
   clientHeight:bar.clientHeight,scrollHeight:bar.scrollHeight},trace}
 bar.scrollTop=0
 return result
}
async function handle({task,session,slot,count,theme,width}){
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
 } else if(task==='column'){
   document.querySelector('main').style.width=width===360?'360px':'100%'
   document.querySelector('.permission-bar').scrollTop=0
 } else if(task==='layout'){
   return inspectLayout()
 } else if(task==='lastActions'){
   const bar=document.querySelector('.permission-bar')
   bar.scrollTop=bar.scrollHeight
   const info=bar.querySelector('.permission-card:last-child .permission-info')
   info.scrollTop=info.scrollHeight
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
