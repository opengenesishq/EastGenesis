// Appended to the baseline GOAL-01 fixture. Two Chromium pages share the same in-memory IPC stand-in.
import { controlGoalExecution } from './src/renderer/src/components/workbench/goal-continuation-controls'
const originalDesk=window.agentDesk
const mediated=['getProjectGoal','updateProjectGoal','getTaskBudget','listRoutines','listRoutineRuns','createRoutine','updateRoutine','runRoutineNow','clearSessionGoalMode','listSupervisorRuns','claimSupervisorControlLease','pauseSupervisorRun','resumeSupervisorRun']
window.agentDesk = new Proxy(originalDesk, {get(target,key){
  if(!mediated.includes(key))return target[key]
  return async (...args) => {
    window.log.calls.push(key)
    return window.sharedIPC(key,...args)
  }
}})
window.mountGoalMode = (task) => {
  window.mount({task,home:false,comparison:false,approvalStatus:'approved',defaultStrategy:'execute'})
  const session=useStore.getState().sessions[id]
  session.meta={...session.meta,createdAt:100}
  useStore.setState({sessions:{[id]:{...session}}})
}
window.changeStrategy = (strategy) => {
  const session=useStore.getState().sessions[id]
  useStore.setState({sessions:{[id]:{...session,meta:{...session.meta,taskStrategy:strategy}}}})
}
window.simulateControl = async action => {
  try {await controlGoalExecution(useStore.getState().sessions[id].meta,'run01',action,true);return 'ok'}
  catch(cause){return String(cause)}
}
