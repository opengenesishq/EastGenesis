import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import {EGModal} from './src/renderer/src/design-system'
import BrowserTabStrip from './src/renderer/src/components/workbench/BrowserTabStrip'
import App from './src/renderer/src/App'
import {useStore} from './src/renderer/src/store'
import {useActivityStore} from './src/renderer/src/store/activity-store'

const store = useStore.getState()
const entry = id => ({id,title:'示例任务 '+id,cwd:'C:/demo/'+id,status:'idle',sdkSessionId:'sdk-'+id,updatedAt:1000,createdAt:1000,
  usage:{input:10,output:20,cacheRead:0,cacheCreation:0},model:'fixture',providerId:'mock',permissionMode:'default',contextTokens:0,costUsd:0})
const session = id => ({meta:entry(id),items:[{kind:'user',id:'u'+id,text:'检查工作台布局 '+id,checkpointId:'p'+id}],streamText:'',streamThinking:'',toolResults:{},runningTools:{},pendingPermissions:[],childResults:{},lastSeq:0})
const current = id => ({activeId:id,showNewSession:false})
const no = async()=>{}
const activity = [{id:'item-C',sessionId:'C',sessionAliases:[],unread:true,title:'测试活动',updatedAt:1000}]
window.mockDock={start:0,open:0,close:0,commands:0,stop:0}
window.userClicks=[]
document.addEventListener('click',e=>{
 const el=e.target.closest('button')
 if(el)window.userClicks.push({text:el.innerText,draftButton:el.matches('.permission-rule-section .settings-section-head button'),trusted:e.isTrusted,origin:e.detail>0?'pointer':'key',label:el.getAttribute('aria-label'),edge:el.getAttribute('data-panel-edge'),cls:el.className})
},true)
window.live=useStore
window.unexpected=[]
window.bridge=[]
window.agentDesk=new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return
 if(name==='pathForFile')return file=>'C:/example/'+file.name
 if(name.startsWith('on'))return ()=>()=>{}
 return async(...args)=>{
  window.bridge.push(name)
  if(name==='getPreparationPermission')return {sessionId:args[0],status:'revoked',revision:1,allowedWriteTools:[]}
  if(name==='getTaskExecutionAuthority')return {sessionId:args[0],status:'legacy',revision:1}
  if(name==='getStudioResultSnapshot')return {scope:{sessionId:args[0]},state:'empty',artifacts:[],evidence:[],acceptances:[],summary:{}}
  if(name==='previewOutboundContext')return {items:[],blocked:false,receiver:{model:'fixture',locality:'local'},dataClasses:[],blockReasons:[]}
  if(name==='listBrowserTabs')return {contextId:args[0],revision:1,contextEpoch:'sample',activeTabId:'local-1',tabs:[{tabId:'local-1',url:'about:blank',title:'示例页',loading:false}]}
  if(name==='copyDocumentAttachment')return {ok:true,id:'fakefile',name:'示例文档.pdf',bytes:6789,mime:'application/pdf',dataClass:'S0'}
  if(name==='copyImageAttachment')return {ok:true,id:'fakepng',name:'示例图片.png',bytes:256,mime:'image/png'}
  if(name==='listTaskActivity')return {snapshotId:'fixture',items:activity,unreadCount:1}
  if(name==='markTaskActivity'){window.log.mark.push(...args[0].itemIds);return}
  if(name==='listSessions'){window.log.list++;return window.liveA?[entry('A')]:[]}
  if(name==='getTaskEffectRecovery')return {sessionId:args[0],runId:args[1],taskId:args[2],snapshots:[]}
  if(name==='listRoutineInbox')return {items:[],page:1,total:0,pageSize:10,unreadCount:0,projects:[],snapshotId:'mock'}
  if(name.startsWith('list'))return []
  window.unexpected.push(name)
  throw new Error('Mock does not implement '+ name)
 }
}})
const root=createRoot(document.getElementById('root'))
let generation=0
window.resetLog=()=>{window.log={select:[],sync:[],resume:[],list:0,mark:[],refresh:0,rewind:[],preview:[],clicks:[],focus:[]}}
document.addEventListener('click',e=>{
 const btn=e.target.closest('button')
 if(btn?.closest('[data-session-id]'))window.log.clicks.push({id:btn.closest('[data-session-id]').dataset.sessionId,part:btn.classList.contains('session-card-open')?'open':'more',trusted:e.isTrusted,detail:e.detail})
},true)
window.describe=node=>node?{tag:node.tagName,cls:node.className||'',id:node.id,label:node.getAttribute?.('aria-label')||node.innerText?.trim().slice(0,20)||'',dialog:node.closest?.('[role="dialog"]')?.className||null}:null
document.addEventListener('focusin',e=>window.log.focus.push(window.describe(e.target)),true)
window.launch=(liveA=false,language="zh",theme="light",chatDensity="comfortable")=>{
 window.resetLog()
 window.liveA=liveA
 const workbench={...store.workbench,activePanelId:null,mountedPanels:new Set(),terminalDockOpen:false,routines:[
  {id:'demo',name:'示例计划',projectCwd:'C:/demo',enabled:false,schedule:'0 9 * * 1-5',timeZone:'Asia/Shanghai',prompt:'仅供离线显示',createdAt:1000}
 ],routineRuns:[],routineLoading:false}
 useActivityStore.getState().setVisible(false)
 useStore.setState({
   ...current('D'),hydrated:true,ready:true,init:no,refreshProviders:no,refreshWorkflowAttention:no,refreshTaskSnapshots:no,showTaskRecovery:false,showSettings:false,showCommandPalette:false,rewindPanel:{open:false},
   sessions:{C:session('C'),D:session('D')},history:['A','B'].map(entry),order:['D','C'],workbench,
   providersLoaded:true,projectsLoaded:true,providers:[{id:'mock',name:'示例',models:['fixture'],ready:true,authMode:'none'}],
   settings:{...store.settings,language,theme,layout:{...store.settings.layout,chatDensity,sidebarCollapsed:false,sidebarWidth:240,workbenchSideWidth:440}},
   refreshProjectWorkspaces:no,refreshRoutinePanel:async()=>{window.log.refresh++},
   closePanel:()=>useStore.setState(s=>({workbench:{...s.workbench,activePanelId:null}})),
   selectSession:id=>{window.log.select.push(id);useStore.setState(current(id))},
   syncSession:async id=>{window.log.sync.push(id);useStore.setState(s=>({sessions:{...s.sessions,[id]:session(id)}}));return true},
   resumeFromHistory:async item=>{window.log.resume.push(item.id);useStore.setState(s=>({...current(item.id),sessions:{...s.sessions,[item.id]:session(item.id)}}))},
   openLatestRewindPanel:reason=>{window.log.rewind.push(reason);store.openLatestRewindPanel(reason)},
   restoreCheckpoint:async(id,mode,preview)=>{if(!preview)throw new Error('No changes allowed');window.log.preview.push(id);return {canRewind:false,mode,filesChanged:[]}},
   startSessionWithPrompt:()=>{throw Error('No tasks allowed')},
   sendMessage:()=>{throw Error('No messages allowed')},
   updateSettings:async()=>{throw Error('Do not save any settings')},
   openTerminalPanel:async()=>{window.mockDock.open++; useStore.setState(s=>({workbench:{...s.workbench,terminalDockOpen:true,mountedPanels:new Set([...s.workbench.mountedPanels,'terminal']),terminal:undefined,terminalBuffer:''}}))},
   closeTerminalPanel:()=>{window.mockDock.close++; useStore.setState(s=>({workbench:{...s.workbench,terminalDockOpen:false}}))},
   startTerminal:async()=>{window.mockDock.start++},
   sendTerminalInput:async()=>{window.mockDock.commands++;throw Error('Disallow all terminal input')},
   closeTerminal:async()=>{window.mockDock.stop++;throw Error('Disallow closing any terminal')}
 })
 root.render(<React.StrictMode><App key={++generation}/></React.StrictMode>)
}
window.plans=()=>useStore.setState(s=>({workbench:{...s.workbench,activePanelId:'routine',mountedPanels:new Set(['routine'])}}))
window.launch()

const host=document.createElement('div')
host.style.cssText='position:fixed;top:120px;left:370px;width:450px;z-index:9999;background:var(--bg)'
document.body.appendChild(host)
const extras=createRoot(host)
window.showExtra=(kind)=>{
  const root=kind==='tabs'?document.querySelector('.caogen-desktop-shell'):document.body
  if(host.parentElement!==root)root.appendChild(host)
  const zh=useStore.getState().settings.language==='zh'
  extras.render(kind==='modal'?<EGModal open title={zh?'对话框示例':'Dialog'} onClose={()=>window.showExtra('')}><p>{zh?'组件库样本':'Design system sample'}</p></EGModal>:kind==='tabs'?<BrowserTabStrip contextId="sample" onSnapshot={()=>{}}/>:null)
}
window.addFakeFiles=()=>{
 const input=document.querySelector('input[type=file]')
 const d=new DataTransfer()
 d.items.add(new File(['sample'],'sample.pdf',{type:'application/pdf'}))
 const canvas=document.createElement('canvas');canvas.width=26;canvas.height=26
 const ctx=canvas.getContext('2d');ctx.fillStyle='#cae7ea';ctx.fillRect(0,0,26,26)
 const bytes=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))
 d.items.add(new File([bytes],'sample.png',{type:'image/png'}))
 input.files=d.files
 input.dispatchEvent(new Event('change',{bubbles:true}))
}
