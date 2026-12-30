import React from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import 'highlight.js/styles/github-dark.css'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import {useStore} from './src/renderer/src/store'
import {useThemeEffect} from './src/renderer/src/theme'
import AppListView from './src/renderer/src/components/AppListView'
import {appendComposerDraft} from './src/renderer/src/store/composer-draft-inbox'

const root=createRoot(document.querySelector('#root'))
const defaults=useStore.getState()
let seq=0
window.forbidden=[]
window.reads=[]
const block=name=>()=>{window.forbidden.push(name);throw Error('Unexpected operation: '+name)}
const empty=()=>{}
window.agentDesk=new Proxy({}, {get(_,name){
 if(typeof name!=='string'||name==='then')return undefined
 if(name==='taskWindowSessionId')return null
 if(name.startsWith('on'))return ()=>()=>{}
 return async (...args)=>{
  if(name==='previewOutboundContext'){
    const [sessionId,{documents,images}]=args, blocked=documents.some(x=>x.dataClass==='S3')
    const zh=window.fixture.lang==='zh'
    window.reads.push({name,sessionId,blocked,documents:documents.length,images:images.length})
    return {receiver:{providerId:'mock',model:'demo',locality:'remote'},scopeCompleteness:'complete',items:[{decision:'included'}],dataClasses:blocked?['S2','S3']:['S2'],blocked,blockReasons:blocked?[zh?'附件含敏感信息，请移除后再发送。':'Remove the restricted attachment before sending.']:[],failoverAllowed:false}
  }
  if(name==='getStudioResultSnapshot')return {state:'empty',scope:{sessionId:args[0]},artifacts:[],acceptances:[]}
  if(name==='listTaskActivity')return {snapshotId:'test',unreadCount:0,items:[]}
  if(name==='getPreparationPermission')return {sessionId:args[0],status:'revoked',revision:1,allowedWriteTools:[]}
  if(name==='getTaskExecutionAuthority')return {status:'revoked',revision:1,bindingDigest:'demo',pathPatterns:[],allowedCommandPatterns:[],allowedWriteTools:[]}
  if(name.startsWith('list'))return []
  return block('service:'+name)()
 }
}})
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:block('microphone')}})
const fakeActions=Object.fromEntries(['sendMessage','interrupt','respondPermission','startSessionWithPrompt','selectSession','restoreCheckpoint','dispatchPluginAgent','acceptMemorySuggestion','dismissMemorySuggestion','updateSettings','recoverTaskSnapshot','deleteTaskSnapshot','approveTaskPlan'].map(n=>[n,block(n)]))
const providers=[{id:'mock',engine:'local',name:'Demo',models:['demo'],ready:true,hasToken:false,authMode:'none'}]
function Main({id,language}){
 useThemeEffect()
 return <div className="app"><AppListView activeId={id} experienceMode="assistant" hasActive language={language} showNewSession={false} onExperienceModeChange={empty}/></div>
}
window.mount=cfg=>{
 flushSync(()=>root.render(null))
 const {mode,theme,density,lang}=cfg
 const zh=lang==='zh',id='sample'+(++seq),pending=['pending','full','multiple'].includes(mode),running=pending||mode==='running',long=['full','blocked','error','long'].includes(mode),hasFiles=mode==='full'||mode==='blocked'
 const title=zh?'整理发版说明与交付清单':'Prepare release notes and delivery checklist'
 const operation=zh?'请核对交付目录，补齐这周的发版说明。':'Check this week’s release notes against the delivery folder.'
 const status=running?'running':mode==='error'?'error':'idle'
 const meta={id,title,status,taskStrategy:'execute',engine:'local',providerId:'mock',model:'demo',routingScope:'provider',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0}
 const user={id:'u',kind:'user',text:operation}
 const text=zh?'已核对交付清单，下一步会整理变更范围和验收记录。':'I reviewed the delivery checklist and will prepare the change summary and verification notes.'
 const longToken='docs/'+('release-candidate-'.repeat(14))+'2026.md'
 const assistant={id:'a',kind:'assistant',blocks:[{type:'text',text:long?[text,'',longToken,'',...Array.from({length:12},(_,i)=>(i+1)+'. '+text)].join('\n'):text}]}
 const items=[user,assistant]
 if(mode==='error')items.push({id:'error',kind:'notice',level:'error',text:zh?'生成失败，未修改任何文件。请检查模型设置后重试。':'Generation failed. Check model settings before retrying. No files changed.'})
 const request={requestId:'review',toolUseId:'inspect',toolName:'review_document',input:{file:'docs/release/notes.md',authorization:'NOT_FOR_DISPLAY'},decisionReason:zh?'需要读取本次任务的交付文档。':'Read the delivery notes for this task.',toolGrantScope:zh?'仅当前任务，5 分钟':'This task only, 5 minutes'}
 const session={meta,items,streamThinking:'',streamText:mode==='running'?(zh?'正在核对变更记录…':'Checking the change log…'):'',toolResults:{},runningTools:{},pendingPermissions:pending?(mode==='multiple'?[request,{...request,requestId:'review-2',toolUseId:'check',toolName:'review_changelog',input:{file:'docs/release/checklist.md',authorization:'NOT_FOR_DISPLAY'}}]:[request]):[],childResults:{}}
 const draft=long?Array.from({length:8},(_,i)=>(i+1)+(zh?'．请按任务拆分说明，列出交付文件。':'. List the affected files for each task.')).join('\n'):''
 const images=hasFiles?[{id:'img',bytes:5328,path:'demo.png',mime:'image/png'}]:[]
 const documents=hasFiles?[{id:'doc',bytes:7412,path:'notes.md',name:zh?'交付检查清单.md':'delivery-checklist.md',dataClass:'S3',mime:'text/markdown'}]:[]
 window.fixture={...cfg,id,draft,hasFiles,running,pending}
 const settings={...defaults.settings,language:lang,theme,layout:{...defaults.settings.layout,chatScale:1,chatDensity:density},defaultProviderId:'mock'}
 useStore.setState({settings,history:[{id,title,cwd:'demo',updatedAt:1}],providers,providersLoaded:true,projectsLoaded:true,projects:[],activeId:id,order:[id],sessions:{[id]:session},showSettings:false,showNewSession:false,hydrated:true,init:async()=>{},syncSession:async()=>{},...fakeActions})
 window.prepare=()=>{if(long)appendComposerDraft(id,{payload:{text:draft,images,documents},imageNames:{img:zh?'变更摘要.png':'summary.png'}})}
 root.render(<Main key={id} id={id} language={lang}/>)
}
