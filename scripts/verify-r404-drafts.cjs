'use strict'
// Pure Node. Exercise the actual draft stores, receipt handling and composer hooks
// with isolated DOM events, in-memory storage, an explicit hook lifecycle and fake IPC.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve, dirname, relative } = require('node:path')
const { execFileSync } = require('node:child_process')
const { Socket } = require('node:net')
const { transformSync } = require('esbuild')
const { Module } = require('node:module')
let network = 0
global.fetch = Socket.prototype.connect = () => { network++; throw Error('Network disabled') }
const root = resolve(__dirname, '../src/renderer/src')
const before = process.argv.includes('--before')
const revision = '6280d82dcb66'
function source(path) {
  if (!before) return readFileSync(path, 'utf8')
  const file = relative(resolve(__dirname, '..'), path).replaceAll('\\', '/')
  return execFileSync('git', ['show', revision + ':' + file], { cwd: root, encoding: 'utf8', windowsHide: true })
}
const state = { settings: { language: 'zh', followUpBehavior: 'queue' }, providers: [], projectWorkspaces: [] }
const useStore = Object.assign(select => select(state), { getState: () => state })
const items = new Map()
let reads = 0, denied = false, full = false
const storage = {
  get length() { return items.size },
  key: index => [...items.keys()][index] ?? null,
  getItem(key) { reads++; if (denied) throw Error('read failed'); return items.get(key) ?? null },
  setItem(key, value) { if (full) throw Error('write failed'); items.set(key, value) },
  removeItem(key) { items.delete(key) }
}
let nextTimer = 0
const timers = new Map()
const later = (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id }
const advance = ms => {
  for (const [id, job] of [...timers]) if (job.ms <= ms && timers.delete(id)) job.fn()
}
const cancel = id => timers.delete(id)
const calls = [], queued = [], copies = []
const api = {
  listSessionInputs: async () => [],
  previewOutboundContext(id, payload) {
    const answer = Promise.withResolvers()
    calls.push({ ...answer, id, payload })
    return answer.promise
  },
  async queueSessionInput(sessionId, id, payload, options) {
    queued.push({ sessionId, id, payload, options })
    return { id, sessionId, phase: 'queued' }
  },
  async saveDraftCopy(...args) { copies.push(args); return 'saved' }
}
global.window = Object.assign(new EventTarget(), { localStorage: storage, agentDesk: api,
  setTimeout: later, clearTimeout: cancel, setInterval: later, clearInterval: cancel })

// No browser. Run hooks in declaration order and flush effects on commit.
let host
const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
function slot() { const i = host.index++; return host.cells[i] ??= {} }
const hooks = {
  useState(start) {
    const cell = slot()
    if (!('value' in cell)) cell.value = typeof start === 'function' ? start() : start
    cell.update ??= fn => { cell.value = typeof fn === 'function' ? fn(cell.value) : fn }
    return [cell.value, cell.update]
  },
  useMemo(fn, deps) {
    const cell = slot()
    if (!same(cell.deps, deps)) { cell.deps = deps; cell.value = fn() }
    return cell.value
  },
  useCallback(fn, deps) { return hooks.useMemo(() => fn, deps) },
  useRef(start) { return hooks.useMemo(() => ({ current: start }), []) },
  useEffect(fn, deps) {
    const cell = slot()
    if (!same(cell.deps, deps)) {
      cell.deps = deps
      host.effects.push(() => { cell.cleanup?.(); cell.cleanup = fn() })
    }
  }
}
hooks.useLayoutEffect = hooks.useEffect
const instances = []
function mount(fn) {
  const instance = { cells: [], effects: [] }
  instances.push(instance)
  return (...args) => {
    host = instance
    instance.index = 0
    const result = fn(...args)
    instance.effects.splice(0).forEach(effect => effect())
    return result
  }
}
const jsx = (type, props) => ({ type, props })
const loaded = new Map()
function load(file, extra = '') {
  const path = resolve(root, file)
  if (loaded.has(path)) return loaded.get(path)
  const mod = new Module(path)
  mod.require = id => {
    if (id === 'react') return hooks
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx }
    if (id === '../store' || id === '../../store') return { useStore }
    if (id.endsWith('/task-plan-sync')) return { notifyTaskReview() {} }
    if (id === './OutboundContextPreview') return load('components/OutboundContextPreview.tsx')
    if (/\/(?:composer-(draft-inbox|draft-persistence|send-recovery|draft-transient)|task-window-context|session-follow-up|requirement-revision-events|attachment-types)$/.test(id)) {
      return load(resolve(dirname(path), id + '.ts'))
    }
    if (id.endsWith('design-system')) return { EGButton: 'button', EGNotice: 'notice' }
    if (path.endsWith('.tsx')) return {} // unused visual components
    throw Error('Unexpected dependency ' + id)
  }
  mod._compile(transformSync(source(path) + extra, {
    format: 'cjs', loader: 'tsx', jsx: 'automatic', target: 'node24'
  }).code, path)
  loaded.set(path, mod.exports)
  return mod.exports
}
const persist = load('store/composer-draft-persistence.ts')
const recover = load('store/composer-send-recovery.ts')
const inbox = load('store/composer-draft-inbox.ts')
const { useSessionComposerDraft } = load('components/composer/useSessionComposerDraft.ts')
const { useSessionInputs } = load('components/composer/useSessionInputs.ts')
const { useComposerOutboundPreview } = load('components/Composer.tsx', '\nexport { useComposerOutboundPreview }')
const { default: Overflow } = load('components/composer/ComposerOverflowNotice.tsx')
const { useComposerSubmission } = load('components/composer/useComposerSubmission.ts')
const { sendActiveSessionMessage } = load('store/session-send.ts')
const key = 'caogen.composer-drafts.v1'
const behaviorKey = id => 'caogen.follow-up-behavior:' + id
const event = (id, source = 'message') => ({ kind: 'turn-result', isError: true, subtype: 'routing-blocked',
  ...(source !== 'tool' ? { messageId: id } : {}),
  ...(source ? { contextOverflow: { messageId: id, source, used: 12001, limit: 12000 } } : {}) })
const draft = { text: '  原文 ✍️\n不得发出，仅列变更。  ',
  images: [{ id: 'im', hash: 'a'.repeat(64), bytes: 5, name: 'photo.png', mime: 'image/png', path: 'opaque-image' }],
  documents: [{ id: 'doc', hash: 'b'.repeat(64), bytes: 6, name: 'file.txt', mime: 'text/plain', dataClass: 'S2', path: 'opaque-document' }] }
const tick = () => new Promise(resolve => setImmediate(resolve))
const results = []
async function check(name, run) {
  try { await run(); results.push({ name, ok: true }) }
  catch (error) { results.push({ name, ok: false, reason: error.message.slice(0, 180) }) }
  finally {
    denied = full = false
    instances.splice(0).forEach(({ cells }) => cells.forEach(cell => cell.cleanup?.()))
    items.clear()
    timers.clear()
    calls.length = queued.length = copies.length = 0
  }
}
function buttons(tree, result = {}) {
  if (Array.isArray(tree)) tree.forEach(item => buttons(item, result))
  if (tree?.props) {
    const action = tree.props['data-overflow-action']
    if (action) result[action] = tree.props
    buttons(tree.props.children, result)
  }
  return result
}
const workflow = id => {
  const render = mount(useSessionComposerDraft)
  render(id)[1](draft.text)
  const clear = render(id)[2]
  const tracker = recover.trackComposerSend(id, draft, 'optimistic')
  return { render, clear, tracker, accept() { assert.equal(tracker.accept(id), true); clear(draft.text) } }
}
async function run() {
  for (const source of ['message', 'history', 'tool', 'request']) await check('recovery-' + source, () => {
    const id = 'recover-' + source, task = workflow(id)
    task.accept()
    assert.equal(recover.settleComposerSend(id, event(id + '-other', source)), undefined)
    assert.equal(task.render(id)[0], '')
    assert.equal(recover.settleComposerSend(id, event(id, source)), source === 'tool' ? undefined : 'optimistic')
    assert.equal(task.render(id)[0], draft.text)
    assert.equal(persist.readComposerDraft(storage, id), '')
    const additions = inbox.takeComposerDraftAdditions(id)
    assert.equal(additions.length, 1)
    assert.equal(additions[0].payload.images[0].hash, draft.images[0].hash)
    assert.equal(additions[0].imageNames.im, draft.images[0].name)
    assert.deepEqual(additions[0].payload.documents, draft.documents)
    assert.equal(task.render('different')[0], '')
    assert.equal(task.render(id)[0], draft.text)
    recover.settleComposerSend(id, event(id, source))
    assert.equal(inbox.takeComposerDraftAdditions(id).length, 0)
  })
  await check('late-delivery-cannot-replace-recovery', () => {
    const id = 'delivery', task = workflow(id)
    task.accept()
    recover.settleComposerSend(id, event(id))
    let refused = false
    try { persist.appendPersistentComposerDraft(storage, id, '旁路交付', 'receipt') } catch { refused = true }
    assert.equal(task.render(id)[0], draft.text)
    assert.ok(refused)
    assert.equal(persist.readComposerDraft(storage, id), '')
    task.render(id)[1](draft.text + ' edited')
    assert.equal(persist.appendPersistentComposerDraft(storage, id, '旁路交付', 'receipt').duplicate, false)
    assert.equal(task.render(id)[0], draft.text + ' edited\n\n旁路交付')
    assert.equal(persist.appendPersistentComposerDraft(storage, id, '旁路交付', 'receipt').duplicate, true)
  })
  for (const early of [false, true]) await check('routing-rejection-after-edit-' + (early ? 'early' : 'late'), () => {
    const id = 'edit-' + early, task = workflow(id)
    if (!early) task.accept()
    task.render(id)[1]('new text')
    recover.settleComposerSend(id, event(id, null))
    if (early) assert.equal(task.tracker.accept(id), false)
    assert.equal(task.render(id)[0], 'new text')
    assert.equal(inbox.hasPendingComposerDraftAdditions(id), false)
    const notice = recover.composerOverflow(id)
    assert.deepEqual(notice?.staged, draft)
    assert.equal(notice.unverifiedId, undefined)
    recover.appendOverflowDraft(id, notice, 'new text')
    assert.equal(task.render(id)[0], 'new text\n\n' + draft.text)
    assert.equal(inbox.takeComposerDraftAdditions(id).length, 1)
  })
  await check('unverified-copy-after-review-only', async () => {
    const id = 'unknown', task = workflow(id)
    task.accept()
    task.render(id)[1]('do not replace')
    recover.settleComposerSend(id, { kind: 'turn-result', isError: true, subtype: 'error' })
    const render = mount(Overflow)
    const props = { sessionId: id, text: task.render(id)[0], notice: recover.composerOverflow(id),
      images: [], documents: [], zh: true, busy: false }
    const before = buttons(render(props))
    assert.ok(!before.append && !before['save-original'] && !before.dismiss)
    before.review.onClick()
    const reviewed = buttons(render(props))
    assert.ok(reviewed.append && reviewed['save-original'])
    reviewed['save-original'].onClick()
    await tick()
    assert.deepEqual(copies, [[id, draft.text]])
    assert.deepEqual(recover.composerOverflow(id)?.staged, draft)
    assert.equal(task.render(id)[0], 'do not replace')
    assert.equal(inbox.hasPendingComposerDraftAdditions(id), false)
  })
  await check('failed-send-keeps-text-and-both-files', async () => {
    const id = 'ipc-error', task = workflow(id)
    task.tracker.cancel()
    let snapshot = { activeId: id, settings: state.settings, sessions: { [id]: { meta: { status: 'idle' }, items: [] } } }
    const store = { getState: () => snapshot, nextId: () => 'optimistic', setState: fn => { snapshot = { ...snapshot, ...fn(snapshot) } } }
    let sends = 0, cleared = false, errors = []
    api.sendMessageWithReceipt = async () => { sends++; return { accepted: false, reason: 'waiting for review' } }
    const original = structuredClone(draft)
    const form = mount(useComposerSubmission)({ ...draft, attachments: draft.images,
      sendMessage: input => sendActiveSessionMessage(store, input, draft), onAccepted: () => { cleared = true },
      onError: error => errors.push(error) })
    await Promise.all([form.submit(), form.submit()])
    assert.equal(sends, 1)
    assert.ok(!cleared && errors.includes('waiting for review'))
    assert.deepEqual(draft, original)
    assert.equal(task.render(id)[0], original.text)
    assert.deepEqual(snapshot.sessions[id], { meta: { status: 'idle' }, items: [] })
  })
  await check('deletion-cancels-late-recovery', () => {
    const id = 'deleted', task = workflow(id)
    task.accept()
    persist.deleteComposerDrafts(storage, [id])
    recover.settleComposerSend(id, event(id))
    assert.equal(task.render(id)[0], '')
    assert.equal(inbox.hasPendingComposerDraftAdditions(id), false)
    assert.equal(recover.composerOverflow(id), undefined)
  })
  await persistenceChecks()
  await previewChecks()
  await queueChecks()
  console.log(JSON.stringify({ revision: before ? revision : 'worktree',
    passed: results.filter(item => item.ok).length, total: results.length, network, results }, null, 2))
  if (network || results.some(item => !item.ok)) process.exitCode = 1
}
async function persistenceChecks() {
  await check('unrelated-deletion-preserves-delivery-receipts', () => {
    const id = 'delivery-history'
    persist.appendPersistentComposerDraft(storage, id, 'delivered', 'completed')
    persist.writeComposerDraft(storage, id, '')
    persist.deleteComposerDrafts(storage, ['another-deleted'])
    assert.equal(persist.appendPersistentComposerDraft(storage, id, 'delivered', 'completed').duplicate, true)
    assert.equal(persist.readComposerDraft(storage, id), '')
  })
  for (const mode of ['denied', 'corrupt', 'full']) await check('store-preserves-other-drafts-' + mode, () => {
    const id = 'failure-' + mode
    persist.writeComposerDraft(storage, 'other', 'untouched')
    if (mode === 'corrupt') items.set(key, items.get(key).slice(0, -2))
    const backup = items.get(key)
    denied = mode === 'denied'
    full = mode === 'full'
    persist.writeComposerDraft(storage, id, 'new edit')
    denied = full = false
    assert.equal(items.get(key), backup)
    assert.equal(persist.readComposerDraft(storage, id), 'new edit')
    assert.equal(persist.draftWriteFailed(id), true)
    items.delete(key)
    persist.writeComposerDraft(storage, id, 'retry')
    assert.equal(persist.readComposerDraft(storage, id), 'retry')
    assert.equal(persist.draftWriteFailed(id), false)
  })
  await check('delivery-denied-no-false-receipt', () => {
    persist.writeComposerDraft(storage, 'untouched', 'untouched')
    const backup = items.get(key)
    denied = true
    assert.throws(() => persist.appendPersistentComposerDraft(storage, 'append', 'delivered', 'id'))
    assert.equal(items.get(key), backup)
  })
  await check('oversized-survives-navigation-and-receipt', () => {
    const render = mount(useSessionComposerDraft)
    const huge = '📑'.repeat(100001) + '完整末尾'
    render('huge')[1](huge)
    const clear = render('huge')[2]
    assert.equal(render('other')[0], '')
    assert.equal(render('huge')[0].length, huge.length)
    assert.equal(items.has(key), false)
    render('huge')[1]('later')
    render('huge')[1](huge)
    clear(huge)
    assert.equal(render('huge')[0].length, huge.length)
    assert.equal(render('huge')[0].endsWith('完整末尾'), true)
  })
  await check('negative-flush-and-late-completion', async () => {
    const id = 'flush', old = Promise.withResolvers(), timeout = global.setTimeout
    global.setTimeout = later
    try {
      api.flushDraftStorage = async () => false
      persist.writeComposerDraft(storage, id, 'denied')
      advance(250); await tick()
      assert.equal(persist.draftWriteFailed(id), true)
      api.flushDraftStorage = () => old.promise
      persist.writeComposerDraft(storage, id, 'old')
      advance(250)
      api.flushDraftStorage = async () => true
      persist.writeComposerDraft(storage, id, 'new')
      advance(250); await tick()
      old.reject(Error('late failure'))
      await tick()
      assert.equal(persist.draftWriteFailed(id), false)
      assert.equal(persist.readComposerDraft(storage, id), 'new')
    } finally { global.setTimeout = timeout; delete api.flushDraftStorage }
  })
}
function manifest(call, model, patch = {}) {
  const attachments = [
    ...call.payload.images.map(file => ({ ...file, kind: 'image_attachment', id: 'message:image:' + file.id, dataClass: 'S2' })),
    ...call.payload.documents.map(file => ({ ...file, kind: 'document_attachment', id: 'message:document:' + file.id }))
  ]
  return { schemaVersion: 1, sessionId: call.id, blocked: false, blockReasons: [], dataClasses: ['S2'],
    receiver: { locality: 'local', providerId: 'provider', model },
    outboundPreviewDigest: 'sha256:' + 'f'.repeat(64),
    items: attachments.map(file => ({ ...file, decision: 'included', digest: 'sha256:' + file.hash })), ...patch }
}
async function preview() {
  const model = 'alpha', meta = { model, id: 'a', providerId: 'provider', createdAt: 1 }
  const provider = { id: 'provider', activeKeyId: 'current', configuredKeyId: 'default', ready: true, credentialSelectable: true,
    authorization: { status: 'authorized', accountId: 'work', method: 'oauth' } }
  state.providers = [provider]
  const payload = structuredClone(draft), render = mount(useComposerOutboundPreview)
  const read = () => render(meta.id, { meta }, payload.text, payload.images, payload.documents)
  const initial = read()
  initial.checkNow(); initial.checkNow()
  advance(180)
  assert.equal(calls.length, 1)
  calls[0].resolve(manifest(calls[0], model)); await tick()
  assert.equal(read().allowed, true)
  return { read, provider, meta, payload }
}
async function previewChecks() {
  await check('idle-same-attachment-metadata', async () => {
    const { read, payload, meta } = await preview()
    for (let i = 0; i < 40; i++) {
      meta.contextTokens = i
      payload.images = structuredClone(payload.images)
      payload.documents = structuredClone(payload.documents)
      read()
      advance(180)
    }
    assert.equal(calls.length, 1)
    assert.equal(read().allowed, true)
  })
  const changes = {
    'same-id-reopened': ({ meta }) => { meta.createdAt++ },
    'active-key': ({ provider }) => { provider.activeKeyId = 'fallback' },
    revoked: ({ provider }) => { provider.authorization.status = 'revoked' },
    'changed-account': ({ provider }) => { provider.authorization.accountId = 'private' },
    'document-class': ({ payload }) => { payload.documents = [{ ...payload.documents[0], dataClass: 'S3' }] },
    'attachment-updated': ({ payload }) => { payload.images = [{ ...payload.images[0], hash: 'c'.repeat(64) }] },
    'route-changed': ({ meta }) => { meta.model = 'beta' },
    'session-changed': ({ meta }) => { meta.id = 'b' },
    'text-changed': ({ payload }) => { payload.text += '修订' }
  }
  for (const [name, change] of Object.entries(changes)) await check('invalidate-' + name, async () => {
    const task = await preview()
    change(task)
    const result = task.read()
    assert.ok(result.pending && !result.allowed && !result.manifest)
    advance(180)
    assert.equal(calls.length, 2)
    calls[1].reject(Error('synthetic denied')); await tick()
    assert.equal(task.read().error, 'outboundCheckFailed')
  })
  await check('stale-allow-after-switch-back-and-timeout', async () => {
    const { read, meta } = await preview()
    meta.id = 'b'; read().checkNow()
    meta.id = 'a'; read().checkNow()
    assert.equal(calls.length, 3)
    calls[1].resolve(manifest(calls[1], meta.model)); await tick()
    assert.equal(read().pending, true)
    advance(10000)
    assert.equal(read().error, 'outboundCheckTimeout')
    calls[2].resolve(manifest(calls[2], meta.model)); await tick()
    assert.equal(read().allowed, false)
    read().retry(); read().checkNow()
    const wrong = manifest(calls[3], meta.model)
    wrong.items[0].digest = 'sha256:' + '0'.repeat(64)
    calls[3].resolve(wrong); await tick()
    assert.equal(read().error, 'outboundCheckFailed')
  })
}
function changed(id) {
  window.dispatchEvent(Object.assign(new Event('storage'), { key: behaviorKey(id), storageArea: storage }))
}
async function queueChecks() {
  await check('idle-no-followup-storage-polling', async () => {
    const render = mount(useSessionInputs)
    reads = 0
    render('idle', false)
    await tick()
    for (let i = 0; i < 80; i++) render('idle', false)
    assert.equal(reads, 1)
  })
  await check('followup-denied-fails-closed', () => {
    const render = mount(useSessionInputs)
    denied = true
    const result = render('restricted', true)
    assert.equal(result.behavior, 'manual')
    assert.ok(result.error)
  })
  await check('cross-window-withdrawal-overrides-old-choice', async () => {
    const id = 'revoke', render = mount(useSessionInputs)
    render(id, true).setBehavior('pause_and_apply')
    const old = render(id, true)
    assert.equal(old.behavior, 'pause_and_apply')
    storage.setItem(behaviorKey(id), 'manual')
    changed(id)
    assert.equal(render(id, true).behavior, 'manual')
    await assert.rejects(old.queue({ text: 'old' }))
    assert.equal(queued.length, 0)
    await render(id, true).queue({ text: 'fresh' }, true)
    assert.equal(queued.length, 1)
    assert.equal(queued[0].options.followUpBehavior, 'manual')
  })
  await check('unwritable-manual-choice-never-arms-queue', () => {
    const id = 'behavior-write-failed', render = mount(useSessionInputs)
    full = true
    render(id, true).setBehavior('manual')
    const current = render(id, true)
    assert.equal(current.behavior, 'manual')
    assert.ok(current.error)
  })
  await check('newer-queue-receipt-outlives-older-response', async () => {
    const id = 'receipt-race', render = mount(useSessionInputs), original = api.queueSessionInput
    const key = 'caogen.session-input-request.v1:' + id
    const next = JSON.stringify({ id: 'newer', payload: 'another' })
    api.queueSessionInput = async (...args) => {
      const response = await original(...args)
      storage.setItem(key, next)
      return response
    }
    try { await render(id, true).queue({ text: 'first' }); assert.equal(storage.getItem(key), next) }
    finally { api.queueSessionInput = original }
  })
  for (const action of ['session-switch', 'manual-revocation', 'revoke-restore', 'receiver', 'other-receipt']) await check('queue-recheck-' + action, async () => {
    const id = 'waiting-' + action, render = mount(useSessionInputs)
    const key = 'caogen.session-input-request.v1:' + id
    storage.setItem(key, JSON.stringify({ id: 'previous', payload: 'different' }))
    const before = render(id, true)
    const saved = Promise.withResolvers(), list = api.listSessionInputs
    api.listSessionInputs = () => saved.promise
    try {
      let current = true
      const pending = before.queue({ text: 'new', outboundPreviewDigest: 'synthetic' }, false, () => current)
      if (action === 'session-switch') { render('b', true); render(id, true) }
      else if (action === 'receiver') current = false
      else if (action === 'other-receipt') storage.setItem(key, JSON.stringify({ id: 'newer', payload: 'other' }))
      else {
        storage.setItem(behaviorKey(id), 'manual'); changed(id)
        if (action === 'revoke-restore') { storage.setItem(behaviorKey(id), 'queue'); changed(id) }
        render(id, true)
      }
      saved.resolve([{ id: 'previous', sessionId: id }])
      await assert.rejects(pending)
      assert.equal(queued.length, 0)
      assert.equal(JSON.parse(storage.getItem(key)).id, action === 'other-receipt' ? 'newer' : 'previous')
    } finally { api.listSessionInputs = list }
  })
}
run().catch(error => { console.error(error); process.exitCode = 1 })
