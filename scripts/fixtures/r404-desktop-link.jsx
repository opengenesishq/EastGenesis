import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {desktopAssistApi} from '../../src/preload/desktop-assist'
import {useStore} from '../../src/renderer/src/store'
import DesktopAssistPanel from '../../src/renderer/src/components/desktop-assist/DesktopAssistPanel'
import {DesktopRecordFooter,useDesktopAssistEvents} from '../../src/renderer/src/components/desktop-assist/DesktopAssist'
import '../../src/renderer/src/styles.css'

const root=createRoot(document.getElementById('root'))
window.agentDesk={...desktopAssistApi,taskWindowSessionId:null}
function Surface(){
  useDesktopAssistEvents()
  const active=useStore(state=>state.activeId)
  const [open,setOpen]=useState(true)
  if(active)return <DesktopRecordFooter key={active} id={active} providerId="local" model="demo"/>
  return open?<DesktopAssistPanel seed="Private unrelated draft" providerId="local" model="demo" close={()=>setOpen(false)}/>:null
}
window.link={
  mount(language,provider){
    flushSync(()=>{
      useStore.setState({settings:{...useStore.getState().settings,language,driveMode:'core',
        guiAutomationEnabled:true,sandboxMode:'host',limitedFileExecutionEnabled:false},activeId:null,
        providers:[{...provider,name:'Offline fixture',engine:'local'}],sessions:{},
        syncSession:async id=>{useStore.setState({sessions:{[id]:{meta:{id,status:'idle',desktopAssistMode:'guide'}}}});return true},
        selectSession:activeId=>useStore.setState({activeId}),setShowCommandPalette:()=>{}})
      root.render(<Surface/>)
    })
  },
  unmount(){flushSync(()=>root.render(null))},
  state(){return {active:useStore.getState().activeId,phase:document.querySelector('[data-assist-phase]')?.dataset.assistPhase,
    practice:document.querySelector('[data-practice-state]')?.dataset.practiceState}}
}
