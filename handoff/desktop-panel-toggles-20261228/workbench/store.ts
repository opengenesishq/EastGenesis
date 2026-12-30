import {create} from 'zustand'
export {deriveDeliveryVerdict} from './src/renderer/src/store/delivery-verdict'
window.calls={open:[],updated:[],terminalStarts:0}
export const useStore=create((set,get)=>({
 activeId:'test', sessions:{test:{meta:{status:'idle',id:'test',title:'测试'}}}, order:['test'], hydrated:true,
 showSettings:false, showNewSession:false,
 settings:{language:'zh', layout:{workbenchSideWidth:400,workbenchDockHeight:340}, desktopShortcuts:{}},
 workbench:{activePanelId:null,mountedPanels:new Set(), terminalDockOpen:false,routines:[], routineRuns:[]},
 openPanel(id){window.calls.open.push(id);set(s=>({workbench:{...s.workbench,activePanelId:id,mountedPanels:new Set(s.workbench.mountedPanels).add(id)}}))},
 closePanel(){set(s=>({workbench:{...s.workbench,activePanelId:null}}))},
 startTerminal(){window.calls.terminalStarts++;return Promise.resolve()},
 openTerminalPanel(){set(s=>({workbench:{...s.workbench,activePanelId:s.workbench.activePanelId??'terminal',terminalDockOpen:true,mountedPanels:new Set(s.workbench.mountedPanels).add('terminal')}}));return Promise.resolve()},
 closeTerminalPanel(){set(s=>({workbench:{...s.workbench,activePanelId:s.workbench.activePanelId==='terminal'?null:s.workbench.activePanelId,terminalDockOpen:false}}))},
 async updateSettings(next){window.calls.updated.push(next);set(s=>({settings:{...s.settings,...next}}))}
}))

