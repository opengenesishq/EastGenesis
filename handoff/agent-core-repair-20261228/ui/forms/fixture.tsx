import React from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import {useStore} from './src/renderer/src/store'
import SettingsPage from './src/renderer/src/components/SettingsModal'
import FirstLaunchProviderOnboarding from './src/renderer/src/components/experience/FirstLaunchProviderOnboarding'
import WorktreePanel from './src/renderer/src/components/workbench/WorktreePanel'
const empty=async()=>[]
const defaults=structuredClone(useStore.getState().settings)
const sample={id:'demo',name:'Demo provider',engine:'openai',openaiProtocol:'chat',baseUrl:'http://localhost:8000/v1',
 models:['demo'],hasToken:false,ready:true,authMode:'none',keyCount:0,apiKeys:[]}
const backup={id:'fixture',createdAt:1699950000000,providerName:'Demo backup',providerCount:2,reason:'import',action:'create'}
const treeRecord=id=>({sessionId:id,worktreePath:'demo-worktree-'+id,repoRoot:'example-project-'+id,sourceCwd:'example-project-'+id,
  baseSha:'fixture-base',headSha:'fixture-'+id,branch:'test/feature-'+id,state:'active'})
const ops=window.ops={unexpected:[],writes:[],prompts:[],removed:[],closes:[],usageCalls:0,modelFetch:0,prices:0,balanceReads:0,treeActions:[],billingActions:[],revoke:[],backups:[]}
window.originalConfirm=window.confirm.bind(window)
window.confirm=(text)=>{ops.prompts.push(text);if(window.switchDuringConfirm)useStore.setState({activeId:'elsewhere'});return window.browserConfirm?window.originalConfirm(text):!!window.yes}
window.changeTarget=()=>useStore.setState({providers:[{...sample,name:'Changed provider'}]})
window.switchTree=id=>useStore.setState({activeId:id})
window.worktreeState=()=>{const {workbench:w,activeId:id}=useStore.getState();return {active:id,record:w.worktree?.record?.sessionId,
   loading:w.worktreeLoading,inspecting:w.worktreeMergeInspecting,applying:w.worktreeApplying,check:w.worktreeApplyCheck,summary:w.worktreeMergeSummary?.worktreePath,err:w.worktreeError}}
window.treeCall=(name,...args)=>useStore.getState()[name](...args)
window.agentDesk=new Proxy({
  listProviderHealth:empty,listToolCapabilityGrants:empty,listMediaProviders:empty,listProviders:async()=>[sample],
  listProviderAuthorizationAccounts:async()=>window.withAuth?[{id:'account1',label:'Demo account',policy:{enabled:true,priority:20,minimumQuotaRemainingPercent:10}}]:[],listProviderProfiles:empty,
  queryProviderAuthorizationQuota:async()=>({status:'ready',tiers:[]}),
  revokeProviderAuthorization:async id=>{ops.revoke.push(id);return {...sample,authorization:{status:'revoked'}}},
  listProviderNativeImportBackups:async()=>window.withBackups?[backup]:[],listProviderProfileBackups:async()=>window.withBackups?[backup]:[],
  previewProviderProfileBackup:async()=>({previewId:'demo',backup,items:[],createCount:1,updateCount:0,deleteCount:0,unchangedCount:0}),
  applyProviderProfileBackupPreview:async()=>{ops.backups.push('profile-rollback');return {providers:[sample]}},
  deleteProviderProfileBackup:async()=>{ops.backups.push('profile-delete')},
  rollbackProviderNativeImportBackup:async()=>{ops.backups.push('native-rollback')},
  getProviderProfileSyncStatus:async()=>({configured:false,relation:'not_configured'}),
  getProviderProfileWebDavConfig:async()=>({configured:false,autoSyncEnabled:false,autoPullEnabled:false,autoSyncIntervalMinutes:60}),
  getProviderProfileS3Config:async()=>({configured:false,autoSyncEnabled:false,autoPullEnabled:false,autoSyncIntervalMinutes:60}),
  inspectProviderBalance:async id=>{if(window.inspectError)throw Error('Mock inspect failed')
    if(window.delayInspect)await new Promise(resolve=>window.finishInspect=resolve)
    return {providerId:id,supported:!!window.enableBalance}},
  queryProviderBalance:async id=>{ops.balanceReads++;if(window.balanceError)throw Error('Mock issue')
    const result={providerId:id,status:window.balanceStatus||'ready',items:window.balanceItems||[]}
    if(window.delayBalance)await new Promise(resolve=>window.finishBalance=resolve);return result},
  queryProviderUsage:async query=>{ops.usageCalls++;if(window.failUsage)throw Error('Mock usage unavailable')
    const result=window.usage
    if(window.delayUsage)await new Promise(resolve=>(window.heldUsage??=[]).push(resolve));return result},
  reconcileProviderBilling:async id=>window.billing||[],
  inspectProviderBillingQuery:async id=>({providerId:id,supported:false}),
  saveProviderBillingStatement:async input=>{ops.billingActions.push(['save',input.providerId,input.billedCostUsd]);if(window.billingError)throw Error('mock')},
  removeProviderBillingStatement:async(id,bill)=>{ops.billingActions.push(['remove',id,bill])},
  getWorktreeSummary:async id=>{
    if(window.holdTree===id)await new Promise(resolve=>window.finishTree=resolve)
    return {ok:true,isolated:true,record:treeRecord(window.wrongOwner?'different-owner':id),changedFiles:2}},
  inspectWorktreeMerge:async id=>{if(window.holdReview===id)await new Promise(resolve=>window.finishReview=resolve)
    return {ok:true,...treeRecord(window.wrongTarget?'different-owner':id),conflictRisk:'low',insertions:1,deletions:1,changedFiles:2}},
  createWorktreeMergePatch:async id=>({ok:true,...treeRecord(window.wrongTarget?'different-owner':id),patchText:'demo-patch',...(window.mismatch?{headSha:'fixture-other'}:{})}),
  checkWorktreeApply:async id=>({ok:true,canApply:!window.blocked,...(window.blocked?{error:'Fixture conflict'}:{})}),
  applyWorktreePatch:async id=>{ops.treeActions.push(['apply',id]);if(window.holdApply)await new Promise(resolve=>window.finishApply=resolve)
    return {ok:true,applied:true,changedFiles:2}},
  removeWorktree:async(id,opts)=>{ops.treeActions.push(['remove',id,opts]);if(window.removeTreeError)throw Error('Mock removal issue');return {ok:true}},
  listWorktreeMergeReceipts:empty,
  fetchProviderPricingCatalog:()=>{ops.prices++;return new Promise(r=>window.finishCatalog=()=>r({matched:[],fetchedAt:1700000000}))},
  fetchProviderModels:()=>{ops.modelFetch++;return new Promise(r=>window.finishModels=()=>r({ok:true,models:['network-demo'],baseUrl:'http://localhost:8000/v1',cacheKey:'mock'}))},
  setDesktopShortcutCapture:async()=>{},
  listExternalEditors:empty,
  inspectLocalRuntimes:async()=>({runtimes:[]}),
  inspectWsl:async()=>({platform:'win32',distributions:[]}),
  listHistory:empty,listSessions:empty,listEngines:empty
},{get(target,k){if(k in target)return target[k];return ()=>{ops.unexpected.push(String(k));throw Error('Unexpected call '+String(k))}}})
const root=createRoot(document.getElementById('root'))
const record=async (value,updateId)=>{
 const data=typeof value==='object'?value:{}
 ops.writes.push({name:data.name,models:data.models,budget:data.budgetUsd,updateId,
   hasBody:!!data.advancedConfig?.request?.body,hasDraft:!!data.advancedConfig?.metadata?.draft,hasInput:!!data.token})
 if(window.writeFails)throw Error('Simulated save failed')
 if(window.delayWrite)await new Promise(resolve=>window.finishWrite=resolve)
 return {...sample,name:data.name||sample.name,models:data.models||sample.models}
}
window.render=({surface='onboarding',lang='en',theme='dark',density='comfortable',usage,editing='new'})=>{
 flushSync(()=>root.render(null))
 window.yes=false;window.browserConfirm=false;window.wrongOwner=false;window.wrongTarget=false
 window.usage=usage
 window.writeFails=false;window.delayWrite=false
 window.delayRemove=false;window.removeFails=false
 window.switchDuringConfirm=false;window.blocked=false;window.mismatch=false;window.removeTreeError=false
 window.holdTree=null;window.holdReview=null;window.holdApply=false
 window.withAuth=surface==='auth';window.withBackups=surface==='backups'
 document.documentElement.lang=lang
 Object.assign(document.documentElement.dataset,{theme,density})
 const settings={...defaults,theme,language:lang,layout:{...defaults.layout,chatDensity:density},defaultProviderId:'other',defaultModel:'auto'}
 const settingsTab=surface==='usage'?'usage':'providers'
 const providers=surface==='list'||surface==='backups'?[sample]:surface==='usage'?[sample,{...sample,id:'other',name:'Another connection'}]:
  surface==='edit'?[{...sample,hasToken:true,keyCount:3,ready:false,authMode:'api-key'}]:
  surface==='auth'?[{...sample,ready:false,authorization:{method:'oauth',provider:'xai-oauth',accountId:'account1',status:'authorized'}}]:[]
 useStore.setState({settings,settingsTab,providersLoaded:true,providers,order:[],activeId:surface==='tree'?'A':null,
  sessions:surface==='tree'?Object.fromEntries(['A','B','elsewhere'].map(id=>[id,{meta:{id,isolated:true,cwd:'demo-worktree-'+id}}])):{},
  refreshProviders:async()=>{},createProvider:record,updateProvider:async(id,data)=>record(data,id),deleteProvider:async id=>{
    ops.removed.push(id);if(window.removeFails)throw Error('Simulated removal failed')
    if(window.delayRemove)await new Promise(resolve=>window.finishRemove=resolve)
    useStore.setState({providers:[]})},
  setShowSettings:show=>ops.closes.push(show),updateSettings:async()=>{ops.unexpected.push('settings-write')},
  settingsContext:['settings','edit','auth'].includes(surface)?'welcome-provider-recovery':undefined,
  workbench:{...useStore.getState().workbench,worktree:undefined,worktreeApplyCheck:undefined}})
 flushSync(()=>root.render(<div className="app">{surface==='onboarding'?<FirstLaunchProviderOnboarding/>:surface==='tree'?
    <div className="workbench-panel"><WorktreePanel/></div>:<SettingsPage/>}</div>))
}
window.lang=language=>useStore.setState(s=>({settings:{...s.settings,language}}))
