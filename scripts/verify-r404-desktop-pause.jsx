import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {useStore} from '../src/renderer/src/store'
import {DesktopRecordFooter,useDesktopAssistEvents} from '../src/renderer/src/components/desktop-assist/DesktopAssist'
import '../src/renderer/src/styles.css'

const root=createRoot(document.getElementById('root'))
let receive,navigate,check,stopping,takeover,id,serial=0
const trace={checks:[],stops:[],takeovers:[],navigation:[],forbidden:[]}
const gate=()=>{let reject,resolve;const promise=new Promise((yes,no)=>{reject=no;resolve=yes});return {promise,reject,resolve}}
window.agentDesk=new Proxy({
  desktopAssistAvailable:true,taskWindowSessionId:null,
  onDesktopAssist(listener){receive=listener;return ()=>{receive=null}},
  onDesktopAssistReturn(listener){navigate=listener;return ()=>{navigate=null}},
  async checkDesktopPractice(key){trace.checks.push(key);check=gate();return check.promise},
  async stopDesktopPractice(key){trace.stops.push(key);stopping=gate();return stopping.promise},
  async takeOverDesktop(key){trace.takeovers.push(key);takeover=gate();return takeover.promise}
},{get:(api,key)=>key in api?api[key]:()=>{trace.forbidden.push(String(key));throw Error('Unexpected IPC')}})
function Record({active}){
  useDesktopAssistEvents()
  return <DesktopRecordFooter key={active} id={active} providerId="fixture" model="demo"/>
}
const mount=(active,language)=>{
  flushSync(()=>{
    const state=useStore.getState()
    useStore.setState({activeId:active,sessions:{[active]:{meta:{id:active,status:'idle',desktopAssistMode:'guide'}}},
      settings:{...state.settings,language},selectSession:key=>trace.navigation.push(key),setShowCommandPalette:()=>{}})
    root.render(<Record active={active}/>)
  })
}
const emit=(phase,sequence,data={},key=id)=>flushSync(()=>receive({phase,sequence,sessionId:key,at:Date.now(),...data}))
window.demo={
  ready:()=>!!receive,
  start(language,practice=false){
    id=language+'-'+(++serial)
    mount(id,language)
    emit('running',1)
    if(practice){
      emit('pointed',2,{verification:'shown',ref:'1.1'})
      emit('ended',3,{practice:'toggle',returnUntil:Date.now()+120000})
    }
    return id
  },
  switch(language){mount('elsewhere',language)},
  emit,returnTo:key=>navigate(key),
  settle:(what,success,value)=>{
    const signal={check,stopping,takeover}[what]
    if(success)signal?.resolve(value)
    else signal?.reject(Error('private transport details'))
  },
  snapshot(){
    const find=selector=>document.querySelector(selector)
    return {
      phase:find('[data-assist-phase]')?.dataset.assistPhase,
      check:find('[data-practice-state]')?.dataset.practiceState,
      canStop:!!find('[data-stop-practice]:enabled'),
      canReturn:!!find('[data-assist-return]:enabled'),
      canTakeOver:!!find('[data-assist-take-over]:enabled'),
      alert:find('.desktop-assist-progress [role=alert]')?.textContent,
      content:document.body.innerText,
      ...Object.fromEntries(Object.entries(trace).map(([name,calls])=>[name,calls.filter(item=>item===id).length])),
      forbidden:trace.forbidden
    }
  }
}
mount('initial','zh')
