import React,{useState} from "react"
import {createRoot} from "react-dom/client"
import "./src/renderer/src/design-system/design-tokens.css"
import "./src/renderer/src/styles.css"
import MemoryPanel from "./src/renderer/src/components/MemoryPanel"
import KnowledgePanel from "./src/renderer/src/components/knowledge/KnowledgePanel"
import Sources from "./src/renderer/src/components/source-panel/TaskSourcesPanel"
import RoutineEditor from "./src/renderer/src/components/RoutineEditor"
import RoutinePanel from "./src/renderer/src/components/workbench/RoutinePanel"
import {useStore} from "./src/renderer/src/store"
const long="long-sample-filename-".repeat(6)
const source={kind:"attachment",title:long,id:"a",provenance:"message_attachment"}
const pref={useSharedMemory:true,contributeSharedMemory:false}
const entry={id:"local",title:"任务笔记",body:long,source:"manual",sessionId:"s",updatedAt:"2026-12-28"}
const now=Date.now()
const calls=window.calls=[]
const marked=window.pressed=[]
const snapshot=[{run:{id:"r1",routineName:"收件箱里的检查任务",status:"succeeded",startedAt:now,resultText:long,projectCwd:long},unread:true,sourceVersion:1}]
window.agentDesk=new Proxy({}, {get(_,name){
 if(typeof name!=="string"||name==="then")return undefined
 if(name.startsWith("on"))return ()=>()=>{}
 return async (...args)=>{
  calls.push([name,JSON.stringify(args)])
  if(name==="readTaskMemoryPreferences")return {effective:pref,defaults:pref,overrides:{}}
  if(name==="readProjectMemory")return {entries:[{...entry,id:"shared",version:2,reason:"",kind:"note"}],drafts:[{...entry,id:"draft",kind:"note"}]}
  if(name==="listLayeredMemories")return [entry]
  if(name==="listLearning")return {records:[{id:"L",status:"draft",scope:"project",confidence:0.75,payload:{...entry,type:"memory"},diff:{summary:"新增",changedFields:["title"]},version:1,kind:"memory",source:"manual"}]}
  if(name==="readMemoryRetention")return {revision:3,settings:["working","project","user"].map(layer=>({layer,available:true,days:null}))}
  if(name==="previewMemoryRetention")return {...args[1],digest:"test",layeredCount:2,projectCount:1}
  if(name==="listTaskSources")return {collectionId:"c",items:[source],memory:{project:true},warnings:[]}
  if(name==="readTaskSource")return {item:source}
  if(name==="knowledgeAsk")return {accepted:true,hitCount:1,sources:[{docId:"test",title:long}]}
  if(name==="listRoutineInbox")return {items:snapshot,page:1,total:1,pageSize:10,unreadCount:1,projects:[{id:"p",label:long}],snapshotId:"mock"}
  if(name==="listRoutineTemplates")return [{id:"t",name:"模拟例程",frequency:"0 9 * * *",content:"模拟简报",permissionMode:"default"}]
  if(name==="listEngines"||name==="listProjectGoals")return []
  throw new Error("Unexpected call "+name)
 }
}})
const store=useStore.getState()
const meta={id:"s",cwd:"X:/demo",status:"active",title:"离线原任务"}
useStore.setState({sessions:{s:{meta}},activeId:"s",showNewSession:false,workbench:{...store.workbench,activePanelId:"sources"},projectWorkspaces:[],refreshProjectWorkspaces:async()=>{}})
const reactRoot=createRoot(document.getElementById("root"))
const noop=()=>{}
function Plans(){
 const [enabled,setEnabled]=useState(true)
 const item={id:"1",name:"工作日早报",projectCwd:long,projectId:"p",enabled,schedule:"0 9 * * 1-5",timeZone:"Asia/Shanghai",nextRunAt:now+1440000}
 return <RoutinePanel routines={[item,{...item,id:"2",name:"暂停的任务",enabled:false,lastError:long}]} onSelectRoutine={()=>marked.push("selected")} onAddRoutine={noop} onSelectAllRoutines={noop} onToggleRoutine={(r,v)=>{marked.push(v);setEnabled(v)}} onDeleteRoutine={noop} onRunRoutine={()=>marked.push("run")} onEditRoutine={noop} onRefresh={noop} onClose={noop}/>
}
window.mount=(key,lang="zh",theme="light")=>{
 useStore.setState({settings:{...store.settings,language:lang}})
 document.documentElement.dataset.theme=theme
 const active=key==="memory"?<MemoryPanel sessionId="s" onClose={noop}/>:key==="knowledge"?<KnowledgePanel sessionId="s" active/>:key==="sources"?<Sources sessionId="s" active/>:key==="plans"?<Plans/>:<RoutineEditor onClose={noop}/>
 reactRoot.render(<div key={key+"-"+lang} style={{height:"100%",width:"100%"}}>{active}</div>)
}
