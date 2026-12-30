import { ipcRenderer } from 'electron'
import type { DesktopAssistApi, DesktopAssistEvent, DesktopPollToken } from '../shared/desktop-assist-types'

const release = (scope?: string | DesktopPollToken): Promise<void> =>
  ipcRenderer.invoke('appFeatures:invoke','desktop-assist','release',scope)

export const desktopAssistApi: DesktopAssistApi = {
  recognizeDesktopSpeech: input => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','speech',input),
  cancelDesktopSpeech: () => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','cancel-speech'),
  desktopAssistAvailable: process.platform === 'win32',
  listDesktopTargets: () => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','list'),
  observeDesktopTarget: key => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','observe',key),
  pollDesktopTarget: (target,revision,pollId) => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','poll',{target,revision,pollId}),
  cancelDesktopPoll: ({target,revision,pollId}) => release({target,revision,pollId}),
  startDesktopChecklist: request => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','checklist',request),
  reviewPracticeStep: input => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','review-practice',input),
  desktopPracticeAudio: input => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','practice-audio',input),
  pollDesktopChecklist: id => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','checklist-poll',id),
  onPracticeAudioEnd: handler=>{
    const listener=(_event:Electron.IpcRendererEvent,id:string,reason?:'unavailable'|'voice-mute'):void=>handler(id,reason)
    ipcRenderer.on('desktop-assist:practice-audio-end',listener)
    return ()=>ipcRenderer.removeListener('desktop-assist:practice-audio-end',listener)
  },
  onDesktopChecklistStop: handler=>{
    const listener=(_event:Electron.IpcRendererEvent,key:string):void=>handler(key)
    ipcRenderer.on('desktop-assist:checklist-stop',listener)
    return ()=>ipcRenderer.removeListener('desktop-assist:checklist-stop',listener)
  },
  checkDesktopPractice: id => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','practice',id),
  stopDesktopPractice: id => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','stop-practice',id),
  reopenDesktopTarget: id => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','reopen',id),
  pointAtDesktopControl: (target,revision,point) => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','point',{target,revision,point}),
  releaseDesktopTarget: key => release(key),
  startDesktopAssist: input => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','start',input),
  takeOverDesktop: id => ipcRenderer.invoke('appFeatures:invoke','desktop-assist','stop',id),
  onDesktopAssistReturn: callback => {
    const listener = (_event:Electron.IpcRendererEvent, id:string): void => callback(id)
    ipcRenderer.on('desktop-assist:return',listener)
    return () => ipcRenderer.removeListener('desktop-assist:return',listener)
  },
  onDesktopAssist: callback => {
    const listener = (_event:Electron.IpcRendererEvent, state:DesktopAssistEvent): void => callback(state)
    ipcRenderer.on('desktop-assist:state',listener)
    return () => ipcRenderer.removeListener('desktop-assist:state',listener)
  }
}
