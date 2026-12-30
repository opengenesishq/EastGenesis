import React from 'react'
import {createRoot} from 'react-dom/client'
import {useStore} from './src/renderer/src/store'
import PermissionBar from './src/renderer/src/components/PermissionBar'
import Plan from './src/renderer/src/components/experience/TaskPlanWorkbench'
import RewindPanel from './src/renderer/src/components/RewindPanel'
import RoutineEditor from './src/renderer/src/components/RoutineEditor'
import ToolCallCard from './src/renderer/src/components/ToolCallCard'
import Showcase from './src/renderer/src/design-system/ComponentShowcase'
import {EGButton, EGModal, EGApproval, createEGApprovalRequests} from './src/renderer/src/design-system'

const root=createRoot(document.querySelector('#root'))
window.forbidden=[]
const noop=()=>{},empty=async()=>[]
const stop=()=>{window.forbidden.push('blocked action');throw Error('Actions unavailable in isolated QA')}
window.agentDesk=new Proxy({getPreparationPermission:async()=>({status:'revoked',allowedWriteTools:[]}),getTaskExecutionAuthority:async()=>({status:'legacy'}),listToolCapabilityGrants:empty,listSessionInputs:empty,listEngines:empty,listRoutineTemplates:empty,listProjectGoals:empty},{get:(obj,k)=>obj[k]??stop})
const request={requestId:'sample-A',toolUseId:'example',toolName:'review_example',input:{item:'示例'},toolGrantScope:'仅本地示例'}
const version={version:1,id:'v1',digest:'sha256:'+'a'.repeat(64),source:'user',objective:'核验交付清单',expectedArtifacts:['demo.txt'],dataEgress:['仅本地'],acceptanceCriteria:['内容完整'],estimatedCostUsd:0,riskLevel:'low',steps:[{id:'step-1',title:'核对交付清单',description:'核对',dependsOn:[],expectedArtifacts:['demo.txt'],dataEgress:['仅本地'],riskLevel:'low',estimatedCostUsd:0,acceptanceSpec:[]}],binding:{sessionId:'A'}}
const meta={id:'A',status:'idle',taskStrategy:'plan'}
let seq=0
window.mount=({mode,theme,density})=>{
 Object.assign(document.documentElement.dataset,{theme,density})
 useStore.setState(s=>({
   activeId:'A',sessions:{A:{meta,pendingPermissions:[request]}},settings:{...s.settings,language:'zh',theme,layout:{...s.settings.layout,chatDensity:density}},
   taskPlans:{A:{currentVersion:version,versions:[version],approvalStatus:'pending'}},taskPlanBusy:{},taskPlanErrors:{},refreshTaskPlan:empty,approveTaskPlan:stop,dispatchApprovedTaskPlan:stop,revokeTaskPlanApproval:stop,createTaskPlanVersion:stop,
   respondPermission:stop,openDiffPanel:stop,closeRewindPanel:noop,refreshProjectWorkspaces:empty,
   rewindPanel:{open:true,messageId:'sample',sourceText:''},restoreCheckpoint:async(id,m,preview)=>preview?{filesChanged:['demo.txt'],canRewind:true,mode:m,insertions:1,deletions:1}:stop()
 }))
 root.render(<main key={++seq} data-mode={mode} style={{height:'100vh',padding:mode==='sample'?26:0,overflow:'auto',background:'var(--bg)'}}>
 {mode==='chat'?<section className="modern-workbench" style={{padding:20,display:'block'}}>
  <div className={'chat chat-density-'+density} data-density={density} style={{display:'block',height:'auto'}}>
   <PermissionBar sessionId="A" requests={[request]}/>
   <div style={{padding:'18px 10px'}}><ToolCallCard block={{type:'tool_use',name:'Edit',id:'example',input:{file_path:'demo.txt',old_string:'旧内容',new_string:'新内容'}}} running={false}/></div>
  </div>
 </section>:mode==='plan'?<div className="modern-workbench" style={{display:'block',padding:24}}><div className="chat" style={{display:'block'}}><Plan sessionId="A" strategy="plan" running={false} compact/></div></div>:mode==='rewind'?<RewindPanel/>:mode==='routine'?<RoutineEditor onClose={noop}/>:mode==='sample'?<Showcase/>:
 <div className="reference" style={{display:'flex',padding:20,gap:10}}>{['approve','secondary','ghost','primary','danger'].map(v=><EGButton key={v} variant={v}>{v}</EGButton>)}</div>}
 </main>)
}

function ExampleModal({language,parentLanguage}) {
 const [open,setOpen]=React.useState(false)
 return <div lang={parentLanguage}>
  <EGButton id="open-modal" onClick={()=>setOpen(true)}>Open</EGButton>
  <EGModal open={open} title="Review" lang={language} onClose={()=>setOpen(false)}><p>Read only</p></EGModal>
 </div>
}
window.languageExample=({documentLang,language,parentLanguage})=>{
 document.documentElement.lang=documentLang
 root.render(<ExampleModal key={++seq} language={language} parentLanguage={parentLanguage}/>)
}
window.rawApproval=()=>{
 const common={requests:createEGApprovalRequests(),sessionId:'offline',status:'pending',objects:[],toolName:'review_example',onDiff:stop}
 const group=override=>[
  {id:'view-diff',label:'重复',onClick:stop},
  {id:'verify',label:'核对',onClick:stop},
  {id:'allow-limited',label:'限时允许',onClick:stop,variant:override?'primary':undefined},
  {id:'allow-now',label:'允许',onClick:stop,variant:override?'gold':undefined},
  {id:'reject',label:'拒绝',onClick:stop,variant:override?'danger':undefined}
 ]
 root.render(<div key={++seq} style={{padding:12}}>
   <EGApproval {...common} id="plain" requestId="default" decisions={group(false)}/>
   <EGApproval {...common} id="overridden" requestId="forced" decisions={group(true)}/>
 </div>)
}
