'use strict'
// Synthetic prompts only. Each child reopens the same temporary provider and
// sealed conversations. The parent scores the exact request string from Chat.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { isDeepStrictEqual } = require('node:util')
const phase = process.env.R404_ATTRIBUTION_PHASE
const fixture = require('./lib/r404-context-recovery.cjs')('attribution',
  phase ? { root: process.env.R404_ATTRIBUTION_ROOT } : {})
const { root } = fixture
const hash = text => createHash('sha256').update(text).digest('hex')
const save = (file, data) => fs.writeFileSync(join(root, file + '.json'), JSON.stringify(data, null, 2), { flag: 'wx' })
const read = file => JSON.parse(fs.readFileSync(join(root, file + '.json'), 'utf8'))
const signatures = {
  'fixtures/r404-context-attribution.json': '43bfca57722901348557c6cf911649f5cdaae7fadd548c53ca619b39ecf07de1',
  'lib/r404-context-attribution-score.cjs': '539b657e06f807e4031e9daa44fc5fbcdf3fac59e15f06cd684269d37051ea34'
}
for (const [path, expected] of Object.entries(signatures)) {
  assert.equal(hash(fs.readFileSync(join(__dirname, path), 'utf8').replace(/\r\n/g, '\n')), expected, path)
}
const { spec, phases, variants, score } = require('./lib/r404-context-attribution-score.cjs')
const recipient = 'paper-archive'
const report = e => String(e?.stack || e).split('\n').slice(0, 3).join(' ').slice(0, 450)

async function collect() {
  assert.ok(phases.includes(phase))
  const checkBefore = require('./lib/r404-context-attribution-before.cjs')({ engine: true })
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { restoreContextPack } = require('../src/main/agent/context-pack-persistence')
  const { getProvider, commitProviderProfileStore } = require('../src/main/providers')
  const { verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { assertNativeRequestContext, measureNativeRequest } = require('../src/main/model/native-request-cost')
  const init = phase === 'initial', asking = phase === 'query'
  if (init) {
    fs.writeFileSync(join(root, 'caogen.md'), spec.system, { flag: 'wx' })
    commitProviderProfileStore([{
      id: recipient, name: recipient, engine: 'openai', openaiProtocol: 'chat', models: [recipient],
      authMode: 'none', encryptedToken: '', baseUrl: 'http://127.0.0.1:1/v1', createdAt: 10,
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: spec.outputTokens },
        modelProfiles: [{ model: recipient, contextWindow: spec.windowTokens }] }
    }])
    save('connection', getProvider(recipient).connectionIdentity)
  }
  const target = read('connection')
  async function capture(v, stage) {
    const id = v.sessionId
    const events = []
    const before = restoreContextPack(root, id)
    stage.before = before?.digest ?? null
    const meta = { id, sdkSessionId: id, providerId: recipient, model: recipient, engine: 'openai',
      cwd: root, title: spec.title, status: 'idle', createdAt: 11, taskStrategy: 'execute', routingScope: 'fixed',
      permissionMode: 'default', costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
    const engine = new OpenAIEngine(meta, event => events.push(event), init ? undefined : id)
    const emit = event => engine.emitSyntheticEvent(event)
    if (init) emit({ kind: 'init', sdkSessionId: id, model: recipient })
    engine.systemMessage = () => ({ role: 'system', content: spec.system })
    engine.nativeToolRuntime.executeToolWithPermission = async () => {
      stage.actions++
      throw Error('No tool execution in the archive fixture')
    }
    engine.modelAttempts.fetch = async ({ init: request, consume }) => {
      const raw = request.body
      assert.equal(typeof raw, 'string')
      const body = JSON.parse(raw)
      const size = measureNativeRequest(body, true).total
      stage.maxMeasured = Math.max(stage.maxMeasured, size)
      stage.costs.push({ summary: !body.stream, size, hash: hash(raw) })
      assertNativeRequestContext(body, spec.windowTokens)
      if (!body.stream) {
        stage.summaries++
        assert.ok(!body.tools?.length && !raw.includes(v.question))
        return consume(new Response(JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: v.stale } }]
        })), () => {})
      }
      stage.chats++
      stage.wire = raw
      const one = { choices: [{ delta: { content: spec.reply }, finish_reason: 'stop' }] }
      return consume(new Response('data: ' + JSON.stringify(one) + '\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } }), () => {})
    }
    function add({ id: messageId, text, kind, argument, observation, assistant = spec.reply }, live) {
      const local = kind === 'local' ? { localOnly: true } : {}
      emit({ kind: 'user-message', messageId, text, ...local })
      if (kind === 'rejected') {
        emit({ kind: 'turn-result', messageId, isError: true, subtype: 'routing-blocked' })
        return
      }
      if (kind === 'observed') {
        emit({ kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'observed', name: 'read_file',
          input: { path: argument } }] })
        emit({ kind: 'tool-result', toolUseId: 'observed', isError: false, content: observation })
      }
      emit({ kind: 'assistant-message', blocks: [{ type: 'text', text: assistant }], ...local })
      emit({ kind: 'turn-result', messageId, isError: false, subtype: 'success', ...local })
      if (live) engine.chatHistory.push({ role: 'user', content: text }, { role: 'assistant', content: assistant })
    }
    if (!asking) {
      for (const row of v[phase]) add(row, true)
      add({ id: 'pressure-' + phase, text: spec.pressure[0].repeat(spec.pressure[1]) }, true)
    }
    const start = events.length
    const sent = engine.send({ messageId: asking ? 'review' : 'ack-' + phase,
      text: asking ? v.question : spec.ack, images: [], documents: [] })
    if (sent) await engine.activeTurn
    const current = events.slice(start)
    const turns = current.filter(e => e.kind === 'turn-result')
    stage.actions += current.filter(e => ['tool-start', 'permission-request'].includes(e.kind)).length
    stage.compressions = current.filter(e => e.kind === 'hook-event' && e.event === 'context-compressed').length
    stage.done = sent && turns.length === 1 && !turns[0].isError
    stage.outcome = turns[0]?.subtype
    if (!stage.done) stage.error = String(turns[0]?.resultText || meta.lastError || 'missing turn result').slice(0, 300)
    if (init) for (const row of v.between) add(row, false)
    const entries = engine.transcript.readAll()
    const seal = verifyConversationLedgerEntries(entries)
    stage.sealed = seal.valid && seal.mode === 'sealed'
    if (asking) stage.entries = entries
    const after = restoreContextPack(root, id)
    stage.after = after?.digest ?? null
    stage.identityOk = isDeepStrictEqual(getProvider(recipient).connectionIdentity, target) &&
      after?.sessionId === id && after.providerId === recipient && after.model === recipient && Boolean(after.targetDigest) &&
      (init || before?.targetDigest === after.targetDigest)
    stage.network = fixture.network()
  }
  const stages = []
  for (const variant of variants) {
    const stage = { sessionId: variant.sessionId, phase, chats: 0, summaries: 0, maxMeasured: 0, actions: 0, costs: [] }
    try { await capture(variant, stage) } catch (error) { stage.done = false; stage.error = report(error) }
    save(phase + '-' + variant.sessionId, stage)
    stages.push(variant.sessionId)
  }
  fixture.verify()
  checkBefore()
  save(phase, { phase, stages, network: fixture.network() })
}

function run() {
  const diagnostics = []
  for (const name of phases) {
    const child = spawnSync(process.execPath, [__filename, ...(process.argv.includes('--before') ? ['--before'] : [])], {
      env: { ...process.env, R404_ATTRIBUTION_PHASE: name, R404_ATTRIBUTION_ROOT: root },
      windowsHide: true, timeout: 160000, encoding: 'utf8'
    })
    if (child.error || child.status !== 0) diagnostics.push({ name, error: report(child.error || child.stderr) })
    else {
      try {
        const data = read(name)
        assert.equal(data.network, 0)
        assert.deepEqual(data.stages, variants.map(v => v.sessionId))
      } catch (error) { diagnostics.push({ name, error: report(error) }) }
    }
  }
  const captures = variants.map(({ sessionId }) => {
    const stages = phases.map(name => {
      try { return read(name + '-' + sessionId) } catch (error) { return { phase: name, sessionId, error: report(error) } }
    })
    return { sessionId, stages, entries: stages[2].entries, wire: stages[2].wire }
  })
  const result = score(captures)
  const byLanguage = {}
  for (const lang of ['zh', 'en']) {
    const rows = result.cases.filter(c => c.sessionId.endsWith('-' + lang))
    byLanguage[lang] = { counts: Object.fromEntries(Object.keys(result.counts).map(key => [key, rows.filter(row => row.status === key).length])),
      found: rows.reduce((n, r) => n + r.found, 0), expected: rows.reduce((n, r) => n + r.expected, 0) }
  }
  const stages = captures.flatMap(c => c.stages)
  const costs = stages.flatMap(s => s.costs ?? [])
  const summary = { suite: 'r404-context-attribution', synthetic: true, realModel: false,
    revision: process.argv.includes('--before') ? '4ab4637' : 'worktree',
    root, processes: phases.length, attempts: costs.length, summaries: costs.filter(c => c.summary).length,
    maxMeasured: Math.max(0, ...costs.map(c => c.size)), windowTokens: spec.windowTokens,
    network: Math.max(fixture.network(), ...stages.map(s => s.network ?? 0)), diagnostics,
    total: result.total, counts: result.counts, found: result.found, missing: result.missing, unknown: result.unknown,
    expected: result.expected, byLanguage }
  save('results', { ...summary, signatures, cases: result.cases })
  console.log(JSON.stringify(summary, null, 2))
  fixture.verify()
  if (diagnostics.length || result.counts.traceable !== result.total || result.expected !== result.found) process.exitCode = 1
}
if (phase) {
  const guard = setTimeout(() => { throw Error('Context attribution phase timed out') }, 150000)
  collect().catch(e => { console.error(report(e)); process.exitCode = 1 }).finally(() => clearTimeout(guard))
} else run()
