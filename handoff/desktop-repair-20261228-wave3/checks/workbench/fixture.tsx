import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import SideChat from './src/renderer/src/components/workbench/SideChatPanel'
import Subtasks from './src/renderer/src/components/workbench/SubagentPanel'
import Research from './src/renderer/src/components/workbench/ResearchSearchPanel'
import {PanelTabs} from './src/renderer/src/components/workbench/PanelTabs'
import {EGButton} from './src/renderer/src/design-system'

const lang = new URL(location.href).searchParams.get('lang') || 'zh'
const zh = lang==='zh'
const parts = new URL(location.href).searchParams.get('part')
const s = (window as any).observation={posts:[],create:0,adopt:0,close:0,stop:0,assign:[],decompose:[],research:0,bare:0}
const messages = [
  {id:'u',role:'user',text:zh?'这次改了哪些文件？':'Which files changed?',complete:true},
  {id:'a',role:'assistant',text:zh?'改动集中在侧聊和工作面板。你可以先比较两版截图，再检查窄窗下的输入和发送。':'Changes are in side chat and the workbench. Compare screenshots and check narrow windows.',complete:true}
]
const chat=(id:string)=>({id,title:zh?'讨论 '+id:'Topic '+id,capturedAt:1798444800000,messages,closed:false,status:'idle'})
const items = parts==='empty'?[]:[chat('A'),chat('B')]
window.agentDesk = {
  listSideChats: async()=>items.slice(),
  createSideChat: async()=>{s.create++;const v=chat('C');items.unshift(v);return v},
  getSideChat: async id=>items.find(x=>x.id===id),
  closeSideChat: async id=>{s.close++;items.splice(items.findIndex(x=>x.id===id),1)},
  interruptSideChat: async id=>{s.stop++;items.find(x=>x.id===id).status='idle'},
  sendSideChatMessage: async input=>{
    s.posts.push(input)
    if(s.posts.length===1)throw Error(zh?'连接断开，请重试':'Disconnected, retry')
    const view=items.find(x=>x.id===input.sideChatId)
    view.status='running'
    return {view,input:{phase:'applied'}}
  },
  adoptSideChatAnswer: async()=>{s.adopt++;return {sourceSessionId:'s',text:'draft answer',adoptionId:'adopt-1'}},
  authorizeAssistantSearch:async x=>x,
  searchAssistant:async()=>{s.research++;return {status:'succeeded',citations:[]}},
} as any
function Buttons(){
 const [selected,select]=React.useState('a')
 return <form onSubmit={e=>{e.preventDefault();s.submit=true}}>
   <PanelTabs tabs={[{id:'a',label:'A'},{id:'b',label:'B'},{id:'c',label:'C'}]} idPrefix="demo" label="Views" selected={selected} onSelect={select}/>
   <EGButton bare id="wrap" ref={node=>s.ref=node instanceof HTMLButtonElement} onClick={()=>s.bare++}><em>One</em><span>Two</span></EGButton>
   <EGButton bare aria-disabled="true" onClick={()=>s.bare++}>Disabled</EGButton>
   <EGButton bare loading onClick={()=>s.bare++}>Busy</EGButton>
 </form>
}
createRoot(document.getElementById('root')).render(
 parts==='tasks'? <Subtasks zh={zh} onClose={()=>{}} onDispatch={async value=>s.assign.push(value)}
   onDecomposeAndDispatch={async (value,o)=>s.decompose.push([value,o])}/> :
 parts==='research'?<Research sessionId="s"/>:
 parts==='tabs'?<Buttons/>:<SideChat active sourceSessionId="s"/>
)
