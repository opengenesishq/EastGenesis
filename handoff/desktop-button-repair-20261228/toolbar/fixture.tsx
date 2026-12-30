import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import DebugPanel from './src/renderer/src/components/workbench/DebugPanel'
import WorkspaceBrowserPanel from './src/renderer/src/components/workbench/WorkspaceBrowserPanel'
const root = createRoot(document.getElementById('root'))
window.denied = []
window.mockCalls = []
const forbidden=(key:string)=>(...args:unknown[])=>{ window.denied.push(key); throw Error('Unexpected operation: '+key) }
const mocked=(key:string, getResult:()=>any)=>(..._args:unknown[])=>{ window.mockCalls.push(key); return getResult() }
const noOp = () => {}
const simulated = {
 openWorkspaceBrowser: mocked('openWorkspaceBrowser',async()=>({ok:true,state:window.snapshot.tabs[0]})),
 setBrowserContextVisible: mocked('setBrowserContextVisible',async()=>undefined),
 setBrowserBounds: mocked('setBrowserBounds',async()=>undefined),
 listBrowserTabs: mocked('listBrowserTabs',async()=>window.snapshot),
 onBrowserEvent: mocked('onBrowserEvent',()=>noOp),
 onBrowserManagementEvent: mocked('onBrowserManagementEvent',()=>noOp),
 onBrowserTabsEvent: mocked('onBrowserTabsEvent',()=>noOp)
}
window.agentDesk = new Proxy(simulated,{get:(o,k)=>Object.hasOwn(o,k)?o[k]:forbidden(String(k))})
let n=0
window.draw = (p:any)=>{
 const {view,locale,theme,density,mode}=p, zh=locale==='zh', isBlank=mode==='blank', limit=mode==='limit'
 window.uiState={settings:{language:locale},setShowSettings:forbidden('settings')}
 document.documentElement.lang=zh?'zh-CN':'en'
 document.documentElement.dataset.theme=theme
 document.documentElement.dataset.density=density
 window.debugState={
  state:{status:mode==='loading'?'idle':mode, targetLabel:mode==='idle'?'':zh?'应用 · main.ts':'Application · main.ts',frames:[], scopes:[], stdout:'', stderr:''},
  loading:mode==='loading',pending:false,error:'',activeId:'demo',targets:mode==='loading'?[]:[{id:'1',label:zh?'本地示例':'Demo entry',relativePath:'src/example.ts',runtime:'node'}],
  breakpoints:[{path:'src/example.ts',line:18}],
  ...Object.fromEntries(['launch','refresh','addBreakpoint','control','removeBreakpoint','selectFrame'].map(k=>[k,forbidden('debug-'+k)]))
 }
 window.snapshot={ contextId:'fixture',contextEpoch:'e1',scopeKind:'workspace',activeTabId:'1',selectionRevision:1,revision:1,
  tabs:Array.from({length:limit?20:2},(_,i)=>({sessionId:'fixture',scopeKind:'workspace',contextEpoch:'e1',selectionRevision:1,navigationRevision:1,
    tabId:String(i+1),title:isBlank?'':i===0?(zh?'工作区说明':'Overview'):(zh?'项目参考文档与修订记录':'Reference documentation and revisions'),
    url:isBlank?'about:blank':'https://example.invalid/demo/'+(i+1),loading:false,canGoBack:!isBlank,canGoForward:!isBlank})) }
 const content=view==='debug'?<div className="developer-panel"><div className="developer-panel-view" style={{display:'flex'}}><DebugPanel/></div></div>:<WorkspaceBrowserPanel active={true}/>
 flushSync(()=>root.render(<div key={++n} className="caogen-desktop-shell" style={{width:'100vw',height:'100vh',display:'flex'}}>
   <div className="workbench modern-workbench" data-layout-hosted="true"><section className="workbench-panel">{content}</section></div>
 </div>))
}
