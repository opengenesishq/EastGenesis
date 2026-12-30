
import {create} from 'zustand'
const qs=new URLSearchParams(location.search)
const lang=qs.get('lang')||'zh', id='demo', zh=lang==='zh'
document.documentElement.lang=lang
document.documentElement.dataset.theme=qs.get('theme')||'light'
const tape=window.tape=[]
const call=type=>(...args)=>tape.push([type,...args])
const asyncCall=type=>async (...args)=>{call(type)(...args)}
const noop=()=>{}
const unsubscribe=()=>noop
const marker={id:'u',kind:'user',text:zh?'查一下附件中的季度数据，再列出接下来要做的事。':'Please check the quarterly data in the attachment.',checkpointId:'point',checkpointScope:'chat'}
const items=[marker,{id:'a',kind:'assistant',blocks:[{type:'text',text:zh?'季度数据已整理。请核对预算与实际支出。':'Quarterly data is ready. Review the totals.'},{type:'tool_use',name:'Read',id:'file',input:{file_path:'reports/quarterly-budget-2026-version-with-an-extraordinarily-long-name.xlsx'}}]}]
const meta={id,title:zh?'整理季度数据与预算报告':'Check quarterly data and budget',status:'idle',taskStrategy:'execute',engine:'local',model:'auto',providerId:'local-1',routingScope:'global',usage:{input:100,output:90,cacheRead:0,cacheCreation:0},contextTokens:190,costUsd:0}
const session={meta,items,streamThinking:'',streamText:'',toolResults:{file:{content:'A'.repeat(4351)}},runningTools:{},pendingPermissions:[]}
const providers=[{id:'local-1',name:zh?'本地演示模型':'Local demo',ready:true,engine:'local',models:['demo-1','demo-2']},{id:'local-2',name:'Secondary provider with an extremely long name for layout verification',ready:true,engine:'local',models:['demo-3']},{id:'offline',name:'Offline',engine:'local',ready:false,models:['offline-test']}]
export const modelOptionsForProvider=()=>[]
export const useStore=create((set,get)=>({
 activeId:id,hydrated:true,sessions:{demo:session},providers,workbench:{activePanelId:null},order:[id],
 settings:{language:lang,theme:qs.get('theme')||'light',layout:{chatScale:1,chatDensity:qs.get('density')||'comfortable'},followUpBehavior:'manual'},
 rewindPanel:{open:false},init:async()=>{},selectSession:noop,syncSession:asyncCall('sync'),
 setShowSettings:call('settings'),setShowNewSession:showNewSession=>set({showNewSession}),
 closeSession:call('closeSession'),sendMessage:asyncCall('message'),interrupt:asyncCall('interrupt'),
 openPanel:call('openPanel'),openFilesPanel:call('files'),openBrowserPanel:call('browser'),openMemoryPanel:call('memory'),openDiffPanel:call('diff'),openLatestRewindPanel:call('rewindCmd'),
 updateSettings: async patch=>set(s=>({settings:{...s.settings,...patch}})),
 forkFromCheckpoint:call('fork'), openRewindPanel:(messageId,sourceText)=>set({rewindPanel:{open:true,messageId,sourceText}}),
 closeRewindPanel:()=>set({rewindPanel:{open:false}}),restoreCheckpoint:async (mid,mode,dry)=>{
   call('checkpoint')(mid,mode,dry)
   return {canRewind:true,mode,filesChanged:[],chatRemovedEntries:2,applied:!dry}
 }
}))
window.mutateMeta=patch=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,meta:{...s.sessions.demo.meta,...patch}}}}))
window.addLongModel=()=>window.mutateMeta({model:'long-model-'.repeat(30),routingControl:{kind:'locked',target:{providerId:'local-1',model:'long-model-'.repeat(30)}}})
window.viz=()=>{
 const line={version:1,kind:'chart',title:'季度增长率演示',variables:[{id:'rate',label:'增长率',min:0,max:1,step:.01,value:.1}],metrics:[{label:'金额',expression:'100 * (1 + rate)^5'}],series:[{label:'金额',expression:'100 * pow(1 + rate,x)',min:0,max:5,samples:6}]}
 const map={version:1,kind:'map',title:'测试地点',markers:[{label:'A',lat:10,lon:11},{label:'B',lat:20,lon:31}]}
 const fence=String.fromCharCode(96).repeat(3)
 useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,items:[{id:'v',kind:'assistant',blocks:[{type:'text',text:[line,map].map(data=>fence+'caogen-viz\n'+JSON.stringify(data)+'\n'+fence).join('\n\n')}]}]}}}))
}
window.resetItems=()=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,items}}}))
window.noItems=()=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,items:[]}}}))
let records=[]
const grants=[{id:'a1',sessionId:id,toolName:'write_file',scopeLabel:'reports/*.md',expiresAt:Date.now()+30_000},{id:'a2',sessionId:'other',toolName:'Not visible',expiresAt:Date.now()+60_000}]
const image={ok:true,id:'img-1',path:'fixture/image.png',mime:'image/png',bytes:1000}
const local={ taskWindowSessionId:qs.get('view')==='task'?id:null,
 getTaskWindowState:async()=>({sessionId:id,available:true,alwaysOnTop:false}),onTaskWindowState:unsubscribe,
 setTaskWindowAlwaysOnTop:async(alwaysOnTop)=>{call('pin')(alwaysOnTop);return {sessionId:id,available:true,alwaysOnTop}},
 showTaskInMainWindow:asyncCall('mainWin'),onMenuCommand:unsubscribe,
 previewOutboundContext:async(_sid,p)=>({receiver:{providerId:'local-1',model:'demo-1',locality:'local'},items:[],dataClasses:[],blocked:p.text.includes('BLOCKED'),blockReasons:['local gate']}),
 getPreparationPermission:async sessionId=>({sessionId,status:'revoked',revision:1}),
 getTaskExecutionAuthority:async()=>({status:'revoked',revision:5,bindingDigest:'demo',pathPatterns:['reports/*.md'],allowedCommandPatterns:[],allowedWriteTools:['write_file']}),
 listToolCapabilityGrants:async()=>grants,listSessionInputs:async()=>records,
 queueSessionInput:async(sessionId,id,payload,opts)=>{call('queue')(payload.text,opts.followUpBehavior);let r={id,sessionId,phase:'queued',payload};records=[r];return r},
 cancelSessionInput:async(sessionId,id)=>{call('cancel')();records=[];return {id,sessionId,phase:'cancelled'}},
 applySessionInput:async(sessionId,id)=>{call('apply')();records=[];return {id,sessionId,phase:'applied'}},
 setRoutingControl:async(sessionId,control)=>{call('route')(control);window.mutateMeta({routingControl:control})},
 suggestFiles:async()=>['reports/notes.md','reports/quarterly.md'],pathForFile:file=>file.name,
 copyDocumentAttachment:async(sessionId,name)=>({id:'doc-1',ok:true,sessionId,bytes:1800,name,path:name,mime:'text/plain'}),
 copyImageAttachment:async()=>image,saveImageAttachmentBytes:async()=>image,ocrImageAttachment:async()=>{call('ocr')();return {ok:true,text:'local-ocr'}},
 prepareVoiceInput:async(contextId)=>({contextId,preparationId:'mock-voice',model:'local',providerName:'Offline'}),
 requestVoiceMicrophonePermission:async()=>true, cancelVoiceInput:asyncCall('closeVoice'),transcribeVoiceInput:async()=>({contextId:id,text:'local voice preview'})
}
window.agentDesk=new Proxy(local,{get(o,k){if(k in o)return o[k];throw Error('Fixture blocked operation '+String(k))}})
Object.defineProperty(navigator,'clipboard',{value:{writeText:asyncCall('clipboard')}})
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[{stop:call('micStopped')}]})}})
window.MediaRecorder=class { static isTypeSupported(){return true} constructor(x,opts){this.mimeType=opts.mimeType} start(){this.state='recording'} stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['offline'],{type:'audio/webm'})});this.onstop?.()} }



import {createDefaultBusinessLines} from 'fold-lines'
import {businessLineTaskPrompt} from 'fold-prompt'
const line=createDefaultBusinessLines().find(item=>item.id==='assistant')
if(!line)throw Error('No assistant template in candidate')
marker.text=(zh?'整理季度报告。':'Summarize the quarterly report.')+'\n\n'+businessLineTaskPrompt(line,'')
const answer=items[1]
answer.blocks.unshift({type:'thinking',text:zh?'演示记录，供折叠控件复验。':'Test fixture for the disclosure widget.'})
items.splice(1,0,{id:'r',kind:'routing',providerId:'local-1',providerName:zh?'本机演示':'Offline demo',model:'local-ui-example',reason:zh?'本地模拟路由。':'Offline routing fixture.'})
items.push({id:'t',kind:'turn-result',isError:false,subtype:'success',durationMs:1450,costUsd:0,usage:meta.usage})
session.toolResults.file.content=zh?'本地预览已完成。':'Offline preview complete.'

window.mockLongResult=()=>useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,toolResults:{file:{content:'A'.repeat(4351)}}}}}))
window.mockInvalidViz=()=>{
  const fence=String.fromCharCode(96).repeat(3)
  useStore.setState(s=>({sessions:{demo:{...s.sessions.demo,items:[{id:'invalid',kind:'assistant',blocks:[{type:'text',text:fence+'caogen-viz\n{}\n'+fence}]}]}}}))
}
