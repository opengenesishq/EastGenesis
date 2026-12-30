import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import {useStore} from './src/renderer/src/store'
import TaskPlanWorkbench from './src/renderer/src/components/experience/TaskPlanWorkbench'
import GoalContinuationPanel from './src/renderer/src/components/workbench/GoalContinuationPanel'
import TaskGoalBar from './src/renderer/src/components/workbench/TaskGoalBar'
import AssistantStartNotice from './src/renderer/src/components/experience/AssistantStartNotice'
import {ModelAttemptRecoveryPanel} from './src/renderer/src/components/ModelAttemptRecoveryPanel'
import {TaskDagFinalizationRecoveryPanel} from './src/renderer/src/components/TaskDagFinalizationRecoveryPanel'
import TaskEffectRecoveryPanel from './src/renderer/src/components/TaskEffectRecoveryPanel'
import TaskExecutionPanel from './src/renderer/src/components/workbench/TaskExecutionPanel'
import {TaskRecoveryItem} from './src/renderer/src/components/TaskRecoveryItem'
import PersonalTaskRecoveryPanel from './src/renderer/src/components/experience/PersonalTaskRecoveryPanel'
import {ProviderRecoveryExhaustedMessage} from './src/renderer/src/components/experience/RoutingMessage'
import TaskRequirementRevision from './src/renderer/src/components/experience/TaskRequirementRevision'
const sampleStorage=JSON.stringify({schemaVersion:1,activeRequestId:'mock-replay',pending:[{clientRequestId:'mock-replay',createdAt:1000,input:{text:'仅查询模拟回执'}}]})
window.localStorage.getItem=k=>k==='fixture.pending'?sampleStorage:null
const root=createRoot(document.querySelector('#root'))
const goal={id:'G',projectId:'P',status:'planned',revision:2,objective:'准备本周交付材料和测试结果',budget:{amount:25,currency:'USD'},contract:{successCriteria:['对齐文档'],constraints:['不对外发送'],acceptance:[]}}
const active={id:'S',taskStrategy:'plan',status:'idle'}
const linked={...active,workspaceId:'P',workItemId:'W',goalId:'G'}
const noop=()=>{},empty=async()=>[]
window.fixtureEvents=[]
window.unexpected=[]
const blocked=(...args)=>{window.unexpected.push('unexpected callback');throw Error('mutations prohibited')}
window.agentDesk=new Proxy({
 getPreparationPermission:async()=>({status:'revoked',allowedWriteTools:[]}),
 getTaskExecutionAuthority:async()=>({status:'legacy'}),
 listToolCapabilityGrants:empty,listSessionInputs:empty,
 getProjectWorkItem:async()=>({id:'W',goalId:'G',projectId:'P',revision:1,acceptanceSpec:[]}),
 listSessions:async()=>[active],getTranscript:empty,
 getPersonalTaskSubmission:async id=>{window.fixtureEvents.push({name:'query',id});return null},
 onSessionEvent:()=>noop,getProjectGoal:async()=>goal,listRoutines:empty,
 getTaskBudget:async()=>({state:'ready',remainingState:'known',remainingUsd:25,recordedSpentUsd:0}),
 getTaskEffectRecovery:async(sessionId)=>({sessionId,snapshots:[{snapshotId:'snapshot',runId:'run',taskId:'task',canResolve:false,
 effects:[{id:'eff',runId:'run',sessionId,status:'waiting_reconciliation',toolName:'review_example',revision:1,target:{kind:'file_content',relativePath:'example.md'},targetDigest:'example-digest',evidence:[]}]}]})
},{get:(obj,key)=>obj[key]??((...args)=>{ window.unexpected.push(String(key));throw Error('Offline fixture disallows '+String(key)) })})
const steps=['核对输入','汇总差异','整理结果'].map((title,i)=>({id:'step-'+(i+1),title,description:'检查本地示例文本',dependsOn:i===2?['step-1','step-2']:[],expectedArtifacts:['说明.md'],dataEgress:['禁止对外发送'],riskLevel:i===0?'high':'low',estimatedCostUsd:i===1?0:0.02,role:i===0?'reviewer':undefined,executionRole:'reader',acceptanceSpec:[{criterion:'内容齐全'}]}))
const current={version:3,id:'v3',digest:'sha256:'+'a'.repeat(64),source:'user',objective:'独立核验计划和交付说明',expectedArtifacts:['说明.md'],dataEgress:['仅本地'],acceptanceCriteria:['内容完整','导出正常'],estimatedCostUsd:1,riskLevel:'high',steps,binding:{sessionId:'S'}}
let key=0
window.mount=({mode,language='zh',theme='dark'})=>{
 const version=mode==='empty'?undefined:current
 const state={currentVersion:version,versions:version?[version]:[],approvalStatus:mode==='approved'?'approved':version?'pending':'not_created'}
 const taskPlan={...active,taskStrategy:mode==='readonly'?'view':'plan'}
 const meta=mode==='goal'||mode==='revision'?linked:taskPlan
 document.documentElement.dataset.theme=theme
 useStore.setState(s=>({
   activeId:'S',sessions:{S:{meta,pendingPermissions:[]}},taskPlans:{S:state},taskPlanBusy:{S:mode==='busy'},taskPlanErrors:{},settings:{...s.settings,language},
   refreshTaskPlan:async()=>{},createTaskPlanVersion:async(session,draft)=>{window.fixtureEvents.push({name:'local-draft',session,draft})},
   approveTaskPlan:blocked,dispatchApprovedTaskPlan:blocked,revokeTaskPlanApproval:blocked,
   openPanel:noop,providersLoaded:true,setShowSettings:(...args)=>window.fixtureEvents.push({name:"settings",args})
 }))
 root.render(<main key={++key} data-case={mode} className="modern-workbench" style={{width:'100%',minWidth:0,padding:8,display:'block',height:'100%',overflow:'auto'}}>
 {mode==='execution'?<TaskExecutionPanel sessionId="S" />:mode==='revision'?<TaskRequirementRevision sessionId="S" onClose={()=>window.fixtureEvents.push({name:"closed"})} />:
 mode==='unresolved'?<>
    <ProviderRecoveryExhaustedMessage item={{kind:'provider-recovery-exhausted',providerName:'Local example',model:'Demo',reason:'离线示例'}}/>
    <PersonalTaskRecoveryPanel storageKey="fixture.pending" />
    <TaskRecoveryItem snapshot={{id:'snapshot',sessionId:'S',meta:active,title:'外部操作待核对',reason:'模拟中断',updatedAt:1000,dagExecutions:[],execution:{lastSeq:0,status:'idle'},transcript:[]}} modelAttemptBlocked busyId={null} onRecover={blocked} onRemove={blocked} onResolveEffect={blocked} onResolveFinalization={blocked}/>
 </>:mode==='goal'?<><TaskGoalBar meta={meta}/><GoalContinuationPanel meta={meta}/></>:mode==='recovery'?<>
  <AssistantStartNotice busy={false} computeReason={null} error="选择工作区后重试" recoveryKind="workspace" onChooseWorkspace={()=>window.fixtureEvents.push({name:'choose'})} onOpenSettings={blocked} onRetry={blocked}/>
  <ModelAttemptRecoveryPanel snapshots={[]} reconciliations={[{sessionId:'S',runId:'R',requestId:'sample',attempt:{id:'example',providerId:'local',revision:1,model:'Demo',routeReason:'sample',startedAt:0}}]} busyId={null} setBusyId={blocked}/>
  <TaskDagFinalizationRecoveryPanel disabled finalization={{phase:'waiting_reconciliation',executionId:'review',error:'验收命令待用户核对'}} onResolve={blocked}/>
  <TaskEffectRecoveryPanel sessionId="S" />
 </>:<TaskPlanWorkbench sessionId="S" compact={mode==='compact'||mode==='approved'} strategy={taskPlan.taskStrategy} running={mode==='running'} />}
 </main>)
}
