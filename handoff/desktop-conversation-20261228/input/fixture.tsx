import React from 'react'
import {createRoot} from 'react-dom/client'
import 'highlight.js/styles/github-dark.css'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import {useStore} from './src/renderer/src/store'
import {useThemeEffect} from './src/renderer/src/theme'
import {readComposerDraft} from './src/renderer/src/store/composer-draft-persistence'
import AppListView from './src/renderer/src/components/AppListView'

const tree=createRoot(document.getElementById('root'))
const defaults=useStore.getState()
const noOp=()=>{}
window.inputProbe={attempts:[],reads:{},events:[],generation:0}
const log=window.inputProbe
const block=name=>(..._)=>{log.attempts.push(name);throw new Error('Blocked in input replay: '+name)}
window.blockStartWelcome=block('startWelcomeTask')
const fakeStore=Object.fromEntries([
 'sendMessage','startSessionWithPrompt','startSession','createSession','runTask','selectSession','refreshProviders','activateLocalCompute','updateSettings','interrupt',
 'openTerminalPanel','dispatchPluginAgent','sendPluginRegistryItemToAgent','openBrowserPanel','queueSessionInput','updateSessionInput','respondPermission',
 'deleteSession','approveTaskPlan','renameSession','restoreCheckpoint','recoverTaskSnapshot','deleteTaskSnapshot'
].map(name=>[name,block(name)]))
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:block('microphone')}})
window.agentDesk=new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return undefined
 if(name==='taskWindowSessionId')return null
 if(name.startsWith('on'))return ()=>noOp
 return async (...args)=>{
  log.reads[name]=(log.reads[name]||0)+1
  if(name==='previewOutboundContext')return {receiver:{providerId:'mock',model:'demo',locality:'local'},scopeCompleteness:'complete',items:[],dataClasses:[],blocked:false,blockReasons:[],failoverAllowed:false}
  if(name==='getStudioResultSnapshot')return {state:'empty',scope:{sessionId:args[0]},artifacts:[],acceptances:[]}
  if(name==='listTaskActivity')return {snapshotId:'sample',unreadCount:0,items:[]}
  if(name==='getPreparationPermission')return {sessionId:args[0],status:'revoked',revision:1,allowedWriteTools:[]}
  if(name==='getTaskExecutionAuthority')return {status:'revoked',revision:1,bindingDigest:'demo',pathPatterns:[],allowedCommandPatterns:[],allowedWriteTools:[]}
  if(name.startsWith('list'))return []
  return block('IPC.'+name)()
 }
}})
for(const type of ['compositionstart','compositionupdate','compositionend','input','keydown']){
 document.addEventListener(type,event=>{
  const el=event.target
  if(!el.matches?.('textarea[data-composer-autosize=true]'))return
  if(type==='keydown'&&event.key!=='Enter')return
  log.events.push({type,composing:event.isComposing,code:event.keyCode,shift:event.shiftKey,ctrl:event.ctrlKey,
   prevented:event.defaultPrevented,synthetic:!event.isTrusted,kind:event.inputType,length:el.value.length,selectionStart:el.selectionStart,selectionEnd:el.selectionEnd})
 })
}
function Surface({id,lang}){
 useThemeEffect()
 return <div className="app"><AppListView activeId={id} experienceMode="assistant" hasActive={!!id} language={lang} showNewSession={!id} onExperienceModeChange={noOp}/></div>
}
window.probeMount=cfg=>{
 const {lang,theme,density,surface,id}=cfg
 const home=surface==='home', running=surface==='running', zh=lang==='zh'
 const provider={id:'mock',name:zh?'本地模型':'Local',engine:'local',models:['demo'],ready:true,hasToken:false,authMode:'none'}
 const title=zh?'整理读书会纪要':'Summarize the book club discussion'
 const meta={id,title,engine:'local',taskStrategy:'execute',providerId:'mock',model:'demo',routingScope:'provider',
  status:running?'running':'idle',cwd:'example',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0}
 const session={meta,items:[
  {kind:'user',id:'q',text:zh?'请整理上周读书会的讨论要点。':'Please summarize last week’s book club discussion.'},
  {kind:'assistant',id:'a',blocks:[{type:'text',text:zh?'已按章节整理。需要补充下次活动安排吗？':'I grouped the notes by chapter. Should I add the next meeting schedule?'}]}
 ],runningTools:{},childResults:{},streamText:'',streamThinking:'',toolResults:{},pendingPermissions:[]}
 const settings={...defaults.settings,language:lang,theme,layout:{...defaults.settings.layout,chatScale:1,chatDensity:density},desktopShortcuts:{},defaultProviderId:'mock'}
 const draft=cfg.keepHome?useStore.getState().welcomeDraft:{...defaults.welcomeDraft,computeSelectionSource:'user',providerId:'mock',model:'demo',routingMode:'provider',cwd:'example',text:''}
 log.generation++
 log.events=[]
 log.cfg=cfg
 useStore.setState({settings,welcomeDraft:draft,providers:[provider],providersLoaded:true,projectsLoaded:true,projects:[],activeId:home?null:id,showNewSession:home,history:[{id,title,cwd:'example',updatedAt:Date.now()}],
  order:home?[]:[id],sessions:home?{}:{[id]:session},showSettings:false,hydrated:true,
  init:async()=>{},syncSession:async()=>{},...fakeStore})
 tree.render(<React.StrictMode><Surface key={log.generation} id={home?null:id} lang={lang}/></React.StrictMode>)
}
window.probeShortcut=shortcut=>useStore.setState(s=>({settings:{...s.settings,desktopShortcuts:shortcut?{sendMessage:shortcut}:{}}}))
window.probeDraftMatches=()=> {
 const el=document.querySelector('textarea[data-composer-autosize=true]')
 const state=useStore.getState()
 return el?.value===(state.activeId?readComposerDraft(localStorage,state.activeId):state.welcomeDraft.text)
}

// Isolated input only. This fixture allows max-height below 36px without shrinking the complete workbench.
import {useAutosizeTextarea} from './src/renderer/src/components/useAutosizeTextarea'
import {EGTextarea} from './src/renderer/src/design-system'
function CappedInput({limit}){
 const ref=React.useRef(null)
 const [text,setText]=React.useState('one')
 useAutosizeTextarea(ref,text)
 return <EGTextarea ref={ref} id="capped-input" value={text} rows={1}
  onChange={event=>setText(event.currentTarget.value)}
  style={{display:'block',height:'auto',border:0,padding:0,minHeight:'1lh',maxHeight:limit,lineHeight:'24px'}} />
}
window.probeLimit=limit=>tree.render(<CappedInput key={limit} limit={limit}/>)
