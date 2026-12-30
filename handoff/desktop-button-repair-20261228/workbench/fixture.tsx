import {createRoot} from 'react-dom/client'
import {useStore} from 'fixtureState'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import './src/renderer/src/components/workbench/modern-workbench.css'
import './src/renderer/src/components/workbench/developer-panel.css'
import DiffPanel from './src/renderer/src/components/workbench/DiffPanel'
import TestPanel from './src/renderer/src/components/workbench/TestPanel'
const root=createRoot(document.getElementById('mount'))
let n=0
const command={id:'mock-default',label:'单元测试',source:'sample',default:true}
window.agentDesk={
 discoverProjectTests:async()=>({ok:true,commands:[command]}),
 runProjectTest:(id,cmd)=>{window.events.push(['stub-run',id,cmd]);return new Promise(()=>{})}
}
const initial=useStore.getState().workbench
window.show=(view,theme,density)=>{
 document.documentElement.dataset.theme=theme
 document.documentElement.dataset.density=density
 window.events=[]
 useStore.setState({workbench:{...initial,activePanelId:view},settings:{language:'zh',theme}})
 root.render(<div key={++n} className="modern-workbench caogen-desktop-shell" style={{width:'100%',height:'100vh',display:'block',minWidth:0}}>
 <div id="pane" className="workbench-panel" style={{display:'flex',height:'100%',minWidth:0}}>{view==='diff'?<DiffPanel/>:<TestPanel/>}</div>
 </div>)
}
window.diffBusy=()=>useStore.setState(s=>({workbench:{...s.workbench,diffLoading:true}}))

