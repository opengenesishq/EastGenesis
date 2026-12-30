import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/codex-desktop-shell.css'
import '../../src/renderer/src/components/desktop-assist/desktop-assist.css'
import Panel from '../../src/renderer/src/components/desktop-assist/DesktopAssistPanel'
import { practiceInstruction } from '../../src/shared/desktop-practice-handoff'
if (!crypto.randomUUID) crypto.randomUUID=()=> 'offline'
const root=createRoot(document.getElementById('root'))
const target={key:'local',app:'Example',title:'Sample window'}
const rect={x:0,y:0,width:100,height:60}
const controls=[
  {ref:'1.1',role:'CheckBox',label:'Blue sample',state:'Off',actions:['toggle'],rect},
  {ref:'1.2',role:'Button',label:'Private other control',actions:['invoke'],rect}
]
let revision=0, order=0
window.now=1800000000000
Date.now=()=>window.now
window.advance=(ms,event)=>{
  window.now+=ms
  if(event==='visibilitychange')document.dispatchEvent(new Event(event))
  else if(event)window.dispatchEvent(new Event(event))
}
const picture=document.createElement('canvas')
picture.width=180
picture.height=80
const view=()=>({target,controls,width:180,height:80,revision:String(++revision),preview:picture.toDataURL(),
    capturedAt:Date.now()-(window.age||0),truncated:false})
const sample=()=>({id:'local-check',phase:'watching',marks:['pending'],remainingMs:52000})
window.forbidden=[]
window.agentDesk=new Proxy({
  listDesktopTargets:async()=>[target],
  releaseDesktopTarget:async()=>{},
  observeDesktopTarget:async()=>{
    window.reads++
    if(window.badRead)throw Error('No window')
    if(window.waitForUser)await new Promise(resolve=>window.resume=resolve)
    return view()
  },
  onDesktopChecklistStop:()=>()=>{},
  startDesktopChecklist:async()=>sample(),
  pollDesktopChecklist:async()=>sample(),
  reviewPracticeStep:async({mode,goal})=>({mode,goal,view:{...view(),controls:controls.slice(0,1),preview:undefined},
    instruction:practiceInstruction(goal,mode,window.testStore.settings.language==='zh')}),
  startDesktopAssist:async req=>{
    window.submitted.push(req)
    if(window.slowSend)await new Promise(resolve=>window.releaseSend=resolve)
    throw Error('Review again')
  }
},{get:(s,k)=>k in s?s[k]:async()=>window.forbidden.push(String(k))})
window.present=(language,theme)=>{
  window.reads=0
  window.submitted=[]
  window.waitForUser=window.badRead=window.slowSend=false
  window.age=0
  window.resume=window.releaseSend=undefined
  window.testStore={settings:{language,guiAutomationEnabled:true,sandboxMode:'host'},
    providers:[{id:'fixture',name:'Local',ready:true,baseUrl:'http://127.0.0.1:1234',models:['demo']}]}
  document.documentElement.lang=language
  document.documentElement.dataset.theme=theme
  root.render(<Panel key={++order} seed="" close={()=>window.forbidden.push('close')}/>)
}
