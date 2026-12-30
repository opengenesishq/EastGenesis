'use strict'
// node --import tsx scripts/verify-r404-route-restart.cjs
// Re-exercise the eight distinct routing conditions from the archived GUI
// script, without opening an app, listening on a port or using a real account.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { basename, dirname, join } = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const { Module } = require('node:module')
const { setImmediate: flush } = require('node:timers/promises')
const cases = {
  healthy: { scope: 'global', first: ['A1'], next: ['A1'] },
  global: { scope: 'global', limit: true, first: ['A1', 'B1'], next: ['B1'] },
  one: { scope: 'provider', pair: true, limit: true, first: ['A1', 'A2'], next: ['A2'] },
  several: { scope: 'provider', pair: true, multi: true, limit: true, first: ['A1', 'A2'], next: ['A2'] },
  manual: { scope: 'provider', manual: true, pair: true, limit: true, first: ['A1'], next: [] },
  fixed: { scope: 'fixed', limit: true, first: ['A1'], next: [] },
  exhausted: { scope: 'global', limit: true, all: true, first: ['A1', 'B1'], next: [] },
  expiry: { scope: 'global', limit: true, expires: true, first: ['A1', 'B1'], next: ['A1'] }
}
const marks = ['FIRST-599', 'TRACE-599', 'ASK-431', 'REPLY-431']
const hash = text => createHash('sha256').update(text).digest('hex')
const [phase, name, directory] = process.argv.slice(2)
const persistence = process.argv.includes('--sync') ? 'synchronous' : 'background'
async function capture() {
  assert(['first', 'next'].includes(phase) && Object.hasOwn(cases, name))
  const root = fs.realpathSync(directory)
  assert.equal(dirname(root), fs.realpathSync(os.tmpdir()))
  assert.match(basename(root), /^eg-route-stage-[A-Za-z0-9]{6}$/)
  const spec = cases[name], first = phase === 'first'
  const metadata = join(root, 'test-session.json')
  const prior = first ? undefined : JSON.parse(fs.readFileSync(metadata, 'utf8'))
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
    'CAOGEN_USER_DATA', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_HOME', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = root
  for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'CAOGEN_CONTEXT_WINDOW_TOKENS']) delete process.env[key]
  let network = 0, unexpected = 0, actions = 0
  const deny = () => { network++; throw Error('Unexpected network access') }
  const net = require('node:net')
  net.Socket.prototype.connect = net.Server.prototype.listen = require('node:dgram').Socket.prototype.send = deny
  global.fetch = deny
  // An isolated test vault recognizes only the three synthetic identifiers.
  const tokens = new Map(['A1', 'A2', 'B1'].map(label => [label, 'synthetic-' + hash(root + '/' + label)]))
  const identify = value => [...tokens].find(([, token]) => token === value)?.[0]
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) { const label = identify(value); assert(label); return Buffer.from(label) },
    decryptString(value) { const token = tokens.get(value.toString()); assert(token); return token }
  }
  const load = Module._load
  Module._load = function (id, ...args) {
    if (id === 'electron') return { app: { getPath: () => root, getAppPath: () => process.cwd(), isPackaged: false } }
    if (id.endsWith('/protected-storage-runtime')) return { protectedStorage }
    return load.call(this, id, ...args)
  }
  const p = require('../src/main/providers.ts')
  const { updateSettings, getSettings } = require('../src/main/settings.ts')
  const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
  const { verifyConversationLedgerEntries } = require('../src/main/transcript.ts')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry.ts')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot.ts')
  const { queryPersistedModelAttempts } = require('../src/main/task/model-attempt-api.ts')
  const { configureProviderHealthDir, flushProviderHealth, listHealth } = require('../src/main/providerHealth.ts')
  configureProviderHealthDir(root, undefined, persistence)
  const totals = () => listHealth().filter(r => r.successes + r.failures)
    .map(r => [r.providerId, r.successes, r.failures, r.circuitState, r.circuitOpenedAt ?? null])
    .sort(([a], [b]) => a.localeCompare(b))
  const priorTotals = totals()
  const base = { A: 'http://127.0.0.1:16001/v1', B: 'http://127.0.0.1:16002/v1' }
  function add(code, models) {
    return p.createProvider({ name: code, engine: 'openai', openaiProtocol: 'chat', baseUrl: base[code], models,
      token: tokens.get(code + '1'), credentialRoutingMode: spec.manual ? 'manual' : 'preferred',
      additionalTokens: spec.pair && code === 'A' ? [{ token: tokens.get('A2') }] : undefined,
      advancedConfig: { schemaVersion: 1, modelProfiles: models.map(model => {
        const top = model === 'fixture-a'
        return { model, capabilities: top ? ['text', 'tools', 'reasoning', 'coding', 'summarization', 'longcontext'] : ['text', 'tools'],
          pricing: { currency: 'USD', inputPerMillion: top ? 0.1 : 100, outputPerMillion: top ? 0.2 : 100, source: 'user' },
          contextWindow: 128000 }
      }) } })
  }
  if (first) {
    assert.equal(p.listProviders().length, 0)
    const a = add('A', spec.multi ? ['fixture-a', 'fixture-a2'] : ['fixture-a']), b = add('B', ['fixture-b'])
    p.updateProvider(a.id, { keyUpdates: [{ id: a.apiKeys[0].id, policy: { failureCooldownMinutes: spec.expires ? 1 : 7 } }] })
    updateSettings({ language: 'zh', defaultProviderId: a.id, defaultModel: 'auto', defaultTaskStrategy: 'view',
      fallbackProviderId: b.id, fallbackModel: 'fixture-b', failoverEnabled: true })
  }
  const views = p.listProviders()
  const [a, b] = ['A', 'B'].map(code => views.find(v => v.name === code))
  assert(a && b && views.length === 2 && getSettings().fallbackProviderId === b.id && getSettings().failoverEnabled)
  if (!first) assert.deepEqual([a.id, b.id], prior.providers)
  const deadline = a.apiKeys[0].routingRetryAt
  const events = [], calls = []
  if (!first && spec.expires) {
    assert(Number.isSafeInteger(deadline))
    // Advance the simulated clock only after the cooldown was read back.
    const realNow = Date.now
    const shift = deadline + 600 - realNow()
    Date.now = () => realNow() + shift
  }
  global.fetch = async (url, init) => {
    const label = identify(new Headers(init.headers).get('authorization')?.replace(/^Bearer /, ''))
    if (!label || url !== base[label[0]] + '/chat/completions' || init.method !== 'POST') {
      unexpected++
      throw Error('Unrecognized fixture request')
    }
    const body = JSON.parse(init.body)
    const raw = JSON.stringify(body.messages)
    const [one, reply, two] = marks.map(word => raw.indexOf(word))
    const limited = spec.limit && (label === 'A1' || spec.all) && !(spec.expires && !first)
    calls.push({ label, status: limited ? 429 : 200, model: body.model, first: one >= 0, reply: reply > one,
      follow: two > reply, mentions: raw.split(marks[2]).length - 1, hash: 'sha256:' + hash(init.body) })
    if (limited) return Response.json({ error: { type: 'rate_limit_error', message: 'Synthetic rate limit',
      code: 'rate_limit_exceeded' } }, { status: 429 })
    const chunk = (delta, finish_reason, usage) => 'data: ' + JSON.stringify({ id: 'fixture-' + phase,
      object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }], usage }) + '\n\n'
    return new Response(chunk({ role: 'assistant', content: first ? marks[1] : marks[3] }, null)
      + chunk({}, 'stop', { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 }) + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } })
  }
  const id = 'route-' + name
  const meta = prior?.meta ?? { id, title: id, cwd: root, engine: 'openai', providerId: a.id,
    status: 'idle', routingScope: spec.scope, taskStrategy: 'view', permissionMode: 'default',
    model: spec.scope === 'fixed' ? 'fixture-a' : 'auto', driveMode: 'core', businessLineId: 'assistant',
    costUsd: 0, createdAt: Date.now(), contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
    digitalWorkerBinding: { kind: 'unscoped' } }
  const run = first ? { schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id,
    status: 'executing', revision: 1, attempt: 1, recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt,
    steps: [], toolExecutions: [], effects: [], digitalWorkerBinding: meta.digitalWorkerBinding } : (await getTaskSnapshot(id, root)).run
  if (first) await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
  taskRuntimeRegistry.set(id, run)
  const engine = new OpenAIEngine(meta, event => events.push(event), prior?.meta.sdkSessionId, prior?.lastSeq ?? 0)
  engine.nativeToolRuntime.executeToolWithPermission = async () => { actions++; throw Error('No tool execution') }
  await engine.start()
  await flush()
  const automatic = calls.length
  const payload = { text: marks[first ? 0 : 2], messageId: 'draft-' + phase }
  const accepted = engine.send(payload)
  await engine.activeTurn
  await flush()
  const entries = engine.transcript.readAll()
  const seal = verifyConversationLedgerEntries(entries)
  const attempts = (await queryPersistedModelAttempts({ runId: run.id }, root)).attempts
  const after = p.listProviders().find(v => v.id === a.id)
  const turns = events.filter(e => e.kind === 'turn-result')
  const end = turns.at(-1)
  const observed = events.map(e => e.outboundResponse).filter(Boolean)
  const audit = calls.every((call, i) => {
    const receipt = observed[i]
    return receipt?.bodyDigest === call.hash && receipt.status === call.status && receipt.model === call.model &&
      receipt.origin === new URL(base[call.label[0]]).origin && receipt.phase === 'turn'
  })
  const result = { phase, name, network, unexpected, actions, automatic, accepted, audit,
    calls: calls.map(({ hash, ...safe }) => safe), attempts: attempts.length, responses: observed.length,
    sealed: seal.valid && seal.mode === 'sealed', turns: turns.length, error: end?.isError, subtype: end?.subtype,
    active: after.id === meta.providerId ? 'A' : meta.providerId === b.id ? 'B' : 'other',
    cooldown: /冷却/.test(end?.resultText ?? ''), retryTime: /\d\d:\d\d/.test(end?.resultText ?? ''),
    deadline: Number.isSafeInteger(deadline), minutes: (after.apiKeys[0].routingRetryAt - after.apiKeys[0].lastFailureAt) / 60000 || 0,
    users: entries.filter(e => e.event.kind === 'user-message').length,
    replies: entries.filter(e => e.event.kind === 'assistant-message' && /TRACE-599|REPLY-431/.test(JSON.stringify(e.event))).length,
    scope: meta.routingScope, unchanged: payload.text === marks[first ? 0 : 2],
    redacted: ![...tokens.values()].some(token => JSON.stringify({ events, entries, attempts, meta }).includes(token)) }
  await engine.dispose()
  await flushProviderHealth()
  const saved = totals()
  await flushProviderHealth()
  assert(listHealth().every(r => !r.storageIssue))
  if (first) fs.writeFileSync(metadata, JSON.stringify({ meta, providers: [a.id, b.id],
    lastSeq: entries.at(-1).seq, saved }), { flag: 'wx' })
  else assert.deepEqual(priorTotals, JSON.parse(fs.readFileSync(metadata, 'utf8')).saved)
  assert(saved.length > 0)
  result.history = persistence
  result.providersWithResults = saved.length
  console.log(JSON.stringify(result))
}
function verify(row, spec, first) {
  const expected = first ? spec.first : spec.next
  assert.deepEqual(row.calls.map(call => call.label), expected)
  assert.equal(row.scope, spec.scope)
  assert(row.sealed && row.redacted && row.unchanged)
  assert.equal(row.automatic + row.network + row.unexpected + row.actions, 0)
  assert.equal(row.turns, 1)
  assert.equal(row.attempts, spec.first.length + (first ? 0 : spec.next.length))
  assert.equal(row.responses, expected.length)
  assert(row.audit)
  assert.equal(row.history, persistence)
  assert(row.providersWithResults > 0)
  const blocked = !spec.next.length
  assert.equal(Boolean(row.error), blocked)
  assert.equal(row.subtype, blocked ? first ? 'error' : 'routing-blocked' : 'success')
  assert.equal(row.accepted, first || !blocked)
  assert.equal(row.users, first || blocked ? 1 : 2)
  assert.equal(row.replies, blocked ? 0 : first ? 1 : 2)
  if (first && spec.limit) assert.equal(row.minutes, spec.expires ? 1 : 7)
  if (!first && spec.limit) assert(row.deadline)
  if (blocked) assert(row.cooldown && row.retryTime)
  if (!blocked) assert.equal(row.active, expected.at(-1)[0])
  for (const call of row.calls) {
    assert(call.first && (first || (call.reply && call.follow)))
    assert.equal(call.status, first && spec.limit && (spec.all || call.label === 'A1') ? 429 : 200)
    assert.equal(call.mentions, first ? 0 : 1)
    assert.equal(call.model, call.label[0] === 'B' ? 'fixture-b' : 'fixture-a')
  }
}
function main() {
  const names = phase === '--case' ? [name] : Object.keys(cases)
  const rows = [], failures = []
  for (const key of names) {
    const root = fs.mkdtempSync(join(os.tmpdir(), 'eg-route-stage-'))
    for (const stage of ['first', 'next']) {
      const result = spawnSync(process.execPath, ['--import', 'tsx', __filename, stage, key, root,
        ...(persistence === 'synchronous' ? ['--sync'] : [])],
        { windowsHide: true, encoding: 'utf8', timeout: 90000 })
      try {
        assert.equal(result.status, 0, result.stderr?.slice(-600))
        const row = JSON.parse(result.stdout.trim().split('\n').at(-1))
        rows.push(row)
        verify(row, cases[key], stage === 'first')
      } catch (error) {
        failures.push(key + '/' + stage)
        console.error('FAIL', key, stage, error.message.slice(0, 520), error.stack?.split('\n').find(line => line.includes('at verify')))
        if (result.status) console.error('No usable outcome for', key, stage)
      }
    }
  }
  const total = names.length * 2
  console.log(JSON.stringify({ passed: total - failures.length, total, failures, rows }))
  if (failures.length) process.exitCode = 1
}
if (phase === 'first' || phase === 'next') {
  const timer = setTimeout(() => { throw Error('Routing stage did not finish') }, 80000)
  capture().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => clearTimeout(timer))
} else main()
