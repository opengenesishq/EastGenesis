import React from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/conversation-layout.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import {useStore} from './src/renderer/src/store'
import SettingsPage from './src/renderer/src/components/SettingsModal'
import DiffPanel from './src/renderer/src/components/workbench/DiffPanel'
import PermissionBar from './src/renderer/src/components/PermissionBar'
import FirstLaunchProviderOnboarding from './src/renderer/src/components/experience/FirstLaunchProviderOnboarding'
import {ROUTING_RULE_TRANSLATIONS} from './src/renderer/src/i18n/routingRuleTranslations'
const list=async()=>[], nop=()=>{}
const fakeRead={
 listProviderHealth:list, listToolCapabilityGrants:list, listNotificationConnectors:list, listHistory:list, listSessions:list, listEngines:list,
 getFeedbackAppInfo:async()=>({version:'dev',os:'Demo'}), listExternalEditors:async()=>[{id:'systemText',name:'System',available:true},{id:'vscode',name:'VS Code',available:false}],
 getRoutingRuleSet:async()=>({mode:'v1_active',expectedRevision:1,diagnostics:[],ruleSet:{schemaVersion:1,revision:1,rules:[{
  id:'demo',name:'Demo',version:1,source:{kind:'user'},enabled:true,priority:1,scope:{kind:'global'},when:{},selection:{kind:'global_auto'},strategy:'balanced',failure:{kind:'pause'}
 }],retiredIdentities:[]}}),
 previewRoutingRuleSet:async input=>{
  window.mock.preview.push(input)
  return {status:'ready',initialTarget:{providerId:'example',model:'whisper'},matchedRules:[{id:'demo',source:{kind:'user'}}],
   effectivePolicy:{selection:{kind:'global_auto'},strategy:'balanced',failure:{kind:'pause'}},
   explanation:{taskKinds:['coding','documentation'],selectionReason:'通过本次约束检查的 1 个模型，按“均衡”排序后选择此目标。',warnings:['所有可用模型均超过软预算，保留自动选择。'],
    candidates:[{target:{providerId:'example',model:'whisper'},selected:true,pricingBasis:'declared',acceptanceSamples:2,
     reasons:['能力 90.0','质量 87.0（可靠性 0.95）','速度 72.4（延迟档 fast）','健康 100.0','成本 95.0（估算 $0.0004）','验收质量 0.85（2 个终态样本）','历史延迟 EMA 125ms']}]},
   diagnostics:[{code:'TARGET_UNAVAILABLE',path:'$.rules[0]',severity:'warning',message:'目标不可用：Example / Mock'}],allowedAlternatives:[{providerId:'example',model:'extra'}],
   excludedTargets:[{target:{providerId:'offline',model:'alt'},diagnostics:[{code:'TARGET_UNAVAILABLE',path:'$.selection',message:'目标不可用'}]}]}
 },
 saveRoutingRuleSet:async input=>{window.mock.saved.push(input);return {status:'conflict',current:await fakeRead.getRoutingRuleSet(),diagnostics:[]}},
 getBrowserPreferences:async()=>({revision:1,preferences:{
  recordHistory:false,retentionDays:30,askDownloadLocation:true,downloadDirectory:'Downloads',
  defaultSiteAccess:'allow',siteRules:[{origin:'https://example.invalid',access:'block',downloads:'inherit'}]
 }}),
 listBrowserHistory:async()=>({items:[]}), listBrowserDownloads:list, onBrowserManagementEvent:()=>nop,
 inspectLocalRuntimes:async()=>({bundledDocuments:true,runtimes:[]}),inspectWsl:async()=>({platform:'win32',distributions:[{name:'Demo',version:2,state:'Stopped'}]}),
 getDataRetentionAuthority:async()=>({revision:1,policy:{projectMinimumRetentionMs:0,sessionMinimumRetentionMs:0,subjectOverrides:[]},legalHolds:[]}),
 getDataRetentionPendingDeletions:async()=>({items:[],generatedAt:1735251600000}),
 setDesktopShortcutCapture:async active=>{window.capture.push(!!active)}
}
window.disallowed=[]
window.capture=[]
window.mock={preview:[],saved:[],hunks:[],confirm:[],commits:[]}
window.confirm=text=>{window.mock.confirm.push(text);return !!window.allowMockDiscard}
window.dictionary=ROUTING_RULE_TRANSLATIONS
window.agentDesk=new Proxy(fakeRead,{get(target,name){
 if(name in target)return target[name]
 return ()=>{window.disallowed.push(name);throw Error('Unexpected IPC '+String(name))}
}})
const defaults=structuredClone(useStore.getState().settings)
const root=createRoot(document.getElementById('root'))
let rev=0
window.renderDemo=({tab='general',theme='dark',lang='zh',density='comfortable',notify=true,surface='settings',binding,platform='Win32'})=>{
 flushSync(()=>root.render(null))
 Object.defineProperty(navigator,'platform',{configurable:true,value:platform})
 document.documentElement.lang=lang
 Object.assign(document.documentElement.dataset,{theme,density})
 const settings={...defaults,theme,language:lang,layout:{...defaults.layout,chatDensity:density},desktopShortcuts:{sendMessage:binding,submitMultiline:binding},
  notificationsEnabled:notify,defaultTaskStrategy:'plan',preventDisplaySleep:false,autoSkillLearningEnabled:false,
  suggestedPrompts:{examples:true,contextual:true},
  notificationPreferences:{completion:'background',failures:false,approvals:true,sound:false},
  terminalPreferences:{fontSize:12,scrollback:5000,cursorBlink:true},
  voiceInput:{providerId:'example',model:'whisper',language:'en'},
  workspaceBehavior:{fileTabsPosition:'top',externalEditor:'systemText'},wsl:{mode:'wsl',distribution:'Demo'}}
 const sampleFile={oldPath:'sample.ts',newPath:'sample.ts',status:'modified',hunks:[{header:'@@ -1 +1 @@',patch:'mock only',lines:[{type:'add',text:'Sample'}]}]}
 const gitStatus={branch:'demo',staged:1,unstaged:1,untracked:0,files:[{path:'sample.ts',staged:true,unstaged:true,kind:'modified'}]}
 const permission={toolName:'Read',requestId:'q',input:{file:'sample.ts'},toolGrantScope:'sample.ts',capabilities:['read']}
 useStore.setState({settings,settingsTab:tab,providersLoaded:true,order:[],activeId:null,
  workbench:{...useStore.getState().workbench,diff:{ok:true,files:[sampleFile]},gitStatus},refreshGitStatus:async()=>{},refreshDiffPanel:async()=>{},
  discardWorkspaceHunk:async(...args)=>{window.mock.hunks.push(args)},commitGit:async message=>{window.mock.commits.push(message);return {ok:true}},
  providers:surface==='onboarding'?[]:[{id:'example',name:'Example',models:['whisper','extra'],engine:'openai',ready:true}],
  updateSettings:()=>{window.disallowed.push('updateSettings');throw Error('No settings writes')},settingsContext:undefined})
 flushSync(()=>root.render(<div className="app">{surface==='diff'||surface==='permission'?
   <main className="main"><div className="workbench modern-workbench" data-workbench-side-page={surface==='diff'||undefined}>
     <div className="workbench-main-row">
       <section className="workbench-pane workbench-primary"><section className="workbench-chat">
         <div className="chat">{surface==='permission'&&<PermissionBar sessionId="demo" requests={[permission]}/>}</div>
       </section></section>
       {surface==='diff'&&<section className="workbench-pane workbench-side"><div id="workbench-panel" className="workbench-side-content">
         <div className="workbench-panel"><DiffPanel/></div>
       </div></section>}
     </div>
   </div></main>:
   surface==='onboarding'?<FirstLaunchProviderOnboarding/>:<SettingsPage key={++rev}/>}</div>))
}
window.setLanguage=language=>useStore.setState(s=>({settings:{...s.settings,language}}))

