import { createRoot } from 'react-dom/client'
import React from 'react'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import WorkbenchRoot from './src/renderer/src/components/workbench/WorkbenchRoot'
import { useFirstTaskOnboardingLifecycle, FIRST_TASK_ONBOARDING_STORAGE_KEY, readFirstTaskOnboardingRecord } from './src/renderer/src/components/experience/first-task-onboarding'
import { useStore } from 'panelStore'
window.state = useStore
window.setStep = status => useStore.setState({ sessions: { test: { meta: { status, id: 'test', title: '我的任务' } } } })
window.example = { state:'ready', scope:{sessionId:'test',level:'conversation'}, workspace:{name:"Personal Workspace"},goal:{id:"g",title:"写一段读书会通知，仅返回文字。",objective:"保留原请求。"},workItems:[{id:"w",status:"done",title:"写一段读书会通知，仅返回文字。",description:"这段信息用于检查窄屏详情内容的独立滚动和任务标题换行。".repeat(3)}],runs:[{id:'run-v1',status:'completed'}], artifacts:[], evidence:[],acceptances:[],tests:[],risks:[],openItems:[],approvals:[], timeline:[], cost: {coverage:'unavailable'},summary:{ runs:1,artifacts:0,currentArtifacts:0,readyArtifacts:0,attentionArtifacts:0,evidence:0,acceptances:0,tests:0,passedAcceptances:0},verification:{ resultDigest:'q'.repeat(64), aggregateDigest:'q'.repeat(64)}}
const title=window.example.goal.title
Object.assign(window.example.goal,{objective:title,status:'running',riskLevel:'medium'})
Object.assign(window.example.workItems[0],{description:title, status:'running'})
window.example.openItems=[{id:'o1',refId:'w',refType:'work_item',title,kind:'open_item',status:'running',severity:'info'}]
window.example.risks=[{id:'r1',refId:'g',refType:'goal',title:'Goal 风险级别：medium',kind:'risk',status:'running',severity:'warning'}]
window.example.cost={knownUsd:0.0001,coverage:'complete'}
window.example.verification.canonicalAggregateVerified=true
window.agentDesk={
 checkStudioResultFiles: async()=>{throw Error('example file check error')},
 saveStudioResultSnapshot: async()=>{throw Error('example export error')},

 getStudioResultSnapshot: async()=>window.example,
 queryStudioAuditTimeline:async()=>({state:'ready',items:[],integrity:{projectAggregate:'verified'},hasMore:false}),
 onSessionEvent:()=>()=>{},
 onBrowserEvent:()=>()=>{}
}
localStorage.setItem(FIRST_TASK_ONBOARDING_STORAGE_KEY,JSON.stringify({schemaVersion:1,candidateSessionId:'test',artifactLocationIds:[]}))
window.record = readFirstTaskOnboardingRecord
function App() {
 useFirstTaskOnboardingLifecycle()
 return <>
   <div id="workbench-layout-controls-slot" style={{height:52,marginLeft:'auto',display:'flex',alignItems:'center'}}/>
   <WorkbenchRoot/>
 </>
}
createRoot(document.getElementById('app')).render(<React.StrictMode><App/></React.StrictMode>)

