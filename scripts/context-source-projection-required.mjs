// node scripts/context-source-projection-required.mjs [new output directory]
// Compare the public draft preview with the engine manifest and assembled
// request. The fixtures stop at the local transport boundary.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire, isBuiltin } from 'node:module'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Socket } from 'node:net'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-context-probe-'))
const profile = join(root, 'profile')
const cwd = join(root, 'work')
const resources = join(root, 'resources')
const output = process.argv[2] ? resolve(process.argv[2]) : join(root, 'results')
const bundle = join(root, 'probe.cjs')
const report = {
  scope: 'Synthetic project, history, summary, image and document. Fixed provider targets. Memory, rules, IDE, handoffs and network are stubbed. No external calls.',
  checks: [], samples: [], attachmentCases: [], network: 0
}
for (const path of [profile, cwd, resources, output]) mkdirSync(path, { recursive: true })
assert.equal(readdirSync(output).length, 0, 'Use a fresh evidence folder')
for (const key of Object.keys(process.env)) if (/^(CAOGEN_|OPENAI_|ANTHROPIC_)/.test(key)) delete process.env[key]
Object.assign(process.env, { CAOGEN_TEST_USER_DATA: profile, CAOGEN_USER_DATA_DIR: profile, USERPROFILE: root, HOME: root })
const markers = {
  prompt: 'FIXTURE_INPUT_a23', project: 'FIXTURE_RESOURCE_b33', document: 'FIXTURE_DOCUMENT_d16',
  image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  history: 'FIXTURE_HISTORY_e36', summary: 'FIXTURE_SUMMARY_f37', tool: 'FIXTURE_TOOL_g38',
  memory: 'FIXTURE_MEMORY_h39', handoff: 'FIXTURE_WORKFLOW_i40', editor: 'FIXTURE_EDITOR_j41',
  instructions: 'FIXTURE_RULES_k42', serverReference: 'resp_fixture_previous_id'
}
writeFileSync(join(cwd, 'notes.md'), markers.document)
writeFileSync(join(resources, 'README.md'), markers.project)
const providers = ['chat', 'responses', 'anthropic', 'remote'].map(id => ({
  id, name: 'Fixture ' + id, engine: id === 'anthropic' ? 'anthropic' : 'openai',
  openaiProtocol: id === 'responses' ? 'responses' : 'chat',
  authMode: 'none', models: ['fixture-128k'],
  connectionIdentity: { generationId: '227f7655-7cb9-4575-81ec-b72d00d5a712', revision: 1 },
  baseUrl: id === 'remote' ? 'https://transport.invalid/v1' : 'http://localhost:11434/v1'
}))
const test = (ok, name) => { assert.ok(ok, name); report.checks.push(name) }
const forbid = () => { report.network++; throw Error('Unexpected network') }

async function compile() {
  // Replace only the data sources. Keep the production layering, manifest,
  // attachment validation, engine request loops and provider serializers.
  const source = {
    'memory-retriever': 'export const buildEffectiveMemoryPrompt = async () => ' + JSON.stringify(markers.memory),
    'task-memory-scope': 'export const taskMemoryScope = async () => ({})',
    'memory-root': 'export const resolveMemoryRoot = () => ' + JSON.stringify(profile),
    'memory-preferences': 'export const currentTaskMemoryPreferences = () => ({ effective: { useSharedMemory: true } })',
    'skill-invocation': 'export const buildSkillInvocationPrompt = () => ""',
    'ide-document-context': 'export const buildIdeDocumentContextPrompt = () => ' + JSON.stringify(markers.editor),
    'workflow-stage-handoff': 'export const buildWorkflowStageHandoffPrompt = async () => ' + JSON.stringify(markers.handoff),
    'session-requirement-context': 'export const buildSessionRequirementContext = async () => ""',
    'native-recovery-handoff': 'export const nativeRecoveryHandoffPrompt = async () => ""',
    'user-rules': 'export const buildUserRulesSystemAppendSync = () => ' + JSON.stringify(markers.instructions),
    'providers': 'export const listProviders = () => globalThis.egFixtureProviders; export const getProviderConnectionIdentity = id => listProviders().find(p => p.id === id)?.connectionIdentity',
    'sessionManager': 'export const sessionManager = globalThis.egFixtureSessions',
    'native-session-target': [
      'export const resolveNativeSessionTarget = ({meta,dependencies}) => dependencies.resolveTarget(meta)',
      'export const nativeModelProtocol = () => "anthropic.messages"',
      'export const nativeModelErrorSubtype = () => "fixture"'
    ].join('\n'),
    electron: 'module.exports = { app: { getPath: () => process.env.CAOGEN_TEST_USER_DATA }, safeStorage: { isEncryptionAvailable: () => false } }'
  }
  await build({
    stdin: { loader: 'ts', resolveDir: process.cwd(), contents: [
      'export { OpenAIEngine } from "./src/main/openaiEngine"',
      'export { summaryMessage } from "./src/main/openai-text-history"',
      'export { AnthropicEngine } from "./src/main/anthropicEngine"',
      'export { ProjectWorkspaceStore } from "./src/main/project-workspace/store"',
      'export { normalizeSendPayload } from "./src/main/ipc/session-message-input"',
      'export { normalizeStableMessagePayload } from "./src/main/stable-message-payload"',
      'export { getSessionInputService } from "./src/main/task/session-input-runtime"',
      'export { messagePayloadDigest } from "./src/main/message-payload-digest"',
      'export * as policy from "./src/main/project-workspace/outbound-context-policy"',
      'export * as files from "./src/main/attachmentOps"'
    ].join('\n') },
    bundle: true, format: 'cjs', platform: 'node', target: 'node22', outfile: bundle,
    define: { 'import.meta.url': JSON.stringify(pathToFileURL(bundle).href) },
    plugins: [{ name: 'fixture', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        const id = basename(path)
        const from = basename(importer)
        const substitute = path === 'electron' || (id === 'sessionManager' && from === 'session-input-runtime.ts') || (id === 'providers'
          ? from === 'outbound-context-policy.ts'
          : ['openaiEngine.ts', 'anthropicEngine.ts', 'native-layered-prompt.ts'].includes(from) && Object.hasOwn(source, id))
        if (substitute) return { path: id, namespace: 'fixture' }
        if (!path.startsWith('.') && !isBuiltin(path)) return { path: require.resolve(path), external: true }
      })
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path }) => ({ contents: source[path] }))
    } }]
  })
  globalThis.fetch = forbid
  Socket.prototype.connect = forbid
  globalThis.egFixtureProviders = providers
  globalThis.egFixtureSessions = {}
  return require(bundle)
}

function session(id, workspaceId, provider) {
  return {
    id, cwd, workspaceId, projectId: workspaceId, title: id, providerId: provider.id,
    model: provider.models[0], engine: provider.engine, routingScope: 'fixed', taskStrategy: 'execute',
    permissionMode: 'default', status: 'idle', contextTokens: 0, costUsd: 0, createdAt: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  }
}

async function createPayload(files, id) {
  const dir = files.sessionImageAttachmentsRoot(profile, id)
  const image = await files.saveImageAttachmentBytes(Buffer.from(markers.image, 'base64'), dir, { mime: 'image/png' })
  const document = await files.persistPreparedDocumentAttachment(
    await files.prepareDocumentAttachmentFile(join(cwd, 'notes.md'), cwd), dir)
  assert.ok(image.ok && document.ok, 'Synthetic attachments')
  return { text: markers.prompt, messageId: id + '-current', images: [image], documents: [document] }
}

async function probeOpenAI(api, meta, provider, payload, mode, refusal, attachmentCheck) {
  const engine = new api.OpenAIEngine(meta, () => {})
  const auth = { baseUrl: provider.baseUrl, headers: {}, authMode: 'none', provider, providerId: provider.id }
  const fallback = mode.startsWith('responses-fallback') || Boolean(refusal)
  const afterTool = mode === 'responses-fallback-tool' || refusal?.afterTool
  const verify = (ok, name) => test(ok, mode + ' · ' + name)
  if (mode === 'chat') {
    engine.chatHistory = [
      api.summaryMessage(markers.summary), { role: 'user', content: markers.history },
      { role: 'assistant', content: '', tool_calls: [{ id: 'tool', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'tool', content: markers.tool }, { role: 'assistant', content: 'ok' }
    ]
  } else if (mode === 'responses-server') {
    engine.rememberResponsesContext(markers.serverReference, auth, meta.model)
  } else {
    engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: meta.id, model: meta.model })
    engine.emitSyntheticEvent({ kind: 'user-message', messageId: 'old', text: markers.history })
    engine.emitSyntheticEvent({ kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'tool', name: 'read_file', input: {} }] })
    engine.emitSyntheticEvent({ kind: 'tool-result', toolUseId: 'tool', content: markers.tool, isError: false })
    engine.emitSyntheticEvent({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'done' }] })
    engine.emitSyntheticEvent({ kind: 'turn-result', subtype: 'success', isError: false })
    engine.emitSyntheticEvent({ kind: 'user-message', messageId: payload.messageId, text: markers.prompt })
    if (fallback) {
      engine.protocol = () => 'responses'
      engine.rememberResponsesContext(markers.serverReference, auth, meta.model)
    } else engine.responsesReplayRequired = true
  }
  const prepared = await engine.augmentPayloadWithLayeredMemory(payload)
  engine.activeOutboundContext = prepared.manifest
  const requests = []
  let executions = 0
  if (afterTool) {
    engine.nativeToolRuntime.describeSideEffectTarget = async () => null
    engine.executeToolWithPermission = async () => {
      executions++
      return { ok: true, output: 'fixture-current-result' }
    }
  }
  engine.fetchWithRetry = async (url, init, _signal, _auth, consume) => {
    if (attachmentCheck === 'deny') throw Error('Unexpected request after attachment change')
    requests.push({ origin: new URL(url).origin, body: JSON.parse(init.body), manifest: engine.activeOutboundContext })
    if (!fallback) return
    const sse = (...events) => consume(new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')))
    if (afterTool && requests.length === 1) return sse(
      { type: 'response.output_item.done', item: { type: 'function_call', name: 'read_file', call_id: 'this-turn', arguments: '{}' } },
      { type: 'response.completed', response: { id: 'resp_current_tool' } })
    if (requests.length === (afterTool ? 2 : 1)) {
      const error = refusal?.error ?? (mode === 'responses-fallback-coded'
        ? { param: 'previous_response_id', code: 'unsupported_parameter', message: 'Unsupported parameter' }
        : { message: 'previous_response_id not supported' })
      return consume(new Response(JSON.stringify({ error }),
        { status: refusal?.status ?? 400, headers: { 'content-type': 'application/json' } }))
    }
    return sse({ type: 'response.completed', response: { id: 'resp_stateless' } })
  }
  const run = mode === 'chat' ? 'runChatCompletion' : 'runResponsesLoop'
  if (mode === 'chat' && !attachmentCheck) {
    await engine.summarizeChunk(markers.history, auth, { windowTokens: 128000, declared: true })
    const summaryRequest = requests.pop()
    const serialized = JSON.stringify(summaryRequest.body)
    verify(summaryRequest.manifest.requestSources?.phase === 'summary' &&
      summaryRequest.manifest.requestSources.history === 'inline' && serialized.includes(markers.history) &&
      ['prompt', 'editor', 'project', 'image', 'document'].every(name => !serialized.includes(markers[name])),
      'summary request is distinguished and excludes current inputs')
  }
  if (refusal) {
    await assert.rejects(engine[run](prepared.payload, new AbortController(), auth),
      error => error.message.includes(String(refusal.status)) && error.message.includes(refusal.error.message))
    const cursor = afterTool ? 'resp_current_tool' : markers.serverReference
    verify(requests.length === (afterTool ? 2 : 1) && requests.at(-1).body.previous_response_id === cursor &&
      requests.every(request => !JSON.stringify(request.body).includes(markers.history)) && executions === (afterTool ? 1 : 0),
      'original error surfaced without retry, history disclosure or tool replay')
    verify(!engine.previousResponseIdUnsupported && !engine.responsesReplayRequired &&
      engine.lastResponseId === cursor && engine.meta.responsesContext?.responseId === cursor,
      'uncertain failure preserves live and persisted server reference')
    return
  }
  await engine[run](prepared.payload, new AbortController(), auth)
  if (fallback) {
    const retry = requests.at(-1)
    const serialized = JSON.stringify(retry.body)
    verify(requests.length === (afterTool ? 3 : 2) && requests.at(-2).body.previous_response_id &&
      !retry.body.previous_response_id, 'only the refused server reference is retried')
    verify([markers.prompt, markers.history, markers.image, markers.document].every(marker => serialized.split(marker).length === 2),
      'same-turn retry contains history, draft and attachments exactly once')
    verify(engine.responsesReplayRequired && !engine.lastResponseId && !engine.meta.responsesContext,
      'a stateless success cannot revive the unsupported stored cursor')
    if (afterTool) verify(executions === 1 && retry.body.input.filter(item => item.type === 'function_call').length === 1 &&
      retry.body.input.filter(item => item.type === 'function_call_output').length === 1 &&
      serialized.split('fixture-current-result').length === 2 && !serialized.includes('[assistant tool_call id=this-turn'),
      'one tool execution and exactly one structured call/output pair in retry')
    return retry
  }
  assert.equal(requests.length, 1, mode)
  return requests[0]
}

async function probeAnthropic(api, meta, provider, payload, attachmentCheck) {
  const requests = []
  const stop = Error('Synthetic request intercepted')
  const engine = new api.AnthropicEngine(meta, () => {}, undefined, 0, {
    resolveTarget: () => ({
      model: meta.model, providerId: provider.id, credentialProvider: provider, baseUrl: provider.baseUrl,
      endpoint: provider.baseUrl + '/messages', headers: {}
    }),
    acquireProviderRequest: () => true, releaseProviderRequest: () => {}, streamMessage: forbid,
    modelAttempts: { execute: async attempt => {
      if (attachmentCheck === 'deny') throw Error('Unexpected request after attachment change')
      requests.push({ origin: new URL(attempt.endpoint).origin, body: attempt.body })
      throw stop
    } }
  })
  engine.finishTurnError = error => { if (error !== stop) throw error }
  engine.history = [
    { role: 'user', content: markers.history },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'tool', name: 'read_file', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tool', content: markers.tool }] },
    { role: 'assistant', content: 'ok' }
  ]
  await engine.runTurn(payload, new AbortController())
  assert.equal(requests.length, 1)
  return { manifest: engine.activeOutboundContext, ...requests[0] }
}

async function probeAttachments(api, mode) {
  const provider = providers.find(p => p.id === mode.split('-')[0])
  const meta = session('attachments-' + mode, undefined, provider)
  const dir = api.files.sessionImageAttachmentsRoot(profile, meta.id)
  const verify = (ok, name) => test(ok, mode + ' · attachments · ' + name)
  const document = async (content, name = 'notes.md') => {
    writeFileSync(join(cwd, name), content)
    const saved = await api.files.persistPreparedDocumentAttachment(
      await api.files.prepareDocumentAttachmentFile(join(cwd, name), cwd), dir)
    assert.equal(saved.ok, true)
    return saved
  }
  const image = async data => {
    const saved = await api.files.saveImageAttachmentBytes(data, dir, { mime: 'image/gif' })
    assert.equal(saved.ok, true)
    return saved
  }
  // One-pixel GIFs with different palette values and the same encoded length.
  const oldBytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  const newBytes = Buffer.from(oldBytes)
  newBytes[16] = 32
  const newText = 'FIXTURE_DOCUMENT_v22'
  const initial = { text: markers.prompt, documents: [await document(markers.document)], images: [await image(oldBytes)] }
  const replacement = { text: markers.prompt, documents: [await document(newText)], images: [await image(newBytes)] }
  const withdrawn = { text: markers.prompt, documents: [], images: [] }
  const normalize = payload => api.normalizeSendPayload(meta.id, payload)
  const preview = payload => api.policy.previewOutboundContext(meta, profile, normalize(payload))
  const stale = error => error.code === 'OUTBOUND_CONTEXT_STALE'
  const assertCurrent = (payload, target = meta) => api.policy.assertOutboundDraftCurrent(target, normalize(payload))
  const assertFiles = payload => api.policy.assertOutboundAttachmentsCurrent(meta.id, profile, normalize(payload))
  const assemble = (payload, check) => {
    const stable = api.normalizeStableMessagePayload(normalize(payload))
    return mode === 'anthropic' ? probeAnthropic(api, meta, provider, stable, check)
      : probeOpenAI(api, meta, provider, stable, mode, undefined, check)
  }
  verify(initial.documents[0].name === replacement.documents[0].name &&
    ['images', 'documents'].every(key => initial[key][0].bytes === replacement[key][0].bytes &&
      initial[key][0].hash !== replacement[key][0].hash), 'same name/length, different document and image hashes')
  const old = await preview(initial)
  const bound = { ...initial, outboundPreviewDigest: old.outboundPreviewDigest }
  assertCurrent(bound)
  assertFiles(bound)
  verify((await preview(initial)).outboundPreviewDigest === old.outboundPreviewDigest, 'stable binding independent of preview time')
  for (const patch of [{ text: 'new edit' }, { documents: [] }, { images: [] },
    { documents: replacement.documents }, { images: replacement.images },
    { documents: [{ ...initial.documents[0], name: 'renamed.md' }] }]) {
    assert.throws(() => assertCurrent({ ...bound, ...patch }), stale)
  }
  verify(true, 'stale binding rejected for edit, withdrawal, replacement and rename')
  assert.throws(() => assertCurrent(bound, { ...meta, model: 'changed' }), stale)
  assert.throws(() => assertCurrent(bound, { ...meta, providerId: 'remote' }), stale)
  const originalIdentity = provider.connectionIdentity
  try {
    provider.connectionIdentity = { ...originalIdentity, revision: 2 }
    assert.throws(() => assertCurrent(bound), stale)
    await assert.rejects(api.policy.assertOutboundContextAllowed({ manifest: old, rootDir: profile,
      providerId: provider.id, model: meta.model, engine: meta.engine }), stale)
    assert.equal(api.policy.providerAllowedByOutboundContext(old, provider, meta.model), false)
    verify(true, 'the physical gate rejects a changed account even on the same provider and URL')
    provider.connectionIdentity = { ...originalIdentity, generationId: 'c993b2ce-1cb6-4f0e-8648-db6e7d343b5d' }
    assert.throws(() => assertCurrent(bound), stale)
    verify(true, 'a new connection revision or generation cannot reuse the same address and model')
  } finally { provider.connectionIdentity = originalIdentity }
  const selected = provider.configuredKeyId
  provider.configuredKeyId = 'SYNTHETIC_OTHER_ACCOUNT'
  try {
    assert.throws(() => assertCurrent(bound), stale)
    assert.throws(() => api.policy.assertAttemptConnection(old, provider.id), stale)
    verify(!JSON.stringify(await preview(initial)).includes(provider.configuredKeyId),
      'manual account selection is bound without exposing its identifier')
  } finally { provider.configuredKeyId = selected }
  provider.advancedConfig = { schemaVersion: 1, endpoints: [{ id: 'alternate', url: 'http://localhost:11435/v1' }] }
  try {
    assert.throws(() => assertCurrent(bound), stale)
    const changed = await preview(initial)
    verify(changed.receiver.model === old.receiver.model && changed.receiver.endpointOrigin !== old.receiver.endpointOrigin &&
      changed.outboundPreviewDigest !== old.outboundPreviewDigest, 'same-model provider and advanced endpoint changes invalidate the draft')
    await assert.rejects(api.policy.assertOutboundContextAllowed({ manifest: old, rootDir: profile,
      providerId: provider.id, model: meta.model, engine: meta.engine }), stale)
    verify(true, 'physical attempt gate rejects the old receiver')
  } finally { provider.advancedConfig = undefined }
  const restricted = { ...initial, documents: [await document('SYNTHETIC_DENIED', 'fixture-credential.txt')] }
  assert.throws(() => assertFiles(restricted), error => error.code === 'OUTBOUND_CONTEXT_DENIED')
  verify((await preview(restricted)).blocked, 'restricted document remains blocked at preview and dispatch')
  assert.throws(() => normalize({ ...initial, images: [{ ...initial.images[0], path: replacement.images[0].path }] }), /附件/)
  assert.throws(() => normalize({ ...initial, documents: [{ ...initial.documents[0], path: replacement.documents[0].path }] }), /附件/)
  assert.throws(() => normalize({ ...initial, images: [...initial.images, null] }), /附件/)
  assert.throws(() => normalize({ ...initial, documents: [...initial.documents, ...initial.documents] }), /附件/)
  verify(true, 'IPC refuses the whole mixed draft on invalid, mismatched or duplicate references')
  const projectItems = manifest => manifest.items.filter(item => item.kind.endsWith('_attachment'))
  for (const [stage, raw] of [['replacement', replacement], ['withdrawal', withdrawn]]) {
    const projection = await preview(raw)
    const payload = { ...raw, outboundPreviewDigest: projection.outboundPreviewDigest }
    assertCurrent(payload)
    assertFiles(payload)
    const { manifest, origin, body } = await assemble(payload, 'capture')
    const serialized = JSON.stringify(body)
    const present = stage === 'replacement'
    assert.deepEqual(projectItems(manifest), projectItems(projection))
    verify(!projection.blocked && projection.receiver.endpointOrigin === origin && projection.receiver.model === body.model &&
      projectItems(manifest).length === (present ? 2 : 0), stage + ' preview matches the engine manifest and actual target')
    verify(!serialized.includes(markers.document) && !serialized.includes(oldBytes.toString('base64')) &&
      [newText, newBytes.toString('base64')].every(value => serialized.split(value).length === (present ? 2 : 1)) &&
      !serialized.includes('SYNTHETIC_DENIED') && !serialized.includes(projection.outboundPreviewDigest),
      stage + ' serialized request includes only current approved content, exactly once')
    const current = (body.messages ?? body.input).findLast(message => message.role === 'user')
    assert.ok(JSON.stringify(current).includes(markers.prompt))
    report.attachmentCases.push({ mode, stage, origin, model: body.model, current,
      preview: projectItems(projection), assembled: projectItems(manifest),
      requestSha256: createHash('sha256').update(serialized).digest('hex') })
  }
  writeFileSync(replacement.images[0].path, oldBytes)
  assert.throws(() => assertFiles(replacement), stale)
  await assert.rejects(assemble(replacement, 'deny'), /附件/)
  writeFileSync(replacement.images[0].path, newBytes)
  writeFileSync(replacement.documents[0].path, markers.document)
  assert.throws(() => assertFiles(replacement), stale)
  await assert.rejects(assemble(replacement, 'deny'), /附件/)
  verify(true, 'same-size snapshot changes stop both admission and request assembly before transport')
}

async function probeQueue(api) {
  const provider = providers.find(p => p.id === 'chat')
  const meta = { ...session('preview-queue', undefined, provider), model: 'auto', routingScope: 'provider' }
  const id = meta.id
  const raw = await createPayload(api.files, id)
  const { outboundPreviewDigest } = await api.policy.previewOutboundContext(meta, profile, raw)
  const queued = api.normalizeSendPayload(id, { ...raw, outboundPreviewDigest })
  const sent = []
  const entries = []
  Object.assign(globalThis.egFixtureSessions, {
    get: key => key === id ? { meta } : undefined,
    subscribe: () => {}, assertInteractiveExecutionAuthorized: () => {},
    persistTaskRunLifecycleBarrier: () => {}, getTranscript: () => entries,
    send: async (key, payload) => {
      assert.equal(key, id)
      sent.push(payload)
      entries.push({ event: { kind: 'user-message', text: payload.text, messageId: payload.messageId,
        attachments: payload.images, payloadDigest: api.messagePayloadDigest(payload) } })
      return true
    }
  })
  const service = api.getSessionInputService(profile)
  const first = await service.queue(id, 'first', queued, { followUpBehavior: 'queue' })
  assert.equal(first.followUp.state, 'armed')
  await assert.rejects(service.queue(id, 'first', { ...queued, documents: [] }, { followUpBehavior: 'queue' }), /提交标识/)
  test(sent.length === 0, 'queue · reusing a receipt cannot overwrite the reviewed attachments')
  const original = provider.connectionIdentity
  provider.connectionIdentity = { ...original, revision: 2 }
  try {
    await assert.rejects(service.apply(id, 'first'), e => e.code === 'OUTBOUND_CONTEXT_STALE')
    const pending = (await service.list(id))[0]
    test(sent.length === 0 && pending.phase === 'queued' && pending.payload.outboundPreviewDigest === outboundPreviewDigest &&
      pending.payload.documents[0].hash === queued.documents[0].hash, 'queue · changed account stops before dispatch and preserves the queued file')
  } finally { provider.connectionIdentity = original }
  await service.cancel(id, 'first')
  await service.queue(id, 'second', queued, { followUpBehavior: 'queue' })
  meta.modelRoutingDecision = { decisionDigest: 'earlier-turn-just-finished' }
  const result = await service.apply(id, 'second')
  assert.equal((await service.apply(id, 'second')).phase, 'applied')
  test(result.phase === 'applied' && sent.length === 1 && sent[0].outboundPreviewDigest === outboundPreviewDigest &&
    sent[0].images[0].hash === raw.images[0].hash, 'queue · last-turn auto route update keeps original selection valid, applied once')
}

async function probe() {
  const api = await compile()
  const store = await new api.ProjectWorkspaceStore(profile).open()
  const project = await store.createWorkspace({
    name: 'Resources', kind: 'software', resources: [{
      kind: 'directory', label: 'Docs', path: resources, dataClass: 'S2', egressPolicy: 'local_only'
    }]
  })
  for (const mode of ['chat', 'responses-server', 'responses-replay', 'responses-fallback', 'responses-fallback-coded', 'responses-fallback-tool', 'anthropic']) {
    const provider = providers.find(p => p.id === mode.split('-')[0])
    const meta = session(mode, project.id, provider)
    const payload = await createPayload(api.files, mode)
    const preview = await api.policy.previewOutboundContext(meta, profile, payload)
    const { manifest, origin, body } = mode === 'anthropic'
      ? await probeAnthropic(api, meta, provider, payload)
      : await probeOpenAI(api, meta, provider, payload, mode)
    const serialized = JSON.stringify(body)
    const kinds = manifest => [...new Set(manifest.items.filter(item => item.decision === 'included').map(item => item.kind))]
    const present = Object.fromEntries(Object.entries(markers).map(([name, marker]) => [name, serialized.includes(marker)]))
    report.samples.push({ mode, preview: kinds(preview), manifest: kinds(manifest), sources: manifest.requestSources, present,
      local: manifest.receiver.locality, failoverAllowed: manifest.failoverAllowed, scope: preview.scopeCompleteness })
    const verify = (ok, name) => test(ok, mode + ' · ' + name)
    verify([preview, manifest].every(entry => entry.scopeCompleteness === 'partial' && !entry.blocked &&
      !entry.failoverAllowed && entry.receiver.locality === 'local'), 'partial scope and local-only project retained')
    verify([preview, manifest].every(entry => entry.receiver.providerId === provider.id && entry.receiver.model === body.model &&
      entry.receiver.endpointOrigin === origin), 'fixed provider, origin and model match serialized request')
    verify([preview, manifest].every(entry => Object.values(markers).every(marker => !JSON.stringify(entry).includes(marker))),
      'no raw test content in manifests')
    verify(['user_prompt', 'project_resource', 'document_attachment', 'image_attachment'].every(kind => kinds(preview).includes(kind)),
      'draft and project inputs in preview')
    verify(['memory_context', 'workflow_context', 'conversation_context'].every(kind => kinds(manifest).includes(kind)),
      'engine includes memory, handoff and conversation')
    verify(['prompt', 'project', 'document', 'image', 'memory', 'handoff', 'editor', 'instructions'].every(name => present[name]),
      'prompt, project, document, image, memory, handoff, editor and rules reach request')
    verify(mode === 'responses-server' ? present.serverReference && !present.history : present.history,
      'history carried directly or via server reference')
    if (mode === 'chat') verify(present.summary && present.tool, 'summary and historical tool content reach chat')
    if (mode === 'anthropic') verify(present.tool, 'historical tool content reaches messages')
    const sources = manifest.requestSources
    verify(!preview.requestSources && sources?.phase === 'turn' &&
      sources.history === (mode === 'responses-server' ? 'server_reference' : mode.startsWith('responses-') ? 'local_replay' : 'inline'),
      'request-only history classification matches transmission mode')
    verify(sources.instructions === present.instructions && sources.editor === present.editor &&
      Boolean(sources.summary) === present.summary && Boolean(sources.toolResults) === (present.tool || serialized.includes('fixture-current-result')),
      'system, editor, summary and tool observation flags match markers')
    const check = p => api.policy.assertOutboundContextAllowed({
      manifest, rootDir: profile, providerId: p.id, model: meta.model, engine: p.engine
    })
    await check(provider)
    await assert.rejects(check(providers.at(-1)), error => error.code === 'OUTBOUND_CONTEXT_DENIED')
    await assert.rejects(api.policy.assertOutboundContextAllowed({
      manifest: { ...manifest, requestSources: { ...sources, editor: false } }, rootDir: profile,
      providerId: provider.id, model: meta.model, engine: provider.engine
    }), error => error.code === 'OUTBOUND_CONTEXT_STALE')
    report.checks.push(mode + ' · preflight accepts local target, denies remote change and rejects altered source flags')
  }
  const responses = providers.find(provider => provider.id === 'responses')
  for (const refusal of [
    { mode: 'responses-server-error', status: 500, error: { message: 'previous_response_id not supported' } },
    { mode: 'responses-ambiguous', status: 400, error: { param: 'previous_response_id', message: 'Failed while processing previous_response_id' } },
    { mode: 'responses-unrelated', status: 400, error: { param: 'input', code: 'unsupported_parameter', message: 'previous_response_id not supported' } },
    { mode: 'responses-unknown-outcome', status: 400, error: { message: 'previous_response_id not supported? Request outcome unknown' } },
    { mode: 'responses-error-after-tool', status: 500, afterTool: true, error: { message: 'previous_response_id not supported' } }
  ]) {
    const meta = session(refusal.mode, project.id, responses)
    await probeOpenAI(api, meta, responses, await createPayload(api.files, meta.id), refusal.mode, refusal)
  }
  for (const mode of ['chat', 'responses-server', 'anthropic']) await probeAttachments(api, mode)
  await probeQueue(api)
  test(report.network === 0, 'no external traffic')
  report.passed = true
  console.log('Context assembly checks passed:', report.checks.length, output)
}

try {
  await probe()
} finally {
  writeFileSync(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
}
