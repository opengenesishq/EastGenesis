import React from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import {useStore} from './src/renderer/src/store'
import SettingsPage from './src/renderer/src/components/SettingsModal'
const list=async()=>[], nop=()=>{}
const fakeRead={
 listProviderHealth:list, listToolCapabilityGrants:list, listNotificationConnectors:list, listHistory:list, listSessions:list, listEngines:list,
 getFeedbackAppInfo:async()=>({version:'dev',os:'Demo'}), listExternalEditors:async()=>[{id:'systemText',name:'System',available:true},{id:'vscode',name:'VS Code',available:false}],
 getRoutingRuleSet:async()=>({mode:'v1_active',expectedRevision:1,diagnostics:[],ruleSet:{schemaVersion:1,revision:1,rules:[{
  id:'demo',name:'示例规则',version:1,source:'draft',enabled:true,priority:1,scope:{kind:'global'},when:{},selection:{kind:'global_auto'},strategy:'balanced',failure:{kind:'pause'}
 }]}}),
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
window.agentDesk=new Proxy(fakeRead,{get(target,name){
 if(name in target)return target[name]
 return ()=>{window.disallowed.push(name);throw Error('Unexpected IPC '+String(name))}
}})
const defaults=structuredClone(useStore.getState().settings)
const root=createRoot(document.getElementById('root'))
let rev=0
window.renderDemo=({tab='general',theme='dark',lang='zh',density='comfortable',notify=true})=>{
 flushSync(()=>root.render(null))
 document.documentElement.lang=lang
 Object.assign(document.documentElement.dataset,{theme,density})
 const settings={...defaults,theme,language:lang,layout:{...defaults.layout,chatDensity:density},
  notificationsEnabled:notify,defaultTaskStrategy:'plan',preventDisplaySleep:false,autoSkillLearningEnabled:false,
  suggestedPrompts:{examples:true,contextual:true},
  notificationPreferences:{completion:'background',failures:false,approvals:true,sound:false},
  terminalPreferences:{fontSize:12,scrollback:5000,cursorBlink:true},
  voiceInput:{providerId:'example',model:'whisper',language:'en'},
  workspaceBehavior:{fileTabsPosition:'top',externalEditor:'systemText'},wsl:{mode:'wsl',distribution:'Demo'}}
 useStore.setState({settings,settingsTab:tab,providers:[{id:'example',name:'Example',models:['whisper'],engine:'openai',ready:true}],
  updateSettings:()=>{window.disallowed.push('updateSettings');throw Error('No settings writes')},settingsContext:undefined})
 flushSync(()=>root.render(<div className="app"><SettingsPage key={++rev}/></div>))
}

