import {createRoot} from 'react-dom/client'
import '../src/renderer/src/styles.css'
import {WelcomeLegacyDraftNotice} from '../src/renderer/src/components/experience/WelcomeLegacyDraftNotice'
import {useStore} from '../src/renderer/src/store'

const item={id:'A',sdkSessionId:'sdk-legacy',unassigned:true,cwd:'/fiction/legacy',createdAt:101}
const twin={...item,id:'B',createdAt:102}
const records=[item,twin]
const rawHome='separate home text'
const initial=useStore.getState()
const privateAtBoot=initial.welcomeDraft.text===''&&initial.welcomeForkPending
let forbidden=0,reason='same'
const reject=()=>{forbidden++; throw Error('unexpected external operation')}
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:reject,writeText:reject}})
window.agentDesk={
  createSession:reject,sendMessage:reject,openExternal:reject,
  listHistory:async()=>{
    if(reason==='replacement')return [item,{...twin,createdAt:200}]
    if(reason==='archive')return [item,{...twin,archived:true}]
    if(reason==='missing')return [twin]
    if(reason==='unavailable')throw Error('history not available')
    if(reason==='late')return new Promise(resolve=>{window.audit.resume=()=>resolve(records)})
    return records
  }
}
useStore.setState({history:records,createSession:reject,sendMessage:reject})
window.audit={
  safe:()=>privateAtBoot && !document.body.textContent.includes('unverified private draft') &&
    !document.querySelector('[data-welcome-pending-text]') && window.audit.noEffects(),
  noEffects:()=>!forbidden && !useStore.getState().welcomeDraft.forkFromSdkSessionId &&
    !useStore.getState().welcomeDraft.text.includes('unverified private draft') &&
    !document.querySelector('textarea,[contenteditable="true"]'),
  editHome:()=>useStore.getState().updateWelcomeDraft({text:rawHome}),
  storedBoth:()=>{const value=JSON.parse(localStorage.getItem('caogen.welcome-draft.v1'))
    return value?.draft?.text===rawHome&&value.pendingFork?.text===window.oldText},
  reason:value=>{reason=value},
  removeCandidate:()=>useStore.setState({history:[twin]}),
  reimport:()=>useStore.setState({history:records.slice()})
}
createRoot(document.getElementById('root')).render(<div className="welcome-compose-dock">
  <WelcomeLegacyDraftNotice zh={window.lang==='zh'}/>
</div>)
