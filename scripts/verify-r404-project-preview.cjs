'use strict'
// node --import tsx scripts/verify-r404-project-preview.cjs
// Generated workspace and files only. Inspect native request bodies in memory.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const fs = require('node:fs')
const { join, basename } = require('node:path')
const root = fs.mkdtempSync(join(require('node:os').tmpdir(), 'eg-preview-'))
const profile = join(root, 'profile')
const cwd = join(root, 'work')
for (const key of ['TEMP','TMP','TMPDIR','CAOGEN_USER_DATA','CAOGEN_USER_DATA_DIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA']) {
  process.env[key] = profile
}
for (const path of [cwd, profile]) fs.mkdirSync(path)
let network = 0
const forbid = () => { network++; throw Error('Network disabled') }
global.fetch = require('node:net').Socket.prototype.connect = forbid
const model = 'fixture-128k'
const providers = ['chat', 'responses', 'anthropic'].map(id => ({
  id, name: 'Fixture ' + id, model, models: [model], authMode: 'none', baseUrl: 'http://localhost:11434/v1',
  engine: id === 'anthropic' ? 'anthropic' : 'openai', openaiProtocol: id === 'responses' ? id : 'chat',
  connectionIdentity: { generationId: '227f7655-7cb9-4575-81ec-b72d00d5a712', revision: 1 }
}))
const manager = {}
const load = Module._load
Module._load = function (key, parent, ...rest) {
  if (key === 'electron') return { app: { getPath: () => profile, isPackaged: false, getAppPath: () => process.cwd() },
    safeStorage: { isEncryptionAvailable: () => false } }
  const local = basename(key)
  const from = basename(parent?.filename || '')
  if (local === 'sessionManager' && from === 'session-input-runtime.ts') return { sessionManager: manager }
  if (local === 'providers' && from === 'outbound-context-policy.ts') {
    return { listProviders: () => providers, getProviderConnectionIdentity: id => providers.find(p => p.id === id)?.connectionIdentity }
  }
  if (['openaiEngine.ts','anthropicEngine.ts','native-layered-prompt.ts'].includes(from)) {
    if (local === 'native-session-target') return { resolveNativeSessionTarget: ({ meta, dependencies }) => dependencies.resolveTarget(meta),
      nativeModelProtocol: () => 'anthropic.messages', nativeModelErrorSubtype: () => 'fixture' }
    if (local === 'memory-retriever') return { buildEffectiveMemoryPrompt: async () => 'LAYERED_MEMORY' }
    if (local === 'memory-preferences') return { currentTaskMemoryPreferences: () => ({ effective: { useSharedMemory: true } }) }
    if (local === 'task-memory-scope') return { taskMemoryScope: async () => ({}) }
    if (local === 'memory-root') return { resolveMemoryRoot: () => profile }
    if (local === 'workflow-stage-handoff') return { buildWorkflowStageHandoffPrompt: async () => '' }
    if (local === 'session-requirement-context') return { buildSessionRequirementContext: async () => '' }
    if (local === 'native-recovery-handoff') return { nativeRecoveryHandoffPrompt: async () => '' }
    if (local === 'skill-invocation') return { buildSkillInvocationPrompt: () => '' }
    if (local === 'ide-document-context') return { buildIdeDocumentContextPrompt: () => '' }
    if (local === 'user-rules') return { buildUserRulesSystemAppendSync: () => '' }
  }
  return load.call(this, key, parent, ...rest)
}
const policy = require('../src/main/project-workspace/outbound-context-policy.ts')
const { getSessionInputService } = require('../src/main/task/session-input-runtime.ts')
const { messagePayloadDigest } = require('../src/main/message-payload-digest.ts')
const { ProjectWorkspaceStore } = require('../src/main/project-workspace/store.ts')
const { normalizeSendPayload } = require('../src/main/ipc/session-message-input.ts')
const { normalizeStableMessagePayload, verifiedResourceDigest } = require('../src/main/stable-message-payload.ts')
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { AnthropicEngine } = require('../src/main/anthropicEngine.ts')
Module._load = load

const initial = 'INTERNAL_RELEASE_A1'
const changed = 'INTERNAL_RELEASE_B2'
const prompt = 'Use the project document.'
const checks = []
const requests = []
async function check(label, body) {
  try { await body(); checks.push(true); console.log('PASS', label) }
  catch (e) { checks.push(false); console.error('FAIL', label, e.message, e.stack?.split('\n')[1]); process.exitCode = 1 }
}

async function intercept(meta, provider, offered) {
  const payload = normalizeStableMessagePayload(offered)
  const controller = new AbortController()
  if (provider.id === 'anthropic') {
    const stop = Error('Intercepted')
    const engine = new AnthropicEngine(meta, () => {}, undefined, 0, {
      resolveTarget: () => ({ model, providerId: provider.id, credentialProvider: provider, baseUrl: provider.baseUrl,
        endpoint: provider.baseUrl + '/messages', headers: {} }),
      acquireProviderRequest: () => true, releaseProviderRequest: () => {}, streamMessage: forbid,
      modelAttempts: { execute: async attempt => { requests.push(attempt.body); throw stop } }
    })
    engine.finishTurnError = error => { if (error !== stop) throw error }
    await engine.runTurn(payload, controller)
  } else {
    const engine = new OpenAIEngine(meta, () => {})
    const auth = { baseUrl: provider.baseUrl, headers: {}, authMode: 'none', provider, providerId: provider.id }
    const prepared = await engine.augmentPayloadWithLayeredMemory(payload)
    engine.activeOutboundContext = prepared.manifest
    engine.fetchWithRetry = async (_url, init) => { requests.push(JSON.parse(init.body)) }
    await engine[provider.id === 'chat' ? 'runChatCompletion' : 'runResponsesLoop'](prepared.payload, controller, auth)
  }
}

async function main() {
  const store = await new ProjectWorkspaceStore(profile).open()
  for (const provider of providers) {
    const id = 'preview-' + provider.id
    const folder = join(root, id)
    fs.mkdirSync(folder)
    const file = join(folder, 'README.md')
    fs.writeFileSync(file, initial)
    const project = await store.createWorkspace({ name: id, kind: 'software', resources: [
      { kind: 'directory', label: 'Guide', path: folder, dataClass: 'S2', egressPolicy: 'local_only' }
    ] })
    const meta = { id, cwd, workspaceId: project.id, projectId: project.id, createdAt: 1, title: id, model,
      providerId: provider.id, engine: provider.engine, routingScope: 'fixed', taskStrategy: 'execute',
      permissionMode: 'default', status: 'idle', contextTokens: 0, costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
    const preview = () => policy.previewOutboundContext(meta, profile, { text: prompt })
    const old = await preview()
    assert(old.outboundPreviewDigest && !old.blocked && !old.failoverAllowed)
    const submit = async view => {
      const raw = normalizeSendPayload(id, { text: prompt, outboundPreviewDigest: view.outboundPreviewDigest })
      // Before R404 the manager checked the same draft twice without reading
      // the actual project sources. Run that original route when comparing.
      const binding = policy.verifyOutboundDraft ? await policy.verifyOutboundDraft(meta, profile, raw) : undefined
      policy.assertOutboundDraftCurrent(meta, raw, binding)
      const payload = normalizeStableMessagePayload(raw)
      if (binding) payload[verifiedResourceDigest] = binding
      return payload
    }
    const pending = await submit(old)
    const entries = []
    Object.assign(manager, {
      get: key => key === id ? { meta } : undefined,
      subscribe: () => {}, assertInteractiveExecutionAuthorized: () => {},
      persistTaskRunLifecycleBarrier: () => {}, getTranscript: () => entries,
      send: async (key, raw) => {
        assert.equal(key, id)
        entries.push({ event: { kind: 'user-message', messageId: raw.messageId, text: raw.text,
          attachments: raw.images, payloadDigest: messagePayloadDigest(raw) } })
        return true
      }
    })
    const service = getSessionInputService(profile)
    const queue = (key, view) => service.queue(id, key, normalizeSendPayload(id, {
      text: prompt, outboundPreviewDigest: view.outboundPreviewDigest
    }), { followUpBehavior: 'queue' })
    const delayed = await queue('first', old)
    assert.equal(delayed.followUp.state, 'armed')
    await check(provider.id + ' unchanged draft survives repeated reads', async () => {
      assert.equal((await preview()).outboundPreviewDigest, old.outboundPreviewDigest)
      const count = requests.length
      await intercept(meta, provider, pending)
      assert.equal(requests.length, count + 1)
      const text = JSON.stringify(requests.at(-1))
      assert(text.includes(initial) && text.includes(prompt) && text.includes('LAYERED_MEMORY'))
      assert(!text.includes(old.outboundPreviewDigest))
    })
    fs.writeFileSync(file, changed)
    const fresh = await preview()
    const stale = error => error.code === 'OUTBOUND_CONTEXT_STALE'
    await check(provider.id + ' same path and length change invalidates preview', async () => {
      assert.notEqual(fresh.outboundPreviewDigest, old.outboundPreviewDigest)
    })
    await check(provider.id + ' queued draft sees new project data before send', () => assert.rejects(submit(old), stale))
    await check(provider.id + ' real follow-up outbox does not consume or replay a stale draft', async () => {
      await assert.rejects(service.apply(id, 'first'), stale)
      await assert.rejects(service.apply(id, 'first'), stale)
      const [row] = await service.list(id)
      assert.equal(row.phase, 'queued')
      assert.deepEqual(row.payload, delayed.payload)
      assert.equal(entries.length, 0)
      assert.equal((await service.cancel(id, 'first')).phase, 'cancelled')
    })
    await check(provider.id + ' fresh follow-up is accepted only once', async () => {
      const before = entries.length
      await queue('second', fresh)
      assert.equal((await service.apply(id, 'second')).phase, 'applied')
      assert.equal((await service.apply(id, 'second')).phase, 'applied')
      assert.equal(entries.length, before + 1)
    })
    await check(provider.id + ' replacement after final manager check cannot enter request', async () => {
      const count = requests.length
      await assert.rejects(intercept(meta, provider, pending), stale)
      assert.equal(requests.length, count)
    })
    await check(provider.id + ' new preview transmits only the new version to the in-memory interceptor', async () => {
      const count = requests.length
      await intercept(meta, provider, await submit(fresh))
      assert.equal(requests.length, count + 1)
      const text = JSON.stringify(requests.at(-1))
      assert(text.includes(changed) && !text.includes(initial))
      assert(!JSON.stringify(fresh).includes(changed))
    })
    await check(provider.id + ' main-only verification never enters draft JSON or the wire', async () => {
      const spoof = normalizeSendPayload(id, { text: prompt, verifiedResourceDigest: 'forged', [verifiedResourceDigest]: 'forged' })
      assert.equal(spoof[verifiedResourceDigest], undefined)
      assert.equal(spoof.verifiedResourceDigest, undefined)
      const held = await submit(fresh)
      assert.equal(JSON.stringify(held), JSON.stringify(normalizeStableMessagePayload(spoof)))
      assert(!JSON.stringify(requests).includes(fresh.outboundPreviewDigest))
      if (held[verifiedResourceDigest]) assert(!JSON.stringify(requests).includes(held[verifiedResourceDigest]))
    })
    await check(provider.id + ' an unselected file never enters the prompt or invalidates the preview', async () => {
      const unrelated = 'EXCLUDED_ROOT_FILE'
      fs.writeFileSync(join(folder, 'Guide.md'), unrelated)
      assert.equal((await preview()).outboundPreviewDigest, fresh.outboundPreviewDigest)
      await intercept(meta, provider, await submit(fresh))
      assert(!JSON.stringify(requests.at(-1)).includes(unrelated))
    })
    const renamed = join(folder, 'STATUS.md')
    fs.renameSync(file, renamed)
    const pathView = await preview()
    await check(provider.id + ' changed citation path with identical file bytes is a different decision', async () => {
      assert.notEqual(pathView.outboundPreviewDigest, fresh.outboundPreviewDigest)
      await assert.rejects(submit(fresh), stale)
    })
    const opened = await submit(pathView)
    fs.writeFileSync(file, 'ADDITIONAL_SOURCE')
    await check(provider.id + ' new document in an already selected directory cannot ride the previous approval', async () => {
      const count = requests.length
      await assert.rejects(submit(pathView), stale)
      await assert.rejects(intercept(meta, provider, opened), stale)
      assert.equal(requests.length, count)
    })
    const latest = await preview()
    const verified = await submit(latest)
    const current = await store.getWorkspace(project.id)
    await store.updateWorkspace(project.id, { resources: current.resources.map(item => ({ ...item, egressPolicy: 'deny' })) }, current.revision)
    await check(provider.id + ' project policy change must invalidate even when draft bytes are unchanged', async () => {
      const count = requests.length
      await assert.rejects(submit(latest), stale)
      await assert.rejects(intercept(meta, provider, verified), stale)
      assert.equal(requests.length, count)
    })
    await check(provider.id + ' refreshed no-egress preview excludes both documents', async () => {
      const view = await preview()
      assert(view.items.some(item => item.kind === 'project_resource' && item.decision === 'excluded'))
      const count = requests.length
      await intercept(meta, provider, await submit(view))
      assert.equal(requests.length, count + 1)
      const body = JSON.stringify(requests.at(-1))
      assert(!body.includes(changed) && !body.includes('ADDITIONAL_SOURCE') && body.includes(prompt))
    })
  }
  assert.equal(network, 0)
  console.log(JSON.stringify({ passed: checks.filter(Boolean).length, failed: checks.filter(x => !x).length, requests: requests.length, network }))
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
else module.exports = { policy, ProjectWorkspaceStore, profile, root, cwd, providers, model, normalizeSendPayload,
  verifiedResourceDigest, normalizeStableMessagePayload, requests, intercept, network: () => network }
