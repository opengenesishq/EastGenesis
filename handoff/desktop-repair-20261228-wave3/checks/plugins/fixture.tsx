
import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import {useStore} from './src/renderer/src/store'
import PluginRegistryPanel from './src/renderer/src/components/workbench/PluginRegistryPanel'
import WorkspaceBrowserPanel from './src/renderer/src/components/workbench/WorkspaceBrowserPanel'
import BrowserPanel from './src/renderer/src/components/workbench/BrowserPanel'
import DebugPanel from './src/renderer/src/components/workbench/DebugPanel'
import TerminalPanel from './src/renderer/src/components/workbench/TerminalPanel'
import DeveloperPanel from './src/renderer/src/components/workbench/DeveloperPanel'
import TestPanel from './src/renderer/src/components/workbench/TestPanel'
import './src/renderer/src/components/workbench/local-sites.css'
import LocalDevServerPanel from './src/renderer/src/components/workbench/LocalDevServerPanel'
import LocalSitePreviewControls from './src/renderer/src/components/workbench/LocalSitePreviewControls'
const source={id:'demo',name:'Demo source',enabled:true,url:'https://example.invalid/catalog.json'}
const longname='example-'.repeat(12)
const digest='a'.repeat(64)
const entry={id:'demo-catalog',kind:'plugin',sourceId:source.id,sourceName:source.name,sourceUrl:source.url,name:'Demo tools',summary:'Local sample package',release:{version:'1.2.0',archiveBytes:1024,archiveSha256:digest}}
const prep={id:'demo-prep',operationId:'sample',sourceUrl:source.url,name:entry.name,updatedAt:1735251600000,state:'ready',selection:{sourceId:source.id,packageId:entry.id,version:entry.release.version,archiveSha256:digest},preview:{targetPath:'/sample/'+longname,files:2,bytes:1024,digest:'demo',overwrite:true,items:[{name:entry.name,kind:'plugin',contentDigest:digest,capabilities:['read']}]}}
const catalog={sources:[source],entries:[entry,{...entry,release:{...entry.release,version:'1.1.0'}}],preparations:[prep]}
const browserState={sessionId:'demo',contextEpoch:'epoch',tabId:'tab',scopeKind:'workspace',selectionRevision:1,navigationRevision:1,url:'about:blank',title:'',loading:false,canGoBack:false,canGoForward:false}
const calls=window.__calls={catalog:[],navigate:[],plugin:[],unknown:[]}
const noOp=()=>{}
const unsub=()=>noOp
const ok=async()=>{}
window.agentDesk=new Proxy({
  openWorkspaceBrowser:async()=>({ok:true,state:browserState}),
  setBrowserContextVisible:ok,setBrowserBounds:ok,
  listBrowserTabs:async()=>({contextId:'demo',contextEpoch:'epoch',revision:1,selectionRevision:1,activeTabId:'tab',tabs:[browserState]}),
  onBrowserEvent:unsub,onBrowserTabsEvent:unsub,onBrowserManagementEvent:unsub,
  getBrowserSiteState:async()=>({origin:'https://example.invalid',access:'block',downloads:'block'}),
  navigateBrowser:async(id,url,target)=>{calls.navigate.push({id,url,target});return{ok:true,state:{...browserState,url}}},
  getPluginCatalog:async()=>catalog,
  addPluginCatalogSource:async data=>{calls.catalog.push(data)},
  getMcpOAuthState:async()=>({status:'ready',preparation:{scopes:['read','test'],resource:'https://example.invalid',issuer:'test.invalid',dynamicRegistration:false}}),
  getLocalSitePreview:async()=>null,
  getLocalDevServer:async()=>({supported:false,taskCwd:'/demo'}),
  discoverProjectDebugTargets:async()=>({ok:true,targets:[]}),
  getProjectDebugState:async()=>({status:'idle',targetLabel:'',frames:[],scopes:[]})
},{get(o,k){if(k in o)return o[k]; calls.unknown.push(String(k));return undefined}})
const plugins=['plugin','skill','agent','mcp','plugin'].map((kind,n)=>({
  id:'item'+n,kind,name:['Pencil','Ledger','Reports','Documents','Previews'][n],sourceRoot:'/demo/registry/'+longname,sourceKind:['user','project','user','other','other'][n],path:'/demo/'+kind+'/'+longname+'.json',summary:n===2?'Analyze local reports':kind+' example for '+longname,version:'1.2',enabled:n!==1,managed:n===0,
  contentDigest:digest,provenance:{origin:'project_local',sourceKind:'project',managed:true},permissions:['read','test'],capabilityManifest:{schemaVersion:1,capabilities:['test'],digest:'demo'},trust:{status:['approved','approval_required','changed','approved','invalid'][n],capabilityDiff:{added:[],removed:[],expanded:false}}
}))
const actions=Object.fromEntries(['onOpenItem','onRevealItem','onUseItem','onDispatchAgent','onToggleItem','onApproveItem','onInstall','onUninstall','onProbeMcp','onRefresh','onClose'].map(key=>[key,(item)=>calls.plugin.push([key,item?.id])]))
const root=createRoot(document.getElementById('root'))
let count=0
window.start=(mode='plugin',lang='zh',theme='light',w=0)=>{
 document.documentElement.dataset.theme=theme
 const state=useStore.getState()
 useStore.setState({activeId:null,showNewSession:false,workbench:{...state.workbench,activePanelId:'none',browserState,browserAnnotations:[],browserUrlDraft:'about:blank'},settings:{...state.settings,language:lang,theme}})
 const pick=mode==='plugin'?<PluginRegistryPanel items={plugins} {...actions} roots={['/sample']} />:
 mode==='browser'?<WorkspaceBrowserPanel active />:
 mode==='embedded'?<BrowserPanel />:
 mode==='debug'?<DebugPanel />:
 mode==='terminal'?<TerminalPanel active={false} />:
 mode==='test'?<TestPanel />:
 mode==='sites'?<div className='site-deployment-panel'><LocalSitePreviewControls sessionId='demo' zh={lang==='zh'} /></div>:
 mode==='devserver'?<LocalDevServerPanel sessionId="demo" zh={lang==='zh'} />:
 mode==='developer'?<DeveloperPanel />:
 null
 root.render(<div key={++count} className="modern-workbench caogen-desktop-shell" style={{width:w||'100%',height:'100vh',display:'block',minWidth:0}}><div id="pane" className="workbench-panel" style={{display:'flex',height:'100%',minWidth:0}}>{pick}</div></div>)
}
window.terminalState=(state)=>{
 const terminal = state==='absent'||state==='loading'?undefined:{sessionId:'demo',backend:'pipe',cwd:'/sample',exit:state==='exit'?{code:0}:undefined}
 useStore.setState({activeId:'demo',workbench:{...useStore.getState().workbench,terminal,terminalLoading:state==='loading',terminalBuffer:state==='buffer'?'sample output':''}})
}
window.start()

