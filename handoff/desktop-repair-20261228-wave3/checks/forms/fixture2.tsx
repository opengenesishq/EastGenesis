import React, {useState} from "react"
import {createRoot} from "react-dom/client"
import "./src/renderer/src/design-system/design-tokens.css"
import "./src/renderer/src/styles.css"
import {useStore} from "./src/renderer/src/store"
import {WorkflowAcceptanceAuthoring,useWorkflowAcceptanceAuthoring} from "./src/renderer/src/components/WorkflowAcceptanceAuthoring"
import {WorkflowAcceptanceRow} from "./src/renderer/src/components/WorkflowAcceptanceRow"
import BrowserPreferences from "./src/renderer/src/components/settings/BrowserPreferences"
import DebugPanel from "./src/renderer/src/components/workbench/DebugPanel"
import PluginCatalogPanel from "./src/renderer/src/components/workbench/PluginCatalogPanel"
import RefactorPanel from "./src/renderer/src/components/workbench/RefactorPanel"
import ResearchSearchPanel from "./src/renderer/src/components/workbench/ResearchSearchPanel"
import {ArtifactRow,ZH,EN} from "./src/renderer/src/components/workbench/StudioResultPanel"
import BrowserPanel from "./src/renderer/src/components/workbench/BrowserPanel"
import WorkspaceBrowserPanel from "./src/renderer/src/components/workbench/WorkspaceBrowserPanel"
let rev=0
const store=useStore.getState()
const meta={id:'s',cwd:'C:/sample',status:'idle',title:'模拟任务'}
useStore.setState({sessions:{s:{meta}},activeId:'s',showNewSession:false})
const br={sessionId:'synthetic-browser',contextEpoch:'epoch',tabId:'tab',selectionRevision:1,navigationRevision:1,url:'about:blank',title:'demo',canGoBack:true,canGoForward:true}
const noop=()=>{}, asyncNoop=async()=>{}
let prefs={revision:1,preferences:{siteRules:[],defaultSiteAccess:'allow',recordHistory:false,retentionDays:7,askDownloadLocation:false,downloadDirectory:'D:/sample'}}
window.agentDesk=new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return
 if(name.startsWith('on'))return ()=>()=>{}
 return async (...args)=>{
  if(name==='getBrowserPreferences')return prefs
  if(name==='listBrowserHistory')return {items:[]}
  if(name==='listBrowserDownloads')return []
  if(name==='getPluginCatalog')return {sources:[],entries:[],preparations:[]}
  if(name==='openWorkspaceBrowser')return {ok:true,state:br}
  if(name==='setBrowserContextVisible'||name==='setBrowserBounds')return
  if(name==='searchAssistant')return {status:'succeeded',citations:[]}
  window.calls.push([name,...args])
  if(name==='navigateBrowser'||name==='browserGoBack'||name==='browserGoForward')return {ok:true,state:{...br,url:name==='navigateBrowser'?args[1]:br.url}}
  if(name==='saveBrowserPreferences'){prefs={revision:prefs.revision+1,preferences:args[0].preferences};return prefs}
  if(name==='saveWorkflowAcceptance')return {id:'a'}
  if(name==='createWorkflowEvidence'||name==='addPluginCatalogSource')return
  if(name==='authorizeAssistantSearch')return args[0]
  throw new Error('Unexpected mock '+name)
 }
}})
function Author(){
 const [selectedWorkItemId,setSelectedWorkItemId]=useState('task')
 const workItems=[{id:'task',projectId:'proj',title:'任务'}]
 const controller=useWorkflowAcceptanceAuthoring({workItems,selectedWorkItemId,setSelectedWorkItemId,onRefresh:asyncNoop})
 return <WorkflowAcceptanceAuthoring workItems={workItems} controller={controller}/>
}
const art={id:'artifact',digest:'sample',deliveryScope:'current',deliveryStatus:'ready',deliveryCategory:'report',version:1,title:'sample',kind:'report',locations:[],evidenceIds:[],acceptanceIds:[]}
const root=createRoot(document.getElementById('root'))
document.addEventListener('submit',e=>{window.submits.push([e.submitter.type,e.defaultPrevented])})
document.addEventListener('invalid',e=>{window.invalid.push(e.target.type)},true)
window.mount=(key,lang='zh')=>{
 useStore.setState({settings:{...store.settings,language:lang}})
 window.calls=[];window.submits=[];window.invalid=[]
 if(key==='embedded') useStore.setState({workbench:{...store.workbench,browserState:{...br,sessionId:'s'},activePanelId:'browser',browserUrlDraft:'https://stage.invalid',browserAnnotations:[]}})
 document.documentElement.dataset.theme=lang==='zh'?'light':'dark'
 const list={author:<Author/>,evidence:<WorkflowAcceptanceRow acceptance={{id:'ac',projectId:'p',criteria:[],revision:2,status:'pending'}} evidence={[]} artifact={art} onRefresh={asyncNoop}/>,
 prefs:<BrowserPreferences/>,debug:<DebugPanel/>,plugins:<PluginCatalogPanel/>,refactor:<RefactorPanel/>,research:<ResearchSearchPanel sessionId="s"/>,
 studio:<ArtifactRow language={lang} labels={lang==='zh'?ZH:EN} artifact={art} evidenceProjectId="proj" onAttachEvidence={async (...args)=>window.calls.push(['onAttach',...args])} onDrillEvidence={noop} onOpen={noop}/>,
 embedded:<BrowserPanel active/>,browser:<WorkspaceBrowserPanel active/>}
 root.render(<main key={++rev}>{list[key]}</main>)
}
