// node --import tsx scripts/frozen-continuation-eligibility-required.cjs [report.json]
'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { create, providers: p, report } = require('./lib/provider-routing-fixture.cjs')
const { getSettings, updateSettings } = require('../src/main/settings.ts')
const { frozenPolicyForSessionRun } = require('../src/main/task/frozen-routing-from-session.ts')
const { lastSuccessfulContinuationAttempt } = require('../src/main/task/frozen-routing-continuation.ts')
const { takeSessionTurnRoute } = require('../src/main/model/session-turn-route.ts')
const { assertOutboundContextAllowed, prepareOutboundContext } = require('../src/main/project-workspace/outbound-context-policy.ts')
const { pass, end } = report('frozen-continuation-eligibility')

function connection(model, preferred) {
  return create({
    name: model,
    models: [model],
    baseUrl: preferred ? 'http://127.0.0.1:1/v1' : 'http://127.0.0.1:2/v1',
    advancedConfig: { schemaVersion: 1, modelProfiles: [{
      model, capabilities: preferred ? ['text', 'tools', 'coding', 'reasoning', 'summarization', 'longcontext'] : ['text', 'tools'],
      pricing: { currency: 'USD', inputPerMillion: preferred ? 0.1 : 100, outputPerMillion: preferred ? 0.2 : 100, source: 'user' },
      contextWindow: 128000
    }] }
  })
}

async function main() {
  const a = connection('fixture-a', true)
  const b = connection('fixture-b', false)
  const key = a.apiKeys[0].id
  p.updateProvider(a.id, { keyUpdates: [{ id: key, policy: { failureCooldownMinutes: 7 } }] })
  updateSettings({ defaultProviderId: a.id, defaultModel: 'auto', defaultTaskStrategy: 'view',
    fallbackProviderId: b.id, fallbackModel: b.models[0], failoverEnabled: true })
  const meta = { id: randomUUID(), workItemId: randomUUID(), costUsd: 0, createdAt: Date.now(),
    contextTokens: 0, providerId: a.id, model: 'auto', engine: 'openai', routingScope: 'global',
    businessLineId: 'assistant', driveMode: 'core', cwd: process.env.CAOGEN_USER_DATA }
  const run = { id: randomUUID(), sessionId: meta.id, taskId: randomUUID() }
  const payload = { messageId: randomUUID(), text: 'short text' }
  const policy = frozenPolicyForSessionRun(meta, run, payload)
  assert.equal(policy?.initialTarget.providerId, a.id)
  assert.equal(takeSessionTurnRoute(meta, payload).providerId, a.id)
  assert.equal(policy.retryTargets.length, 1)
  const backup = policy.retryTargets[0]
  assert.equal(backup.providerId, b.id)
  assert.equal(policy.effectivePolicy.failure.kind, 'retry_allowed_targets')
  pass('automatic-freeze-two-same-protocol-targets')
  meta.providerId = b.id
  const previous = { ...run, status: 'completed', routingPolicy: policy }
  const success = { ...backup, status: 'succeeded', outcome: 'success', id: randomUUID(),
    runId: run.id, workItemId: meta.workItemId }
  const fail = refusalOutcome => p.rotateProviderKey({ providerId: a.id, failedKeyId: key,
    reason: '429', refusalOutcome, expectedConnection: policy.qualifiedTargets.find(t => t.providerId === a.id).connectionIdentity })
  function follow({ current = meta, prior = previous, message = {}, attempt = success } = {}) {
    const payload = { messageId: randomUUID(), text: 'follow up', ...message }
    const fresh = { ...run, id: randomUUID() }
    const next = frozenPolicyForSessionRun(current, fresh, payload, prior, attempt ?? undefined)
    assert.deepEqual(next.initialTarget, policy.initialTarget)
    assert.deepEqual(next.qualifiedTargets, policy.qualifiedTargets)
    assert.deepEqual(next.retryTargets, policy.retryTargets)
    assert.equal(next.owner.runId, fresh.id)
    const route = takeSessionTurnRoute(current, payload)
    assert.equal(takeSessionTurnRoute(current, payload), undefined)
    return route
  }
  const reject = (overrides, expected, id) => {
    assert.throws(() => follow(overrides), expected)
    pass(id)
  }
  fail()
  reject({}, /冷却/, 'label-without-http-evidence')
  fail('rate_limited')
  p.reloadProviderProfileStoreFromDisk()
  const primary = p.listProviders().find(item => item.id === a.id)
  assert.equal(primary.credentialBlockedCode, 'cooldown')
  assert.equal(primary.credentialRetryAt - primary.apiKeys[0].lastFailureAt, 7 * 60000)
  assert.equal(p.selectProviderCredential(p.getProvider(a.id)).refusalOutcome, 'rate_limited')
  pass('http-outcome-and-custom-duration-survive-reload')
  const page = { events: [{ kind: 'model_attempt.succeeded', attemptId: success.id }], attempts: [success], hasMore: false }
  const trusted = await lastSuccessfulContinuationAttempt(meta, previous, async filter => {
    assert.equal(filter.runId, previous.id)
    return page
  })
  assert.equal(trusted, success)
  for (const patch of [
    { events: [...page.events, { kind: 'model_attempt.failed', attemptId: 'different' }] },
    { hasMore: true },
    { attempts: [{ ...success, executorReceipt: { component: 'model_dag_decomposer' } }] }
  ]) assert.equal(await lastSuccessfulContinuationAttempt(meta, previous, async () => ({ ...page, ...patch })), undefined)
  pass('only-last-complete-nondecomposer-attempt-qualifies')
  const route = follow({ attempt: trusted })
  assert.equal(route.providerId, b.id)
  assert.equal(route.model, b.models[0])
  assert.equal(route.crossValidationPlan.enabled, false)
  assert.equal(route.decision.providerId, b.id)
  pass('previous-success-within-unchanged-policy-one-shot-only')
  reject({ attempt: null }, /冷却/, 'display-projection-alone-is-insufficient')
  reject({ attempt: { ...success, runId: randomUUID() } }, /冷却/, 'wrong-run')
  reject({ attempt: { ...success, workItemId: randomUUID() } }, /冷却/, 'wrong-task')
  const differentTask = randomUUID()
  reject({ current: { ...meta, workItemId: differentTask }, attempt: { ...success, workItemId: differentTask } },
    /冷却/, 'frozen-owner-mismatch')
  reject({ attempt: { ...success, model: 'other' } }, /冷却/, 'wrong-model')
  reject({ attempt: { ...success, protocol: 'anthropic.messages' } }, /冷却/, 'wrong-protocol')
  reject({ prior: { ...previous, status: 'failed' } }, /冷却/, 'failed-run')
  reject({ prior: { ...previous, pendingPermissionRequestId: 'pending' } }, /冷却/, 'pending-approval')
  reject({ prior: { ...previous, toolExecutions: [{ status: 'unknown_outcome' }] } }, /冷却/, 'unknown-tool-outcome')
  reject({ prior: { ...previous, effects: [{ status: 'waiting_reconciliation' }] } }, /冷却/, 'unreconciled-effect')
  reject({ current: { ...meta, routingScope: 'provider' } }, /冷却/, 'current-scope-provider')
  reject({ current: { ...meta, routingScope: 'fixed', model: b.models[0] } }, /冷却/, 'current-scope-fixed')
  updateSettings({ failoverEnabled: false })
  reject({}, /冷却/, 'failover-disabled-between-turns')
  const expert = getSettings().routingExpertPolicy
  updateSettings({ failoverEnabled: true, routingExpertPolicy: { ...expert, allowedProviderIds: [a.id] } })
  reject({}, /当前策略/, 'current-allowlist-excludes-backup')
  updateSettings({ routingExpertPolicy: expert })
  reject({ message: { images: [{ mime: 'image/png', data: 'fixture' }] } }, /视觉|图片|图像|多模态|vision/, 'image-on-text-only-backup')
  reject({ current: { ...meta, contextTokens: 140000 } }, /上下文|容量|context|预算/, 'history-exceeds-backup-window')

  const rootDir = process.env.CAOGEN_USER_DATA
  const deny = async (egressPolicy, receiver) => {
    const { manifest } = await prepareOutboundContext({ meta, rootDir, providerId: receiver.id,
      model: receiver.models[0], payload: { text: 'no outbound' }, additionalItems: [
        { id: 'example', kind: 'message', decision: 'included', label: 'fixture', dataClass: 'S2', egressPolicy }
      ] })
    await assert.rejects(() => assertOutboundContextAllowed({ manifest, rootDir, providerId: b.id, model: b.models[0] }),
      error => error.code === 'OUTBOUND_CONTEXT_DENIED')
  }
  await deny('deny', b)
  pass('egress-denied-on-continuation-receiver')
  await deny('local_only', a)
  pass('frozen-egress-receiver-cannot-switch')
  const originalTime = Date.now
  try {
    Date.now = () => primary.credentialRetryAt - 1
    assert.equal(follow().providerId, b.id)
    Date.now = () => primary.credentialRetryAt
    assert.equal(follow().providerId, a.id)
    assert.equal(await lastSuccessfulContinuationAttempt(meta, previous, async () => {
      throw new Error('Healthy primary does not need a backup query')
    }), undefined)
  } finally { Date.now = originalTime }
  pass('cooldown-edge-rechecked-on-next-message')
  p.updateProvider(b.id, { baseUrl: 'http://127.0.0.1:3/v1' })
  reject({}, /迁移/, 'moved-backup-requires-credential-migration')
  p.updateProvider(b.id, { token: randomUUID() })
  reject({}, /connection identity/, 'changed-backup-connection-rejected')
  p.updateProvider(a.id, { keyUpdates: [{ id: key, policy: { failureCooldownMinutes: 8 } }] })
  const refreshed = p.getProvider(a.id)
  const before = p.toView(refreshed).apiKeys[0].lastFailureAt
  p.rotateProviderKey({ providerId: a.id, failedKeyId: key, reason: 'stale', now: Date.now() + 10000,
    expectedConnection: policy.qualifiedTargets.find(item => item.providerId === a.id).connectionIdentity,
    refusalOutcome: 'auth_failed' })
  assert.equal(p.toView(p.getProvider(a.id)).apiKeys[0].lastFailureAt, before)
  pass('stale-http-response-cannot-mark-replaced-connection')
  end()
}
main().catch(error => { console.error(error.message, error.stack.split('\n').slice(1, 3)); process.exitCode = 1 })

