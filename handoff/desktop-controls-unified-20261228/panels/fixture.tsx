import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { useStore } from 'fixtureState'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import './src/renderer/src/components/workbench/developer-panel.css'
import FilePanel from './src/renderer/src/components/workbench/FilePanel'
import DiffPanel from './src/renderer/src/components/workbench/DiffPanel'
import PreviewPanel from './src/renderer/src/components/workbench/PreviewPanel'
import RefactorPanel from './src/renderer/src/components/workbench/RefactorPanel'
import WorktreePanel from './src/renderer/src/components/workbench/WorktreePanel'
import DebugPanel from './src/renderer/src/components/workbench/DebugPanel'
import TestPanel from './src/renderer/src/components/workbench/TestPanel'
import BrowserPanel from './src/renderer/src/components/workbench/BrowserPanel'
import PluginRegistryPanel from './src/renderer/src/components/workbench/PluginRegistryPanel'
import RoutinePanel from './src/renderer/src/components/workbench/RoutinePanel'
import SubagentPanel from './src/renderer/src/components/workbench/SubagentPanel'
import SideChatPanel from './src/renderer/src/components/workbench/SideChatPanel'
import TerminalPanel from './src/renderer/src/components/workbench/TerminalPanel'
import TaskExecutionPanel from './src/renderer/src/components/workbench/TaskExecutionPanel'
import StudioResultPanel from './src/renderer/src/components/workbench/StudioResultPanel'
import WorkbenchRoot from './src/renderer/src/components/workbench/WorkbenchRoot'
const app=createRoot(document.getElementById('mount'))
const events=window.events, record=(name)=>(...args)=>events.push({name,args:args.map(a=>typeof a==='string'||typeof a==='number'?a:'[object]')}), noop=()=>{}, subscribe=()=>noop
const idle={status:'idle',targetId:'',targetLabel:'',pauseReason:'',frames:[],selectedFrameId:'',scopes:[],stdout:'',stderr:'',outputTruncated:false,startedAt:'',finishedAt:'',exitCode:null,error:''}
window.agentDesk={
 discoverProjectDebugTargets:async()=>({ok:true,targets:[{id:'demo',label:'Example',relativePath:'src/main.ts',runtime:'node'}]}),
 getProjectDebugState:async()=>idle,launchProjectDebug:async(...args)=>{record('launch')(...args);return new Promise(res=>window.finishDebug=()=>res(idle))},
 discoverProjectTests:async()=>({ok:true,commands:[{id:'test',label:'Sandbox',source:'fixture',default:true}]}),
 getProjectRefactorRecovery:async()=>({status:'none'}), getTypeScriptDiagnostics:async()=>({ok:true,diagnostics:[]}),
 listSideChats:async()=>[],onRoutineInboxChanged:subscribe,onBrowserEvent:subscribe,onBrowserTabsEvent:subscribe,onSessionEvent:subscribe,onBrowserManagementEvent:subscribe,
 listBrowserTabs:async()=>window.snap,setBrowserContextVisible:async()=>{},listRoutineInbox:async()=>({page:1,total:0,items:[],projects:[],unreadCount:0,hasMore:false}),
 getPluginCatalog:async()=>({sources:[],entries:[],preparations:[]})
}
const initial=useStore.getState().workbench
const path='D:/sample/demo/'+('planning/').repeat(12)+'report.txt'
let step=0
window.mount=({view,lang,theme,density,width})=>{
 flushSync(()=>app.render(null))
 events.length=0
 const zh=lang==='zh'
 const root=document.documentElement;root.lang=lang;root.dataset.density=density;root.dataset.theme=theme
 document.getElementById('mount').style.width=width+'px'
 const tab={sessionId:'test',contextEpoch:'e1',selectionRevision:1,navigationRevision:1,tabId:'1',title:zh?'项目说明与使用手册':'Project reference documentation',url:'about:blank',loading:false,canGoBack:true,canGoForward:true}
 window.snap={contextId:'test',contextEpoch:'e1',scopeKind:'task',activeTabId:'1',selectionRevision:1,revision:1,tabs:[tab]}
 const term={id:'local',sessionId:'test',cwd:path,backend:'pipe'}
 const preview={ok:true,path,type:'text',content:'Preview content — offline only.'}
 useStore.setState({order:['test'],welcomeDraft:{},projects:[],settings:{language:lang,theme,layout:{workbenchSideWidth:350,workbenchDockHeight:250}},
  activeId:'test',workbench:{...initial,activePanelId:view==='launcher'?null:view,filesRoot:path,filesTruncated:true,diff:{...initial.diff,cwd:path,truncated:true},preview,previewPath:path,currentFilePath:undefined,fileTabs:[],
    browserState:tab,browserUrlDraft:tab.url,browserAnnotations:[],terminal:term,terminalBuffer:'',terminalDockOpen:false,routines:[],routineRuns:[],mountedPanels:new Set()},
  closePanel:record('collapse'),openPanel:record('open-panel'),openTerminalPanel:record('open-terminal'),closeTerminalPanel:record('collapse-terminal'),
  startTerminal:record('start-terminal'),closeTerminal:record('close-terminal'),setBrowserBounds:noop,browserGoBack:record('back'),browserGoForward:record('forward'),reloadBrowser:record('reload'),
  closeBrowserPanel:record('close-browser'),closeDiffPanel:record('close-diff'),closePreviewPanel:record('close-preview'),closeFilesPanel:record('close-files'),closeWorktreePanel:record('close-worktree'),
  refreshFilesPanel:record('refresh-files'),refreshDiffPanel:record('refresh-diff'),refreshGitStatus:record('refresh-git'),refreshPreviewPanel:record('refresh-preview'),refreshWorktreePanel:record('refresh-worktree')
 })
 const props={zh,onClose:record('close-'+view),onRefresh:record('refresh-'+view)}
 const items={
 files:<FilePanel/>,diff:<DiffPanel/>,preview:<PreviewPanel/>,worktree:<WorktreePanel/>,tests:<TestPanel/>,debug:<DebugPanel/>,refactor:<RefactorPanel/>,
 plugin:<PluginRegistryPanel {...props} labels={{title:'EastGenesis '+('A_long_plugin_title_'.repeat(5))}} onInstall={noop} items={[]}/>,
 routine:<RoutinePanel {...props} routines={[]} runs={[]} onAddRoutine={noop}/>,
 subagent:<SubagentPanel {...props}/>,execution:<TaskExecutionPanel sessionId="test"/>,result:<StudioResultPanel sessionId={null}/>,
 sidechat:<SideChatPanel sourceSessionId="test" active={true}/>,browser:<BrowserPanel active={false}/>,
 terminal:<TerminalPanel active={false} onReturn={record('return')}/>,dock:<TerminalPanel active={false}/>,
 launcher:<WorkbenchRoot active={true}/>
 }
 flushSync(()=>app.render(<div key={++step} className="caogen-desktop-shell" style={{width,height:'100vh',display:'flex'}}>
   {view==='launcher'?items.launcher:<div className="workbench modern-workbench" data-layout-hosted="true" style={{height:'100%',minWidth:0}}>
     <div id="pane" className="workbench-panel" style={{display:'flex',width:'100%',minWidth:0,height:'100%'}}>{items[view]}</div>
   </div>}
 </div>))
}
