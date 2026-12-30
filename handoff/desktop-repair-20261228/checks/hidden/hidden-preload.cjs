'use strict'
// Sandboxed preload. Only a denial with no supplementary message can reach IPC.
const {ipcRenderer,contextBridge}=require('electron')
const ignore=()=>()=>{},empty=async()=>[]
const api={
 listSessions:()=>ipcRenderer.invoke('fixture:sessions'),
 getSettings:()=>ipcRenderer.invoke('settings-domain:get'),
 listPendingPermissions:session=>ipcRenderer.invoke('sessions:pendingPermissions',session),
 getTranscript:session=>ipcRenderer.invoke('sessions:transcript',session),
 respondPermission:(session,id,allow,message)=>{
   if(allow!==false||message!=null){
     ipcRenderer.send('fixture:violation','unexpected approval attempt')
     throw Error('Only a denial without a message is available.')
   }
   return ipcRenderer.invoke('sessions:permission',session,id,false)
 },
 onSessionEvent:cb=>{
   const listener=(_event,p)=>cb(p.sessionId,p.event,p.seq,p.eventId,p.occurredAt)
   ipcRenderer.on('session:event',listener)
   return ()=>ipcRenderer.removeListener('session:event',listener)
 },
 onMemorySuggestion:ignore,onTerminalEvent:ignore,onBrowserEvent:ignore,onSettingsChanged:ignore,onDesktopNotification:ignore,
 setBrowserContextVisible:empty,listHistory:empty,listProviders:empty,listProjects:empty,listProjectWorkspaces:empty,
 listTaskSnapshots:empty,listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty
}
contextBridge.exposeInMainWorld('agentDesk',api)
contextBridge.exposeInMainWorld('fixture',{
 listen(fn){
   ipcRenderer.on('fixture:command',async(_event,cmd)=>{
     try {ipcRenderer.send('fixture:answer',{id:cmd.id,data:await fn(cmd)})}
     catch(e){ipcRenderer.send('fixture:answer',{id:cmd.id,error:String(e?.message||e).slice(0,160)})}
   })
 },
 ready:()=>ipcRenderer.send('fixture:ready'),
 error:reason=>ipcRenderer.send('fixture:error',String(reason).slice(0,200))
})
