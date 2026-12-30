// Appended to the archived goal exercise only in the disposable Chromium renderer.
const baseDesk = window.agentDesk
window.pending = {}
window.writes = []
window.records = []
window.replies = {}
window.store = useStore
window.waitForRelease = (kind: string) => new Promise<void>(resolve => { window.pending[kind] = () => { delete window.pending[kind]; resolve() } })
window.agentDesk = new Proxy(baseDesk, {
  get(target, k) {
    if (typeof k !== 'string' || k === 'then') return target[k]
    if (k === 'listSessionInputs') return async () => structuredClone(window.records)
    if (k === 'getTaskPlan') return async (sessionId) => {
      window.log.calls.push(k)
      const result = structuredClone(window.plan)
      if (window.replies.readDelay) { window.replies.readDelay = false; await window.waitForRelease('read') }
      if (window.replies.readError) throw Error('simulated plan read failure')
      return result
    }
    if (k === 'generateTaskPlan') return async (...args) => {
      window.log.calls.push(k)
      if (window.replies.generateFailure) throw Error('simulated plan generation failure')
      if (window.replies.oldGeneration) return structuredClone(window.plan)
      if (window.replies.foreignGeneration) return {...window.plan,sessionId:'other-task'}
      if (window.replies.wrongBinding) return {...window.plan,currentVersion:{...window.plan.currentVersion,binding:{...window.binding,goalId:'other-goal'}}}
      if (args[1].expectedGoalRevision===undefined) {
        const meta = window.store.getState().sessions[id].meta
        if (window.plan.currentVersion || args[1].objective!==window.firstVersion.objective || args[0]!==id) throw Error('expected first objective')
        const currentVersion={...window.firstVersion,binding:meta.goalId?window.binding:{sessionId:id}}
        window.plan={...window.plan,currentVersion,versions:[currentVersion],approvalStatus:'pending'}
        return structuredClone(window.plan)
      }
      const result=await target[k](...args)
      if (window.records.length && result.currentVersion) {
        result.currentVersion.requirementSource={goalRevision:2,eventId:window.replies.otherAmendment?'other-event':'event-2',contractDigest:'c'.repeat(64)}
      }
      return result
    }
    if (k === 'queueSessionInput') return async (...args) => {
      if (args[2].requirementRevisionIntent) {
        window.queued={id:args[1],...window.binding,payload:args[2],phase:'queued'}
        if (window.replies.wrongQueueOwner) return {...window.queued,goalId:'other-goal'}
        if (window.replies.holdQueue) await window.waitForRelease('queue')
        return window.queued
      }
      return target[k](...args)
    }
    if (k === 'applySessionInput') return async (...args) => {
      if (window.queued?.payload?.requirementRevisionIntent) {
        window.goal={...window.goal,revision:2,contract:{...window.goal.contract,successCriteria:['列出重复报名']}}
        window.item={...window.item,revision:2}
        const result={...window.queued,phase:'requirements_applied',requirementRevision:{goalRevision:2,workItemRevision:2,sourceEventId:'event-2'}}
        window.records=[result]
        return result
      }
      const result=await target[k](...args)
      result.goalRevision.sourceEventId='event-2'
      window.records=[result]
      return result
    }
    if (['approveTaskPlan','revokeTaskPlanApproval','dispatchApprovedTaskPlan','createTaskPlanVersion'].includes(k)) {
      return async (sessionId,payload) => {
        const plan=window.plan, current=plan.currentVersion
        window.writes.push({k,sessionId,version:payload.version,digest:payload.digest})
        if (sessionId!==id || (k!=='createTaskPlanVersion' && (payload.version!==current.version || payload.digest!==current.digest))) throw Error('simulated stale version rejected')
        if (window.replies.holdWrite) { window.replies.holdWrite=false;await window.waitForRelease('write') }
        if (window.replies.rejectWrite) throw Error('simulated write failed')
        if (k==='dispatchApprovedTaskPlan') {
          if (plan.approvalStatus!=='approved'||plan.approvedDigest!==payload.digest) throw Error('unapproved task dispatch!')
          if (window.replies.dispatchMissing) return {status:'unknown'}
          return {executionId:'simulated',status:'waiting',reused:false,taskCount:1}
        }
        if (k==='createTaskPlanVersion') {
          const next={...current,...payload,id:'version-2',version:2,digest:'d'.repeat(64)}
          window.plan={...plan,currentVersion:next,versions:[current,next],approvedVersion:undefined,approvedDigest:undefined,approvalStatus:'pending'}
        } else if (k==='approveTaskPlan') {
          if (window.replies.wrongDigest) return {...plan,approvalStatus:'approved',approvedVersion:current.version,approvedDigest:'e'.repeat(64)}
          window.plan={...plan,approvalStatus:'approved',approvedVersion:current.version,approvedDigest:current.digest}
        } else window.plan={...plan,approvalStatus:'pending',approvedVersion:undefined,approvedDigest:undefined}
        return structuredClone(window.plan)
      }
    }
    return target[k]
  }
})
const originalMount=window.mount
window.testMount = (options) => {
  originalMount({task:false,home:false,approvalStatus:'pending',defaultStrategy:'plan',...options})
  const state=useStore.getState(),session=state.sessions[id]
  window.firstVersion=window.plan.currentVersion
  session.meta={...session.meta,taskStrategy:options.strategy||'plan',status:options.status||'idle'}
  window.item.acceptanceSpec=[]
  if (options.empty || options.plain) window.plan={sessionId:id,approvalStatus:'not_created',versions:[],approvalEvents:[]}
  if (options.plain) delete session.meta.goalId,delete session.meta.workspaceId,delete session.meta.workItemId
  if (options.foreign) window.plan.currentVersion.binding={...window.binding,workspaceId:'different-workspace'}
  if (options.goalStale) {
    window.records=[{id:'changed',...window.binding,phase:'goal_revised',goalRevision:{sourceEventId:'event-2',goalRevision:2}}]
    window.goal={...window.goal,revision:2,objective:'只核对重复报名。'}
  }
  if (options.termsStale) {
    window.records=[{id:'change-later',...window.binding,phase:'requirements_applied',requirementRevision:{sourceEventId:'event-3',goalRevision:3}},{id:'change-earlier',...window.binding,phase:'goal_revised',goalRevision:{sourceEventId:'event-2',goalRevision:2}}]
    window.goal={...window.goal,revision:3}
    window.plan.currentVersion.requirementSource={eventId:'event-2',goalRevision:2}
  }
  if (options.long) {
    session.items.push(...Array.from({length:90},(_,index)=>({kind:'user',id:'u2-'+index,text:'Line '+index+' · '+'测试长对话。'.repeat(20)})))
    window.plan.currentVersion.steps.push(...Array.from({length:10},(_,index)=>({...window.plan.currentVersion.steps[0],id:'s-'+index,title:'Review step '+index+' '+'a'.repeat(240)})))
  }
  useStore.setState({
    settings:{...state.settings,theme:options.theme || 'light',language:options.language || 'zh'},
    sessions:{[id]:{...session}},taskPlans:options.plain ? {} : {[id]:window.plan}
  })
}
