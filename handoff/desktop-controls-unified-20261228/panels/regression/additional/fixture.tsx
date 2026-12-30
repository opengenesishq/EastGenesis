import {createRoot} from 'react-dom/client'
import {useStore} from 'fixtureState'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import './src/renderer/src/components/workbench/developer-panel.css'
import DiffPanel from './src/renderer/src/components/workbench/DiffPanel'
import TestPanel from './src/renderer/src/components/workbench/TestPanel'
import PluginRegistryPanel from './src/renderer/src/components/workbench/PluginRegistryPanel'
const root=createRoot(document.getElementById('mount'))
let tick=0
const commands=[{id:'one',label:'单元测试',source:'sample',default:true},{id:'two',label:'界面检查',source:'sample'}]
const initial=useStore.getState().workbench
const item=(id,trust)=>({id,name:'Example '+id,kind:'plugin',sourceKind:'user',sourceRoot:'/sample',path:'/sample/'+id,enabled:true,managed:true,summary:'Demo',version:'1.0',provenance:{origin:'user_local',sourceKind:'user',managed:true},capabilityManifest:{schemaVersion:1,capabilities:['read'],digest:'synthetic'},trust:{status:trust,capabilityDiff:{added:[],removed:[],expanded:false}}})
const items=[item('alpha','approved'),item('beta','approval_required'),item('gamma','invalid')]
const events=window.events
const noop=async()=>{}
const forever=()=>new Promise(()=>{})
window.agentDesk={
 discoverProjectTests:async()=>{events.push('discover');return window.holdRefresh?forever():{ok:true,commands}},
 runProjectTest:(_s,id)=>{events.push('run-'+id);return forever()},
 cancelProjectTest:()=>{events.push('cancel');return forever()},
 getPluginCatalog:async()=>({sources:[],entries:[],preparations:[]})
}
window.confirm=()=>{events.push('confirm-cancel');return false}
window.show=(view,lang,theme,width,busy=false,trust='alpha',long=false)=>{
 document.documentElement.dataset.theme=theme
 document.documentElement.lang=lang
 document.documentElement.dataset.density=width===320?'compact':'comfortable'
 events.length=0
 window.holdRefresh=busy
 useStore.setState({activeId:'test',settings:{language:lang,theme},workbench:{...initial,activePanelId:view,diffLoading:busy,gitLoading:busy},
 refreshDiffPanel:async()=>{events.push('diff')},refreshGitStatus:async()=>{events.push('git')}})
 const plugin=<PluginRegistryPanel items={items} loading={busy} selectedItemId={trust}
 labels={long?{open:'Open a much longer plugin description in a trusted local inspection window for review',reveal:'ReadTheLongPluginDescriptionWithoutSpacesUsingThisSampleLabel'}:undefined}
 onRefresh={()=>{events.push('plugin-refresh')}} onInstall={noop} onClose={()=>{events.push('close')}} onUseItem={noop} onOpenItem={noop} onRevealItem={noop} onApproveItem={noop}
 onUninstall={()=>{events.push('unexpected-uninstall')}} onToggleItem={noop} />
 root.render(<div key={++tick} className="modern-workbench caogen-desktop-shell" style={{width,height:'100vh',display:'block',minWidth:0}}>
 <div id="pane" className="workbench-panel" style={{display:'flex',height:'100%',minWidth:0}}>{view==='plugin'?plugin:view==='diff'?<DiffPanel/>:<TestPanel/>}</div>
 </div>)
}

