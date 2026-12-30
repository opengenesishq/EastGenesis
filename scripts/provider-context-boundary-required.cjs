'use strict'
// node --import tsx scripts/provider-context-boundary-required.cjs [report.json]
// Real connection resolution, context policy, ledger and request assembly.
// The fixture owns a fresh profile and prevents network requests.
const assert = require('node:assert/strict')
const { create, providers, report } = require('./lib/provider-routing-fixture.cjs')
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { isResponsesConversationContext } = require('../src/main/openAiEngineTypes.ts')
const { projectRetainedTurns, rebuildOpenAiTextHistory } = require('../src/main/openai-text-history.ts')
const { buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay.ts')
const { prepareOutboundContext, assertOutboundContextAllowed, providerAllowedByOutboundContext } =
  require('../src/main/project-workspace/outbound-context-policy.ts')
const results = report('provider-context-boundary')
const rootDir = process.env.CAOGEN_USER_DATA
const local = 'http://127.0.0.1:1'
const remote = 'https://example.invalid'
const privatePath = '/private-fixture'
const localOnly = [{ id: 'project:test', kind: 'project_resource', label: 'case', dataClass: 'S2',
  egressPolicy: 'local_only', decision: 'included' }]
const denied = code => error => error?.code === code
const blocked = denied('OUTBOUND_CONTEXT_DENIED')
const stale = denied('OUTBOUND_CONTEXT_STALE')
const channel = (engine, origin, other, extra = {}) => create({
  name: 'channel ' + engine, engine, baseUrl: origin + '/v1', advancedConfig: {
    schemaVersion: 1,
    endpoints: [{ id: 'primary', url: origin + '/v1' }, { id: 'bound', url: other + privatePath }],
    appBindings: { [engine]: { endpointId: 'bound' }, caogen: { endpointId: 'primary' } }, ...extra
  }
})
function requestFor(view, items = localOnly, endpointAppId) {
  return {
    rootDir, meta: { id: 'synthetic', routingScope: 'fixed', engine: view.engine, providerId: view.id, model: view.models[0] },
    payload: { text: 'unlogged fixture' }, additionalItems: items, endpointAppId
  }
}
async function policyTests() {
  for (const engine of ['openai', 'anthropic', 'gemini']) {
    for (const boundLocal of [false, true]) {
      const base = boundLocal ? remote : local
      const actual = boundLocal ? local : remote
      const view = channel(engine, base, actual)
      const request = requestFor(view)
      const { manifest } = await prepareOutboundContext(request)
      const check = { ...request.meta, rootDir, manifest, endpoint: actual + privatePath + '?unlogged=query' }
      assert.equal(manifest.receiver.endpointOrigin, actual)
      assert.equal(manifest.receiver.locality, boundLocal ? 'local' : 'remote')
      assert.equal(manifest.blocked, !boundLocal)
      assert.equal(manifest.failoverAllowed, false)
      assert.equal(providerAllowedByOutboundContext(manifest, view, request.meta.model), boundLocal)
      assert.doesNotMatch(JSON.stringify(manifest), /private-fixture|unlogged/)
      if (boundLocal) await assertOutboundContextAllowed(check)
      else await assert.rejects(assertOutboundContextAllowed(check), blocked)
      await assert.rejects(assertOutboundContextAllowed({ ...check, endpoint: base }), stale)
      results.pass(engine + ' · ' + (boundLocal ? 'local binding allowed' : 'remote binding denied') + ', transport checked')
      if (engine === 'openai') {
        const dag = await prepareOutboundContext(requestFor(view, localOnly, 'caogen'))
        assert.equal(dag.manifest.receiver.endpointOrigin, base)
        const invocation = { ...check, manifest: dag.manifest, endpoint: base, endpointAppId: 'caogen' }
        if (boundLocal) await assert.rejects(assertOutboundContextAllowed(invocation), blocked)
        else await assertOutboundContextAllowed(invocation)
        results.pass('DAG binding uses ' + (boundLocal ? 'remote' : 'local') + ' independently of native binding')
      }
    }
  }
  const priority = channel('openai', local, remote, { appBindings: {}, endpoints: [
    { id: 'ignored', url: local, priority: 0, enabled: false }, { id: 'other', url: local, priority: 9 },
    { id: 'first', url: remote, priority: 2 }
  ] })
  const routed = await prepareOutboundContext(requestFor(priority))
  assert.equal(routed.manifest.receiver.endpointOrigin, remote)
  assert.equal(routed.manifest.blocked, true)
  results.pass('disabled and lower-priority endpoints cannot determine locality')
  const active = create({ name: 'origin edit' })
  const editable = requestFor(active)
  const restricted = await prepareOutboundContext(editable)
  const allowed = await prepareOutboundContext(requestFor(active, []))
  const changed = providers.updateProvider(active.id, { baseUrl: 'http://127.0.0.1:2/v1' })
  for (const { manifest } of [allowed, restricted]) {
    assert.equal(providerAllowedByOutboundContext(manifest, changed, editable.meta.model), false)
    await assert.rejects(assertOutboundContextAllowed({ ...editable.meta, rootDir, manifest }),
      manifest.failoverAllowed ? stale : blocked)
    results.pass('same provider changed origin · ' + (manifest.failoverAllowed ? 'ordinary' : 'local-only'))
  }
  const permittedOther = create({ name: 'eligible alternate' })
  const alternate = { ...editable.meta, providerId: permittedOther.id, rootDir, endpoint: permittedOther.baseUrl }
  await assertOutboundContextAllowed({ ...alternate, manifest: allowed.manifest })
  await assert.rejects(assertOutboundContextAllowed({ ...alternate, manifest: restricted.manifest }), blocked)
  results.pass('different provider requires explicit egress eligibility')
}

function projectionTests() {
  const entries = [
    { kind: 'user-message', messageId: 'first', text: 'FIRST_QUESTION' },
    { kind: 'assistant-message', blocks: [{ type: 'text', text: 'FIRST_REPLY' }] },
    { kind: 'turn-result', subtype: 'success', isError: false },
    { kind: 'turn-result', subtype: 'error', isError: true },
    { kind: 'user-message', messageId: 'second', text: 'SECOND_QUESTION' },
    { kind: 'assistant-message', blocks: [{ type: 'text', text: 'UNFINISHED_TEXT' },
      { type: 'tool_use', id: 'seen', name: 'read_file', input: { path: 'example.md' } }] },
    { kind: 'tool-result', toolUseId: 'seen', content: 'RAW_TOOL_BODY', effectStatus: 'confirmed', isError: false },
    { kind: 'turn-result', subtype: 'interrupted', isError: true },
    { kind: 'user-message', messageId: 'third', text: 'REJECTED_DRAFT' },
    { kind: 'turn-result', messageId: 'third', subtype: 'routing-blocked', isError: true }
  ].map((event, i) => ({ event, seq: i + 1 }))
  const original = JSON.stringify(entries)
  for (const [key, text] of [
    ['portable', buildPortableConversationReplay(entries).text],
    ['retained', JSON.stringify(projectRetainedTurns(entries))],
    ['legacy', JSON.stringify(rebuildOpenAiTextHistory(entries))]
  ]) {
    for (const marker of ['FIRST_QUESTION', 'FIRST_REPLY', 'SECOND_QUESTION', 'turn_status: interrupted']) {
      assert.equal(text.split(marker).length, 2)
    }
    for (const marker of ['UNFINISHED_TEXT', 'RAW_TOOL_BODY', 'REJECTED_DRAFT']) assert(!text.includes(marker))
    if (key !== 'legacy') {
      assert.equal(text.split('tool_call id=seen').length, 2)
      assert.equal(text.split('tool_result').length, 2)
    }
    assert.equal(JSON.stringify(entries), original)
    results.pass(key + ' preserves complete turns and omits partial prose without mutating the source')
  }
}

async function cursorTests() {
  const view = create({ name: 'cursor', token: undefined, authMode: 'none', openaiProtocol: 'responses' })
  const meta = { ...requestFor(view).meta, id: 'cursor-fixture', cwd: rootDir, status: 'idle', taskStrategy: 'view' }
  let engine = new OpenAIEngine({ ...meta }, () => {})
  const auth = engine.authConfig()
  const emit = event => engine.emitSyntheticEvent(event)
  emit({ kind: 'init', sdkSessionId: meta.id, model: meta.model })
  emit({ kind: 'user-message', messageId: 'q1', text: 'INITIAL_QUESTION' })
  emit({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'INITIAL_REPLY' }] })
  engine.activeMessageId = 'q1'
  engine.rememberResponsesContext('resp_fixture', auth, meta.model)
  emit({ kind: 'turn-result', subtype: 'success', isError: false })
  const saved = engine.meta.responsesContext
  const resume = context => new OpenAIEngine({ ...meta, responsesContext: context }, () => {}, meta.id)
  assert(isResponsesConversationContext(saved))
  assert(!JSON.stringify(saved).includes('127.0.0.1'))
  assert.equal(resume(saved).lastResponseId, saved.responseId)
  results.pass('completed ledger boundary and connection identity restore the cursor')
  for (const [label, patch] of [
    ['legacy cursor', { connectionIdentity: undefined, userMessageId: undefined }],
    ['invalid revision', { connectionIdentity: { ...saved.connectionIdentity, revision: 0 } }],
    ['other provider generation', { connectionIdentity: { ...saved.connectionIdentity, generationId: '5f4bf5b8-19ef-4b11-8ac8-d61bbd988858' } }],
    ['different credential', { keyId: 'other' }],
    ['different completed message', { userMessageId: 'unexpected' }]
  ]) {
    const restored = resume({ ...saved, ...patch })
    assert(!restored.lastResponseId && !restored.meta.responsesContext && restored.responsesReplayRequired)
    results.pass(label + ' falls back to the local ledger')
  }
  // A resume appends a new init event. Only the most recent writer may append.
  engine = resume(saved)
  engine.activeMessageId = 'q2'
  emit({ kind: 'user-message', messageId: 'q2', text: 'NEXT_QUESTION' })

  const requests = []
  let executions = 0
  engine.systemMessage = () => ({ content: 'synthetic instructions' })
  engine.nativeToolRuntime.describeSideEffectTarget = async () => null
  engine.executeToolWithPermission = async () => {
    executions++
    return { ok: true, output: 'RESULT_FOR_TOOL' }
  }
  engine.fetchWithRetry = async (_url, init, _signal, _auth, consume) => {
    requests.push(JSON.parse(init.body))
    const reply = requests.length === 1
      ? { status: 'completed', output: [{ type: 'function_call', name: 'read_file', call_id: 'one', arguments: '{}' }] }
      : { status: 'completed', id: 'resp_new', output_text: 'complete' }
    return consume(Response.json(reply))
  }
  await engine.runResponsesLoop({ messageId: 'q2', text: 'NEXT_QUESTION', images: [], documents: [] }, new AbortController(), auth)
  assert.equal(requests.length, 2)
  assert.equal(executions, 1)
  assert.equal(requests[0].previous_response_id, 'resp_fixture')
  assert(!requests[1].previous_response_id)
  const input = requests[1].input
  assert.deepEqual(input.filter(item => item.call_id === 'one').map(item => item.type), ['function_call', 'function_call_output'])
  for (const marker of ['INITIAL_QUESTION', 'INITIAL_REPLY', 'NEXT_QUESTION', 'RESULT_FOR_TOOL']) {
    assert.equal(JSON.stringify(input).split(marker).length, 2)
  }
  assert.equal(engine.lastResponseId, 'resp_new')
  results.pass('tool completion without an id restores one ordered call/output pair without duplicate execution')
  assert(!resume(saved).lastResponseId)
  assert(!resume(engine.meta.responsesContext).lastResponseId)
  results.pass('neither a stale nor an intermediate cursor survives a missing turn result')
}

;(async () => {
  await policyTests()
  projectionTests()
  await cursorTests()
  results.end()
})().catch(error => {
  console.error(error.name, error.code, error.stack?.split('\n').find(line => line.includes('provider-context-boundary-required.cjs')))
  process.exitCode = 1
})
