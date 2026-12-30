// Synthetic desktop state. The only allowed submit target is the local test process.
import React from 'react'
import { createRoot } from 'react-dom/client'
import 'highlight.js/styles/github-dark.css'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import { useStore } from '../../src/renderer/src/store'
import { useThemeEffect } from '../../src/renderer/src/theme'
import AppListView from '../../src/renderer/src/components/AppListView'
import TaskWindowApp from '../../src/renderer/src/TaskWindowApp'

const id = 'original'
const root = createRoot(document.getElementById('root')!)
const noop = () => {}
const log = { submissions: [], rejected: [], forkCalls: [] }
window.log = log
window.agentDesk = new Proxy({}, {
  get(_, key) {
    if (typeof key !== 'string' || key === 'then') return
    if (key === 'taskWindowSessionId') return window.isTask ? id : null
    if (key.startsWith('on')) return () => noop
    return async (...args) => {
      switch (key) {
        case 'getPersonalTaskSubmission': return window.receipts?.get(args[0]) ?? null
        case 'listHistory': return window.archive ? [window.archive] : []
        case 'submitPersonalTask': {
          const data = args[0]
          log.submissions.push({ taskStrategy: data.taskStrategy, route: data.routingScope, line: data.businessLineId })
          return await window.intercept(data)
        }
        case 'getTaskWindowState': return { sessionId: id, available: true, alwaysOnTop: false }
        case 'getTaskPlan': return { sessionId: id, versions: [], approvalStatus: 'not_created', approvalEvents: [] }
        case 'getStudioResultSnapshot': return { state: 'empty', scope: { sessionId: id }, artifacts: [], acceptances: [] }
        case 'getPreparationPermission': return { sessionId: id, status: 'revoked', revision: 1 }
        case 'getTaskExecutionAuthority': return { status: 'revoked', revision: 1, bindingDigest: 'mock', pathPatterns: [], allowedCommandPatterns: [], allowedWriteTools: [] }
        case 'listTaskActivity': return { snapshotId: 'test', unreadCount: 0, items: [] }
        case 'previewOutboundContext': return { sessionId: args[0], outboundPreviewDigest: 'sha256:' + 'a'.repeat(64),
          receiver: { providerId: 'local', model: 'auto', locality: 'local' }, items: [], dataClasses: [], blocked: false, blockReasons: [] }
      }
      if (key.startsWith('list')) return []
      log.rejected.push(key)
      throw Error('Unexpected IPC ' + key)
    }
  }
})
function Home({ language }) {
  useThemeEffect()
  return <div className="app"><AppListView activeId={null} experienceMode="assistant" hasActive={false}
    language={language} showNewSession onExperienceModeChange={noop} /></div>
}
window.mount = ({ task, settings, inherited, fork, prompt, credential }) => {
  window.isTask = task
  const initial = useStore.getState()
  const now = Date.now()
  const meta = {
    id, cwd: 'C:/Synthetic', title: '原任务', status: 'idle', taskStrategy: 'view', engine: 'local',
    providerId: 'local', model: 'auto', routingScope: 'provider', usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
    contextTokens: 0, costUsd: 0, createdAt: now - 120000, updatedAt: now - 10000
  }
  const session = { meta, items: [{ kind: 'user', id: 'original-1', text: '原任务' }], streamThinking: '',
    streamText: '', toolResults: {}, runningTools: {}, pendingPermissions: [] }
  const local = { id: 'local', engine: 'local', name: '本地模型', models: ['small'], ready: true, hasToken: false, authMode: 'none' }
  const providers = credential === 'account' ? [{ ...local, engine: 'openai', ready: false, authMode: 'api-key', credentialSelectable: true }]
    : credential === 'cooldown' ? [{ ...local, engine: 'openai', authMode: 'api-key', hasToken: true, credentialSelectable: false,
      credentialBlockedCode: 'cooldown', credentialRouteReason: '失败冷却中，请在本地时间 12:13:14 后重试',
      credentialRetryAt: Date.now() + 1800 }] : [local]
  const welcomeDraft = { ...initial.welcomeDraft, computeSelectionSource: 'user', routingMode: 'provider',
    providerId: 'local', cwd: meta.cwd, text: prompt, taskStrategy: inherited, forkFromSdkSessionId: fork ? 'original-sdk' : undefined }
  useStore.setState({
    settings: { ...initial.settings, defaultProviderId: 'local', ...settings }, providers, providersLoaded: true, projectsLoaded: true, projects: [],
    activeId: task ? id : null, order: task ? [id] : [], history: task ? [meta] : [], sessions: task ? { [id]: session } : {},
    showSettings: false, showNewSession: !task, hydrated: true, welcomeDraft,
    init: async () => {}, selectSession: noop, syncSession: async () => false, updateSettings: async () => {},
    refreshProviders: async () => {
      if (credential !== 'cooldown') throw Error('Unexpected catalog refresh')
      log.catalogRefreshes = (log.catalogRefreshes || 0) + 1
      useStore.setState({ providers: [{ ...local, credentialSelectable: true }] })
    },
    startSessionWithPrompt: async options => {
      log.forkCalls.push({ taskStrategy: options.taskStrategy, forkFromSdkSessionId: options.forkFromSdkSessionId })
      throw Error('Fork intercepted')
    },
    sendMessage: () => { log.rejected.push('sendMessage') }
  })
  window.check = () => ({
    activeId: useStore.getState().activeId,
    original: useStore.getState().sessions[id]?.meta.taskStrategy,
    configured: useStore.getState().settings.defaultTaskStrategy,
    draft: useStore.getState().welcomeDraft.text,
    ...log
  })
  window.updateStrategy = strategy => useStore.setState(state => ({settings: {...state.settings, defaultTaskStrategy: strategy}}))
  window.startLine = () => useStore.getState().startBusinessLineTask('assistant', prompt).catch(noop)
  root.render(<React.StrictMode>{task ? <TaskWindowApp sessionId={id} /> : <Home language={settings.language} />}</React.StrictMode>)
}

// Hold either asynchronous boundary while a real React welcome page changes.
window.setupReceipt = (scenario, text) => {
  const binding = { sessionId: 'receipt', workspaceId: 'p', goalId: 'g', workItemId: 'w' }
  const meta = { ...binding, id: binding.sessionId, status: 'idle', taskStrategy: 'plan', model: 'auto',
    providerId: '', routingScope: 'global', cwd: 'C:/Synthetic', sdkSessionId: 'archived' }
  const load = () => useStore.setState({ sessions: { [meta.id]: { meta, items: [], streamText: '', streamThinking: '',
    runningTools: {}, toolResults: {}, pendingPermissions: [], childResults: {}, lastSeq: 0 } } })
  window.receipts = new Map()
  window.phase = 'idle'
  window.selected = []
  window.changeTarget = () => {
    if (scenario === 'switch') {
      useStore.setState({ activeId: 'elsewhere' })
      useStore.setState({ activeId: null })
    } else if (scenario === 'switch-mode') {
      useStore.getState().updateWelcomeDraft({ localPlanOnly: undefined })
    } else useStore.getState().updateWelcomeDraft({ text: '下一条草稿' })
  }
  const wait = async stage => {
    window.phase = stage
    await new Promise(resolve => { window.advance = resolve })
  }
  useStore.setState({
    selectSession: id => window.selected.push(id),
    refreshProjects: async () => {},
    createSession: async (options, controls) => {
      window.reopened = { sdk: options.resumeSdkSessionId, activate: controls.activate }
      load()
      return meta.id
    },
    syncSession: async () => {
      window.syncs = (window.syncs ?? 0) + 1
      if (scenario === 'archive') { window.archive = meta; return false }
      if (scenario === 'failed-sync' && window.syncs === 1) return false
      if (scenario === 'edit-during-load' && window.syncs === 1) await wait('sync')
      load()
      return true
    }
  })
  useStore.getState().updateWelcomeDraft({ cwd: null, projectChoice: null, localPlanOnly: true, text })
  window.intercept = async data => {
    if (!data.localPlanOnly || data.taskStrategy !== 'plan' || data.providerId || data.routingScope || data.model) {
      log.rejected.push('non-local')
      throw Error('Expected a local plan')
    }
    const receipt = { clientRequestId: data.clientRequestId, status: 'planned', binding, revision: 2, messageId: 'm' }
    if (['edit','switch','switch-mode'].includes(scenario)) await wait('submit')
    if (scenario === 'retry' && log.submissions.length === 1) {
      window.retryId = data.clientRequestId
      return { ...receipt, status: 'not_sent' }
    }
    if (scenario === 'retry' && window.retryId !== data.clientRequestId) log.rejected.push('wrong-retry')
    if (scenario === 'wrong-receipt') return { ...receipt, status: 'submitted' }
    window.receipts.set(data.clientRequestId, receipt)
    return receipt
  }
  window.receiptState = () => ({
    ...window.check(), selected: window.selected, syncs: window.syncs ?? 0, reopened: window.reopened,
    pending: JSON.parse(localStorage.getItem('caogen.personal-task-submission.welcome.v1') ?? '{}').pending?.length ?? 0,
    local: !!useStore.getState().welcomeDraft.localPlanOnly
  })
}
