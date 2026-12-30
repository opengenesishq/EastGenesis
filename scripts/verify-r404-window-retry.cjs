'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const { dirname, join, relative, sep } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { fixture, text, submitted, matrix, score } = require('./fixtures/r404-window-retry-score.cjs')
const stream = require('./lib/r404-memory-stream.cjs')
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const phase = process.env.R404_WINDOW_RETRY_PHASE
if (phase) assert.ok(['live', 'restart'].includes(phase))
const offline = require('./lib/r404-context-recovery.cjs')('window-retry',
  phase ? { root: process.env.R404_WINDOW_RETRY_ROOT } : {})
const { root } = offline
const baseline = '1680162a', before = process.argv.includes('--before'), repo = dirname(__dirname)
const write = (file, data) => fs.writeFileSync(join(root, file + '.json'), JSON.stringify(data), { flag: 'wx' })
const read = file => JSON.parse(fs.readFileSync(join(root, file + '.json'), 'utf8'))
const sha = value => createHash('sha256').update(value).digest('hex')
for (const [file, hash] of [
  ['r404-window-retry.json', '99027141342e581e3bc38767f22bb901c23910e5fc74a1d56e1056f188159883'],
  ['r404-window-retry-score.cjs', '4df833ab0df0507da654cba4ec4dec16aea60a0602c11a9914ddc2e45777b24f']
]) assert.equal(sha(fs.readFileSync(join(__dirname, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n')), hash)
for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']) delete process.env[key]
const source = path => before ? execFileSync('git', ['show', baseline + ':' + relative(repo, path).split(sep).join('/')],
  { cwd: repo, encoding: 'utf8', windowsHide: true }) : fs.readFileSync(path, 'utf8')
const isEmpty = slot => !slot.text && !slot.images.length && !slot.documents.length
const records = []
const add = (id, evidence, detail) => records.push({ id, evidence, detail })
function recordError(order, error) {
  const detail = (error.stack ?? String(error)).slice(0, 350)
  for (const { id } of matrix.filter(item => item.id.startsWith(order + '.') && !records.some(r => r.id === item.id))) {
    records.push({ id, error: detail })
  }
}

async function collect() {
  require('tsx/esm/api').register()
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { rejectedDraftSequences } = require('../src/main/conversation-ledger-replay')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { previewOutboundContext, assertOutboundDraftCurrent, assertOutboundAttachmentsCurrent } =
    require('../src/main/project-workspace/outbound-context-policy')
  const files = require('../src/main/attachmentOps')
  require('../src/main/providerHealth').configureProviderHealthDir(root)
  getSettings().autoSkillLearningEnabled = false
  const live = phase === 'live'
  const workspace = id => join(root, 'folio-work-' + id)
  if (live) {
    // Prevent automatic parent-project discovery inside the repository's
    // temporary directory. Each synthetic project owns its own instructions.
    for (const { id } of [fixture.other, ...fixture.cases]) {
      fs.mkdirSync(workspace(id))
      fs.writeFileSync(join(workspace(id), 'caogen.md'), 'Synthetic museum register.', { flag: 'wx' })
    }
    const { id } = createProvider({ name: 'Museum folio', baseUrl: 'http://127.0.0.1:1/v1', engine: 'openai',
      authMode: 'none', openaiProtocol: 'chat', models: [fixture.model, fixture.nextModel],
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: fixture.reserve },
        modelProfiles: [[fixture.model, fixture.window], [fixture.nextModel, fixture.nextWindow]].map(([model, contextWindow]) =>
          ({ model, contextWindow, capabilities: ['text', 'tools', 'vision', 'coding'] })) } })
    write('connection', { id, connection: getProvider(id).connectionIdentity })
  }
  const { id: providerId, connection } = read('connection')
  assert.deepEqual(getProvider(providerId).connectionIdentity, connection)
  const tasks = {}, sessions = {}
  const sample = id => ({ id, sdkSessionId: id, providerId, model: fixture.model, engine: 'openai', createdAt: Date.now(),
    cwd: workspace(id), title: 'Archive folio', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default', costUsd: 0,
    digitalWorkerBinding: { kind: 'unscoped' } })
  for (const row of fixture.cases) {
    const { id } = row
    const properties = live ? sample(id) : listHistory().find(h => h.id === id)
    if (!properties) continue
    const meta = { ...properties, status: 'idle', usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
    const run = live ? {
      schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing', revision: 1, attempt: 1,
      recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt, steps: [], toolExecutions: [],
      effects: [], digitalWorkerBinding: meta.digitalWorkerBinding
    } : (await getTaskSnapshot(id, root)).run
    if (live) await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
    taskRuntimeRegistry.set(id, run)
    const events = []
    const engine = new OpenAIEngine(meta, e => events.push(e), live ? undefined : id)
    if (live) engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model: fixture.model })
    engine.nativeToolRuntime.executeToolWithPermission = async () => { throw Error('No tools in this probe') }
    tasks[id] = { engine, events, row, attempts: [], run }
    sessions[id] = { meta, items: [] }
  }
  const ledger = id => {
    const entries = readTranscriptEntriesStrict(id)
    const audit = verifyConversationLedgerEntries(entries), rejected = rejectedDraftSequences(entries)
    const users = entries.filter(e => e.event.kind === 'user-message')
    const acceptedUsers = users.filter(e => !rejected.has(e.seq)).map(e => e.event.text)
    const refusedUsers = users.filter(e => rejected.has(e.seq)).map(e => e.event.text)
    const answers = entries.filter(e => e.event.kind === 'assistant-message').map(e =>
      e.event.blocks.filter(block => block.type === 'text').map(block => block.text).join('')).filter(Boolean)
    const tools = entries.filter(e => ['tool-start', 'tool-result', 'permission-request'].includes(e.event.kind)).length
    return { sealed: audit.valid && audit.mode === 'sealed', acceptedUsers, refusedUsers, answers, tools }
  }
  const deny = global.fetch
  const requests = [], sends = []
  async function invoke(id, payload, stage) {
    const { row, engine, events, attempts } = tasks[id]
    const start = events.length
    const m = { id: [id, stage, attempts.length].join('-'), stage, requests: [], audits: [] }
    attempts.push(m)
    sends.push(m.id)
    assertOutboundDraftCurrent(engine.meta, payload, 'empty')
    assertOutboundAttachmentsCurrent(id, root, payload)
    global.fetch = async (url, init) => {
      requests.push(m.id)
      m.requests.push({ url: String(url), wire: init.body })
      assertNativeRequestContext(init.body, engine.meta.model === fixture.model ? fixture.window : fixture.nextWindow)
      assert.equal(m.requests.length, 1)
      const response = stage === 'accepted' ? row.reply : stage === 'manual' ? row.replyAfter : row.final
      return stream('chat', 'resp_' + m.id, response, undefined, engine.meta.model)
    }
    try {
      m.accepted = engine.send({ ...payload, messageId: m.id })
      if (m.accepted) await engine.activeTurn
    } finally { global.fetch = deny }
    const current = events.slice(start)
    m.result = current.findLast(e => e.kind === 'turn-result')
    m.answer = current.filter(e => e.kind === 'assistant-message').flatMap(e => e.blocks.filter(b => b.type === 'text').map(b => b.text)).join('')
    m.audits = current.filter(e => e.event === 'outbound-response').map(e => e.outboundResponse)
    sessions[id].meta = engine.meta
    return m
  }
  if (!live) {
    const automatic = requests.length
    for (const row of fixture.cases) {
      const { id } = row
      if (!tasks[id]) continue
      const previous = ledger(id)
      const exactAccepted = previous.acceptedUsers.at(-1) === submitted(row)
      if (!exactAccepted) continue
      const result = await invoke(id, { text: row.question, images: [], documents: [] }, 'restart')
      add(row.order + '.restart', { ...result, id: tasks[id].engine.meta.id, exactAccepted, sealed: previous.sealed,
        automatic }, result.result?.isError ? result.result.resultText : undefined)
    }
    offline.verify()
    write(phase, { records, network: offline.network() })
    return
  }
  async function originalDraft(row) {
    const folder = workspace(row.id)
    const path = join(folder, 'insert.md')
    fs.writeFileSync(path, row.document, { flag: 'wx' })
    const destination = files.sessionImageAttachmentsRoot(root, row.id)
    const image = await files.saveImageAttachmentBytes(Buffer.from(fixture.image, 'base64'), destination, { mime: 'image/png' })
    const document = await files.persistPreparedDocumentAttachment(await files.prepareDocumentAttachmentFile(path, folder), destination)
    assert.ok(image.ok && document.ok)
    const { ok: _image, ...photo } = image
    const { ok: _document, ...page } = document
    return { text: row.draft ?? text(row), images: [{ ...photo, name: 'photo.png' }], documents: [page] }
  }
  const originals = {}
  for (const row of [fixture.other, ...fixture.cases]) originals[row.id] = await originalDraft(row)
  for (const id of [fixture.other.id, ...fixture.guards]) sessions[id] = { meta: { ...sample(id), status: 'idle' }, items: [] }
  const save = require('./lib/r404-window-copy.cjs')(root, sessions)
  let stage, pause, latest
  const send = async (id, payload) => {
    const result = latest = await invoke(id, payload, stage)
    if (pause === 'early' && result.result) app.settle(id, result.result)
    return { accepted: result.accepted, sessionId: id, messageId: result.id }
  }
  const app = require('./lib/r404-window-composer.cjs')({ sessions, send, save: save.save, source })
  const otherOriginal = originals[fixture.other.id]
  app.activate(fixture.other.id)
  app.insert(otherOriginal)
  const check = id => previewOutboundContext(tasks[id].engine.meta, root, app.payload())
  const counts = () => ({ requests: requests.length, sends: sends.length, exports: app.copies.length })
  const since = point => ({ requests: requests.length - point.requests, sends: sends.length - point.sends, exports: app.copies.length - point.exports })
  let delayed
  async function flow(row) {
    const { id, order } = row, original = originals[id]
    const task = tasks[id], { engine } = task
    const record = (phase, evidence, detail) => add(order + '.' + phase, evidence, detail)
    const initial = await invoke(id, { text: row.initial, images: [], documents: [] }, 'accepted')
    record('accepted', initial, initial.result?.isError ? initial.result.resultText : undefined)
    app.activate(id, row.zh)
    app.insert(original)
    const start = counts(), turns = []
    const small = async (timing, label) => {
      const preview = await check(id)
      const point = counts()
      stage = label
      pause = timing
      latest = undefined
      await app.submit(preview, timing === 'between' ? () => app.settle(id, latest.result) : undefined)
      const r = latest
      if (!r) return false
      turns.push({ id: r.id, result: r.result, audits: r.audits.length, ...since(point) })
      if (timing === 'late') {
        if (row.edit) app.type(row.edit)
        app.activate(fixture.other.id)
        if (r.result) app.settle(id, r.result)
      }
      return true
    }
    await small(order === 'early' ? 'early' : 'late', 'short')
    if (order === 'race') {
      app.activate(id, row.zh)
      await small('between', 'second-short')
    }
    delayed ??= latest?.result
    record('refused', { turns }, turns.map(turn => turn.result?.contextOverflow?.source ?? turn.result?.resultText).join(' / '))
    const other = app.activate(fixture.other.id)
    const slot = app.activate(id, row.zh)
    const staged = app.overflow(id)?.staged
    record('return', { slot, staged, original, other, otherOriginal, otherNotice: Boolean(app.overflow(fixture.other.id)), ...since(start) })
    const durable = app.durable(id)
    const attempts = [], point = counts()
    const name = staged ? 'save-original' : 'save'
    for (const mode of ['cancelled', 'exists', 'failed', 'saved']) {
      save.select(id, mode)
      const state = JSON.stringify([app.slot(), app.overflow(id)])
      const result = await app.exportAction(name)
      if (!result) break
      attempts.push({ ...result, unchanged: state === JSON.stringify([app.slot(), app.overflow(id)]) })
    }
    record('copy', { durable, attempts, existing: save.existing(), file: save.content(id), ...since(point) },
      !attempts.length && durable !== text(row) ? 'No copy action for this recovered draft' : undefined)
    if (staged) app.action('append')?.()
    const oldDigest = (await check(id)).outboundPreviewDigest
    const change = counts()
    await engine.setModel(fixture.nextModel, providerId)
    sessions[id].meta = engine.meta
    const next = await check(id)
    let staleRejected = false
    try { assertOutboundDraftCurrent(engine.meta, { ...app.payload(), outboundPreviewDigest: oldDigest }, 'empty') }
    catch (error) { staleRejected = error.code === 'OUTBOUND_CONTEXT_STALE' }
    record('switch', { oldDigest, newDigest: next.outboundPreviewDigest, staleRejected, model: engine.meta.model,
      slot: app.slot(), original, ...since(change) })
    // Do not manufacture a successful retry from a lost draft or send a partial one.
    if (app.slot().text !== submitted(row) || !app.slot().documents.length || !app.slot().images.length) return
    latest = undefined
    stage = 'manual'
    pause = 'late'
    const click = counts()
    await app.submit(next, undefined, true)
    const result = latest
    if (result?.result) app.settle(id, result.result)
    record('manual', { requests: [], audits: [], ...result, sends: since(click).sends },
      result?.result?.isError ? result.result.resultText : undefined)
    const empty = isEmpty(app.slot())
    const evidence = { ...ledger(id), empty, other: app.activate(fixture.other.id), otherOriginal }
    record('record', evidence)
    upsertHistory(sessionHistoryEntry(engine.meta))
    const transcript = readTranscriptEntriesStrict(id)
    await saveTaskSnapshot(buildTaskSnapshot({ meta: engine.meta, run: task.run, transcript, lastSeq: transcript.at(-1).seq,
      eventCount: transcript.length, reason: 'important-event' }), root)
  }
  for (const row of fixture.cases) {
    try { await flow(row) } catch (error) { recordError(row.order, error) }
  }
  const guard = async (id, work) => {
    try { add('guard.' + id, await work(id)) }
    catch (error) { records.push({ id: 'guard.' + id, error: String(error.stack).slice(0, 230) }) }
  }
  await guard('oversized', async id => {
    const point = counts(), huge = '审'.repeat(fixture.oversized)
    app.activate(id)
    app.type(huge)
    save.select(id, 'saved')
    const response = await app.exportAction('save')
    return { result: response?.result, saved: save.content(id), unchanged: app.slot().text === huge,
      persisted: app.persisted(huge), ...since(point) }
  })
  for (const label of ['invalid-unicode', 'wrong-window', 'changed-owner']) await guard(label, async id => {
    const started = save.dialogs()
    save.select(id === 'wrong-window' ? fixture.other.id : id, id)
    const result = await save.save(id, id === 'invalid-unicode' ? 'broken\ud800' : 'Temporary example')
    return { result, dialogs: save.dialogs() - started, written: save.written(id) }
  })
  await guard('unverified', async id => {
    const point = counts()
    app.activate(id)
    const original = originals[fixture.cases[0].id]
    const tracker = app.recover.trackComposerSend(id, { text: original.text, images: [], documents: [] }, 'optimistic')
    tracker.accept('own-submission')
    app.settle(id, { kind: 'turn-result', subtype: 'error', isError: true })
    const beforeReview = Boolean(app.action('save-original'))
    save.select(id, 'saved')
    app.action('review')?.()
    const beforeClick = since(point).exports > 0
    await app.exportAction('save-original')
    return { beforeReview, beforeClick, saved: save.content(id), unchanged: app.overflow(id)?.staged?.text === original.text,
      ...since(point) }
  })
  await guard('resolved', async () => {
    const { id } = fixture.cases[0]
    const point = counts()
    app.activate(id)
    assert.ok(delayed)
    app.settle(id, delayed)
    app.settle(id, delayed)
    const slot = app.slot()
    return { empty: !slot.text, attachments: slot.images.length + slot.documents.length, staleNotice: !!app.overflow(id), ...since(point) }
  })
  offline.verify()
  write(phase, { network: offline.network(), records, attempts: Object.values(tasks).map(task => task.attempts.map(attempt =>
    ({ id: attempt.id, accepted: attempt.accepted, result: attempt.result?.subtype, wires: attempt.requests.length }))) })
}

function main() {
  if (process.argv.includes('--changes')) {
    return require('./lib/r404-window-changes.cjs')(source).then(checks => {
      const result = { suite: 'r404-window-changes', root, version: before ? baseline : 'current', total: checks.length,
        passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).map(c => c.name) }
      offline.verify()
      write('results', { ...result, checks })
      console.log(JSON.stringify(result))
      if (result.passed !== 9 || result.total !== 9) process.exitCode = 1
    }).catch(e => { console.error(e); process.exitCode = 1 })
  }
  for (const name of ['live', 'restart']) {
    const child = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], { windowsHide: true,
      encoding: 'utf8', timeout: 180000, env: { ...process.env, R404_WINDOW_RETRY_PHASE: name, R404_WINDOW_RETRY_ROOT: root } })
    if (child.error || child.status !== 0) {
      console.error(root, name, child.error || child.stderr.slice(-1400))
      process.exitCode = 1
      break
    }
    const data = read(name)
    assert.equal(data.network, 0)
    records.push(...data.records)
  }
  const rows = score(records), passed = rows.filter(r => r.status === 'passed').length
  const summary = { suite: 'r404-window-retry', root, version: before ? baseline : 'current', total: rows.length, passed,
    failed: rows.filter(r => r.status === 'failed').length, indeterminate: rows.filter(r => r.status === 'indeterminate').length }
  write('results', { ...summary, rows })
  offline.verify()
  console.log(JSON.stringify(summary))
  if (passed !== 38 || records.length !== 38 || rows.length !== matrix.length) {
    process.exitCode = 1
    console.error(rows.filter(r => r.status !== 'passed').slice(0, 6))
  }
}
if (phase) collect().catch(e => { console.error(e); process.exitCode = 1 })
else main()
