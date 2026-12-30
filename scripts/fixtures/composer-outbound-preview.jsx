// Bundled only by composer-outbound-preview-required.mjs. No main process,
// provider, desktop profile, OS clipboard or network is available here.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/conversation-layout.css'
import { useStore } from '../../src/renderer/src/store'
import { appendComposerDraft } from '../../src/renderer/src/store/composer-draft-inbox'
import Composer from '../../src/renderer/src/components/Composer'

const state = useStore.getState
// Synthetic 24 × 24 PNG. No filesystem or clipboard access.
const imagePreview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAAfUlEQVR4nO3RrQ2AQAyG4S7EFgzBDsyCY4RzjIXB4JFc0qSilP7c1ZCQvPoR3wf7eaUEP4QdZcS6IFJE69NQ2kbh14Z5SYCqgnVBpIjWtG4uiCnMqgpmQKJCFimKBbqCMUi0wFSclhcyrQCkWzFIscLQm9UCiVYj9LTaIWbdj/nTcem+yZwAAAAASUVORK5CYII='
const fixture = window.sample = {
  previews: [], sends: [], queues: [], stops: [], records: [], forbidden: [],
  emit(event, id = state().activeId, seq, eventId) {
    state().handleEvent(id, event, seq ?? (state().sessions[id]?.lastSeq ?? 0) + 1, eventId)
  },
  users(id = state().activeId) {
    return state().sessions[id].items.filter(item => item.kind === 'user').map(item => item.text)
  },
  meta(patch) {
    const { activeId, sessions } = state()
    this.emit({ kind: 'meta', meta: { ...sessions[activeId].meta, ...patch } })
  },
  settings(patch) {
    useStore.setState({ settings: { ...state().settings, ...patch } })
  },
  provider(patch) {
    useStore.setState({ providers: state().providers.map(item => item.id === patch.id ? { ...item, ...patch } : item) })
  },
  switch(id) { flushSync(() => useStore.setState({ activeId: id })) },
  attach(kind, id = state().activeId, patch = {}) {
    const payload = { text: '' }
    const hash = (kind === 'image' ? 'a' : kind === 'S2' ? 'b' : 'c').repeat(64)
    const base = { id: kind, hash, path: kind + '.local', bytes: 42, createdAt: 'fixture', ...patch }
    if (kind === 'image') payload.images = [{ ...base, mime: 'image/png' }]
    else payload.documents = [{ name: 'notes.md', ...base, mime: 'text/plain; charset=utf-8', dataClass: kind }]
    appendComposerDraft(id, { payload, imageNames: { [base.id]: 'screen.png' }, imagePreviews: { [base.id]: imagePreview } })
  },
  fill(value) {
    const input = document.querySelector('.composer-input')
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  },
  reply(index, overrides = {}) {
    const read = this.previews[index]
    const { text, images, documents } = read.payload
    const items = [...(text ? ['user_prompt'] : []), 'project_resource'].map(kind => ({
        kind, decision: 'included', label: 'DO_NOT_RENDER'
      }))
    for (const [type, attachments] of [['image', images], ['document', documents]]) {
      for (const attachment of attachments) items.push({
        kind: type + '_attachment', decision: 'included', label: 'DO_NOT_RENDER',
        id: 'message:' + type + ':' + attachment.id, digest: 'sha256:' + attachment.hash,
        bytes: attachment.bytes, dataClass: attachment.dataClass ?? 'S2'
      })
    }
    const blocked = documents.some(doc => doc.dataClass === 'S3') || !!overrides.blocked
    read.resolve({
      schemaVersion: 1, sessionId: read.id, receiver: {
        providerId: read.providerId, providerName: 'Demo', model: read.model, locality: 'local',
        endpointOrigin: 'DO_NOT_RENDER'
      },
      outboundPreviewDigest: read.digest,
      items: [...items, { kind: 'project_resource', decision: 'excluded' }],
      dataClasses: blocked ? ['S2', 'S3'] : ['S2'], scopeCompleteness: 'partial',
      blocked, blockReasons: blocked ? ['请移除受限附件。'] : [],
      routingMayChangeReceiver: true, failoverAllowed: false, ...overrides
    })
  }
}

const api = {
  taskWindowSessionId: null,
  async saveDraftCopy(id, text) {
    fixture.saved = { id, text }
    return fixture.saveResult ?? 'saved'
  },
  async reviewSessionSources(id) {
    fixture.reviewId = id
    fixture.reviewCount = (fixture.reviewCount ?? 0) + 1
    return { notes: [{ seq: 17, sentence: 2, text: fixture.reviewText ?? '经办人改为陆遥。', topics: ['owner','changed'] }],
      replayLimits: { turns: 2, units: 1, clippedUserSeqs: [32] },
      omitted: 0, truncated: false, omittedReceipts: 0, receipts: [] }
  },
  previewOutboundContext(id, payload) {
    const { model, providerId } = state().sessions[id].meta
    const digest = 'sha256:' + (fixture.previews.length + 1).toString(16).padStart(64, '0')
    return new Promise((resolve, reject) => fixture.previews.push({ id, payload, model, providerId, digest, resolve, reject }))
  },
  async listSessionInputs(id) { return fixture.records.filter(record => record.sessionId === id) },
  async queueSessionInput(sessionId, id, payload, options) {
    const record = { id, sessionId, payload, phase: 'queued' }
    if (options.followUpBehavior !== 'manual' || fixture.forceArmed) {
      record.followUp = { state: 'armed', behavior: 'queue' }
    }
    fixture.queues.push({ sessionId, id, payload, options })
    fixture.records.push(record)
    return record
  },
  async sendMessageWithReceipt(sessionId, payload) {
    const messageId = fixture.receiptMessageId ?? 'message-' + (fixture.sends.length + 1)
    fixture.sends.push({ sessionId, messageId, payload })
    if (fixture.sendMode === 'reject') return { accepted: false }
    if (fixture.sendMode === 'throw') throw Error('IPC disconnected')
    if (fixture.sendMode === 'hold') await new Promise(resolve => { fixture.release = resolve })
    if (fixture.sendMode === 'early') {
      fixture.emit({ kind: 'turn-result', isError: true, subtype: 'routing-blocked', messageId }, sessionId)
    }
    return { accepted: true, sessionId, messageId }
  },
  async listHistory() { return [] },
  async listToolCapabilityGrants() { return [] },
  async getPreparationPermission(sessionId) { return { sessionId, status: 'revoked', allowedWriteTools: [] } },
  async getTaskExecutionAuthority() { return { status: 'revoked', allowedWriteTools: [], pathPatterns: [] } }
}
window.agentDesk = new Proxy(api, {
  get(target, key) {
    if (key in target || typeof key !== 'string' || key === 'then') return target[key]
    if (key.startsWith('on')) return () => () => {}
    return () => { fixture.forbidden.push(key); throw Error('Unexpected IPC ' + key) }
  }
})
function task(id) {
  return { meta: {
    id, status: 'idle', model: 'demo-model', routingScope: 'provider', providerId: 'sample',
    engine: 'openai', title: id, taskStrategy: 'execute', contextTokens: 0
  }, items: [], toolResults: {}, runningTools: {}, pendingPermissions: [], lastSeq: 0 }
}
useStore.setState({
  activeId: 'a', sessions: Object.fromEntries(Array.from('abcdefghijklmnopq', id => [id, task(id)])),
  providers: [{ id: 'sample', name: 'Demo', engine: 'openai', models: ['demo-model'] }],
  settings: { ...state().settings, language: 'zh', followUpBehavior: 'queue' },
  interrupt: async id => { fixture.stops.push(id ?? state().activeId) },
  hydrateTaskRecoveryCandidates: async () => {}
})
function Scene() {
  const running = useStore(s => s.sessions[s.activeId]?.meta.status === 'running')
  return <div className="app"><div className="chat" style={{ justifyContent: 'flex-end', height: '100vh' }}>
    <Composer running={running} />
  </div></div>
}
createRoot(document.querySelector('#root')).render(<Scene />)
