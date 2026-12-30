// Appended after the archived goal and action exercises, solely in a disposable browser.
const actionsBridge = window.agentDesk
window.agentDesk = new Proxy(actionsBridge, { get(target, key) {
  if (key !== 'dispatchApprovedTaskPlan') return target[key]
  return async (...args) => {
    const result = await target[key](...args)
    return { ...result, executionId: window.plan.expectedExecutionId }
  }
}})
window.planInput = (options, plans) => {
  window.testMount(options)
  const state = useStore.getState()
  window.plans = plans
  window.plan = plans[0]
  window.goal = { ...window.goal, objective: window.plan.currentVersion.objective }
  useStore.setState({
    settings: { ...state.settings, layout: { ...state.settings.layout, chatDensity: options.density } },
    taskPlans: { [id]: window.plan }
  })
}
window.planVersion = async (index, goal) => {
  window.goal = { ...window.goal, objective: goal }
  window.plan = window.plans[index]
  await useStore.getState().refreshTaskPlan(id)
  window.dispatchEvent(new CustomEvent('caogen:task-requirements-changed', { detail: { sessionId: id } }))
}
window.attachExecution = (version, dagVersion, parent, status) => {
  const state = useStore.getState(), session = state.sessions[id]
  const execution = {
    parentSessionId: parent, id: window.plans[version].expectedExecutionId, status, maxRetries: 0,
    dag: { id: window.plans[dagVersion].expectedExecutionId, title: 'Matrix', source: 'Fixture',
      complexity: 'single', tasks: [], createdAt: 1 },
    startedAt: 1, tasks: [], layers: []
  }
  useStore.setState({ sessions: { [id]: { ...session, taskDagExecution: execution } } })
}
