import { create } from 'zustand'
const entry = id => ({id,title:'Synthetic '+id,cwd:'/sample',status:'idle',sdkSessionId:'sdk-'+id,updatedAt:1})
export const useStore = create((set,get)=>({
 settings:{layout:{sidebarWidth:228,sidebarCollapsed:false},language:'zh'},
 activeId:null,order:['C'],sessions:{C:{meta:entry('C'),items:[],pendingPermissions:[]}},
 history:['A','B'].map(entry),taskSnapshots:[],modelAttemptReconciliations:[],
 workflowAttentionWorkItems:[],workflowAttentionSupervisorRuns:[],sidebarQuery:'',
 transcriptSearchResults:[],transcriptSearchLoading:false,showNewSession:false,showTaskRecovery:false,
 setShowNewSession:showNewSession=>set({showNewSession}),
 closePanel:()=>{},setShowSettings:()=>{},setSidebarQuery:sidebarQuery=>set({sidebarQuery}),
 selectSession:id=>{window.log.selected.push(id);set({activeId:id,showNewSession:false})},
 syncSession:id=>window.sync(id),
 resumeFromHistory:entry=>window.resume(entry),
 updateSettings:async patch=>set({settings:{...get().settings,...patch}})
}))
