import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/codex-desktop-shell.css'
import { PendingChargeTasks, OwnPendingReview } from '../../src/renderer/src/components/workbench/PendingChargeTasks'
import { goalChargeNotice } from '../../src/shared/task-charge-types'

const root = createRoot(document.getElementById('root'))
window.forbidden = []
let serial = 0
const make = (id, title) => ({id,title,createdAt:111,workspaceId:'project',goalId:'goal',workItemId:'item-'+id,
  sdkSessionId:'sdk-'+id,status:'idle',cwd:'/isolated', engine:'openai',model:'test',businessLineId:'studio'})
const source = ({id,createdAt}) => ({sessionId:id,createdAt,pending:1})
window.mount = (mode, zh) => {
  const parent = make('origin','Origin')
  const child = make('active01','Review instruction · \u202E'+('Long-name'.repeat(6)))
  const historical = make('closed01','复核任务')
  const self = ['self','late-self','stale-self'].includes(mode)
  const state = window.caseData = {
    sessions:[parent,child],history:[historical],sources:self?[source(parent)]:[source(child),source(historical)],
    reads:0, histories:0, creates:[],opens:[],ownReads:0,budgets:0
  }
  const id = parent.id
  if (mode === 'duplicate') state.history.push({...historical,id:'alias'})
  if (mode === 'swapped') state.sessions[1].workspaceId='another'
  if (mode === 'missing') state.sources=[]
  const blocked = name => () => { window.forbidden.push(name); throw Error(name) }
  window.agentDesk = {
    taskWindowSessionId:self?id:undefined,
    listTaskCharges:async (owner,links) => {
      if (owner!==id) return blocked('sibling details')()
      const base = {sessionId:id,goalId:parent.goalId,workItemId:parent.workItemId,pending:self?1:0,reviewed:0,rows:[]}
      if (links) {
        state.reads++
        if (mode === 'hold' && state.reads === 2) await new Promise(resolve => { window.resume = resolve })
        if (mode === 'resolved' && state.reads > 1) state.sources=[]
        return structuredClone({...base,sources:state.sources})
      }
      state.ownReads++
      return {...base, rows:[{kind:'model',requestCode:'syn-1234',token:'not-visible-row-token',at:110,providerCode:'abc'}]}
    },
    listSessions:async () => structuredClone(state.sessions),
    listHistory:async () => {
      state.histories++
      if (mode === 'changed-history' && state.histories === 3) state.history[0].workItemId='reassigned'
      return structuredClone(state.history)
    },
    getTaskBudget:async owner => {
      if (owner!==id) return blocked('sibling budget')()
      state.budgets++
      return {sessionId:mode === 'stale-self' && state.budgets>1?'stale':id,
        state:'ready',goal:{id:parent.goalId,projectId:parent.workspaceId},
        workItemId:parent.workItemId,uncertainCount:mode === 'late-self' && state.budgets===1?0:1}
    },
    openTaskWindow:async session => { state.opens.push(session); return {available:true} },
    sendMessage:blocked('send'),sendMessageWithReceipt:blocked('send'),confirmTaskCharge:blocked('confirm')
  }
  window.chargeStore = {
    createSession:async (options,ui) => {
      state.creates.push({options,ui})
      const item = state.history.find(h=>h.sdkSessionId===options.resumeSdkSessionId)
      if (!item) throw Error('Unknown source')
      state.sessions.push({...item, ...(mode === 'rebound'?{workItemId:'different'}:{})})
      return item.id
    }
  }
  const action = mode==='switch'?'switch':'send'
  const message = goalChargeNotice(action,zh,mode!=='in-flight')
  const error = mode==='switch'?"Error invoking remote method 'sessions:setRoutingControl': Error: "+message
    : mode==='forged'?'bad prefix '+message:message
  document.documentElement.lang=zh?'zh-CN':'en'
  root.render(<div key={++serial} style={{width:'100%', maxWidth:720, padding:12, boxSizing:'border-box'}}>
    {self && <OwnPendingReview sessionId={id} zh={zh}/>}
    <div role="alert">{message}</div>
    <PendingChargeTasks sessionId={id} error={error} zh={zh}/>
  </div>)
}
window.unmount = () => root.render(null)
