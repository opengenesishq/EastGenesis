// node --import tsx scripts/provider-credential-eligibility-required.cjs [report.json]
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { create, providers: p, report, setAvailable } = require('./lib/provider-routing-fixture.cjs')
const { pass, end } = report('provider-credential-eligibility')
const { redeemProviderCredentialLease: redeem } = require('../src/main/providerCredentialRuntime.ts')
const { replaceProviderCredentialMetricsForTest: metrics } = require('../src/main/provider/providerCredentialMetrics.ts')
const { credentialFingerprint } = require('../src/main/provider/providerCredentialIdentity.ts')
const { resolveOpenAiAuthConfig } = require('../src/main/provider/openAiAuthorizationRouting.ts')
const { selectProviderKey } = require('../src/main/providerKeyRouting.ts')
const { resolveRuntimeSessionRoute } = require('../src/main/model/session-runtime-routing.ts')
const { storeProviderAuthorizationAccount, updateStoredProviderAuthorizationAccountPolicy } = require('../src/main/provider/providerAuthorizationStore.ts')
const { issueProviderAuthorizationAccountLease } = require('../src/main/provider/providerAuthorizationService.ts')

const scope = id => ({ providerId: id, projectId: 'test-project', sessionId: 'test-session', operationId: randomUUID() })
const current = id => p.getProvider(id)
const view = id => p.toView(current(id))
const auth = id => resolveOpenAiAuthConfig({ provider: current(id), providerId: id, model: 'gpt-4o', protocol: 'chat' })
function issue(id, key, options) {
  const op = scope(id)
  const selected = p.issueProviderCredentialLease(current(id), op, options, key)
  assert.equal(selected.available, true)
  assert.ok(selected.lease)
  assert.ok(!('stillAllowed' in selected.lease))
  return { ...selected, op }
}
function rejects({ lease, op }, code = 'unavailable', now) {
  assert.throws(() => redeem(lease, op, now), e => e.code === code)
  assert.throws(() => redeem(lease, op, now), e => e.code === 'not_found')
}
function blocked(id, code, key) {
  const selected = p.selectProviderCredential(current(id))
  const provider = view(id)
  assert.equal(selected.available, false)
  assert.equal(provider.credentialSelectable, false)
  assert.equal(provider.credentialBlockedCode, code)
  assert.equal(selected.blockedCode, code)
  assert.equal(auth(id).authorizationRouteReason, provider.credentialRouteReason)
  assert.equal(auth(id).available, false)
  if (code !== 'missing') assert.doesNotMatch(provider.credentialRouteReason, /缺少 API Key/)
  const bound = p.issueProviderCredentialLease(current(id), scope(id), {}, key)
  assert.equal(bound.available, false)
  assert.equal(bound.blockedCode, code)
  assert.ok(!bound.lease)
}
function keyChecks() {
  const pair = create({ additionalTokens: [{ token: randomUUID() }] })
  const id = pair.id
  const [one, two] = pair.apiKeys.map(key => key.id)
  assert.equal(pair.selectableKeyCount, 2)
  const valid = issue(id, one)
  assert.ok(redeem(valid.lease, valid.op).available)
  rejects(valid, 'not_found')
  pass('single-redemption')
  const mismatch = issue(id, one)
  rejects({ ...mismatch, op: scope(id) }, 'scope_mismatch')
  pass('wrong-operation-consumed')
  const ttl = issue(id, one, { ttlMs: 101 })
  rejects(ttl, 'expired', ttl.lease.expiresAt)
  pass('ttl-exclusive')
  const denied = issue(id, one, { stillAllowed: () => false })
  rejects(denied)
  pass('caller-policy-and-provider-policy')
  const before = current(id)
  const firstLease = issue(id, one)
  p.updateProvider(id, { activeKeyId: one, credentialRoutingMode: 'manual' })
  rejects(firstLease)
  assert.equal(p.issueProviderCredentialLease(before, scope(id), {}, one).blockedCode, 'binding_changed')
  assert.equal(p.issueProviderCredentialLease(current(id), scope(id), {}, two).blockedCode, 'manual')
  pass('reject-stale-connection-and-unselected-manual-key')
  const prior = issue(id, one)
  p.updateProvider(id, { activeKeyId: two })
  rejects(prior)
  assert.equal(view(id).activeKeyId, two)
  pass('manual-binding-changed-before-send')
  const priorDisable = issue(id, two)
  p.updateProvider(id, { keyUpdates: [{ id: two, disabled: true }] })
  rejects(priorDisable)
  p.reloadProviderProfileStoreFromDisk()
  blocked(id, 'disabled', two)
  assert.equal(view(id).configuredKeyId, two)
  assert.equal(view(id).selectableKeyCount, 0)
  assert.equal(view(id).ready, true) // The other key exists but is outside manual authority.
  pass('manual-disabled-reload-no-fallback')
  p.updateProvider(id, { removeKeyIds: [two] })
  p.reloadProviderProfileStoreFromDisk()
  blocked(id, 'manual')
  assert.equal(view(id).configuredKeyId, undefined)
  pass('manual-removed-reload-no-fallback')
  p.updateProvider(id, { activeKeyId: one, keyUpdates: [{ id: one, policy: {
    monthlyBudgetUsd: 5, minimumBalanceUsd: 3, failureCooldownMinutes: 7
  } }] })
  const budget = issue(id, one)
  metrics(new Map([[credentialFingerprint(id, one), 5]]))
  rejects(budget)
  blocked(id, 'budget', one)
  pass('budget-reached-after-issuance')
  metrics(new Map())
  const balance = issue(id, one)
  metrics(new Map(), new Map([[id + '\0' + one, 2.99]]))
  rejects(balance)
  blocked(id, 'balance', one)
  metrics(new Map(), new Map([[id + '\0' + one, 3]]))
  assert.equal(view(id).credentialSelectable, true)
  pass('balance-floor-after-issuance')
  const inaccessible = issue(id, one)
  setAvailable(false)
  rejects(inaccessible)
  blocked(id, 'unreadable', one)
  assert.match(view(id).credentialRouteReason, /设置.*原连接.*重新输入.*保存密钥/)
  setAvailable(true)
  assert.equal(view(id).credentialSelectable, true)
  pass('storage-locked-unlocked')
  const cold = issue(id, one)
  const failed = Date.now() - 60_000, deadline = failed + 7 * 60_000
  p.rotateProviderKey({ providerId: id, failedKeyId: one, reason: '429', refusalOutcome: 'rate_limited', now: failed })
  rejects(cold)
  p.reloadProviderProfileStoreFromDisk()
  blocked(id, 'cooldown', one)
  assert.equal(view(id).credentialRetryAt, deadline)
  assert.equal(view(id).apiKeys[0].routingRetryAt, deadline)
  assert.equal(p.selectProviderCredential(current(id)).refusalOutcome, 'rate_limited')
  assert.match(view(id).credentialRouteReason, /[0-9]{2}:[0-9]{2}/)
  assert.equal(selectProviderKey(current(id).apiKeys, { now: deadline - 1 }).issue.code, 'cooldown')
  assert.equal(selectProviderKey(current(id).apiKeys, { now: deadline }).key.id, one)
  pass('seven-minute-cooldown-reload-expiry-and-revocation')
  for (const routingScope of ['global', 'provider', 'fixed']) {
    assert.throws(() => resolveRuntimeSessionRoute({
      meta: { providerId: id, model: routingScope === 'fixed' ? 'gpt-4o' : 'auto', routingScope,
        engine: 'openai', costUsd: 0, driveMode: 'core', id: 'test-session' },
      payload: { text: '本地测试' }, providers: [view(id)], history: []
    }), error => error.message.includes(view(id).credentialRouteReason))
    pass('route-reason-' + routingScope)
  }
  const fallback = create({ additionalTokens: [{ token: randomUUID() }] })
  const [a, b] = fallback.apiKeys
  const rotated = p.rotateProviderKey({ providerId: fallback.id, failedKeyId: a.id,
    reason: '429', refusalOutcome: 'rate_limited' })
  assert.equal(rotated.toKeyId, b.id)
  assert.equal(view(fallback.id).activeKeyId, b.id)
  assert.equal(p.issueProviderCredentialLease(current(fallback.id), scope(fallback.id), {}, a.id).blockedCode, 'cooldown')
  assert.equal(issuedKey(fallback.id), b.id)
  pass('automatic-select-next-never-rebind-a-stale-key')
  const anonymous = create({ authMode: 'none', token: undefined })
  assert.deepEqual([anonymous.ready, anonymous.hasToken, anonymous.credentialSelectable], [true, false, true])
  assert.equal(auth(anonymous.id).environmentCredential, false)
  assert.ok(!p.issueProviderCredentialLease(current(anonymous.id), scope(anonymous.id)).lease)
  pass('local-no-auth-no-lease')
  const absent = create({ token: undefined })
  blocked(absent.id, 'missing')
  const old = auth('absent-provider')
  assert.equal(old.available, false)
  assert.equal(old.environmentCredential, false)
  pass('deleted-connection-never-falls-back-to-environment')
}
function issuedKey(id) {
  const bound = issue(id)
  assert.ok(redeem(bound.lease, bound.op).available)
  return bound.lease.keyId
}
async function oauthChecks() {
  const accountId = 'synthetic-account', service = 'xai-oauth'
  const { id } = create({ token: undefined, authorization: {
    method: 'device-code', schemaVersion: 1, provider: service, status: 'authorized',
    accountId, accountRoutingMode: 'manual'
  } })
  assert.equal(view(id).credentialBlockedCode, 'authorization')
  storeProviderAuthorizationAccount({ id: accountId, providerId: id, label: 'test', service,
    refreshToken: randomUUID(), authenticatedAt: Date.now() })
  assert.equal(view(id).credentialSelectable, true)
  assert.equal(auth(id).available, true)
  assert.equal(view(id).hasToken, false)
  pass('authorized-account-does-not-require-api-key')
  let calls = 0
  const fixture = async url => {
    calls++
    const origin = new URL(url).origin
    const claims = Buffer.from(JSON.stringify({ sub: accountId })).toString('base64url')
    return Response.json(String(url).includes('well-known')
      ? { issuer: origin, token_endpoint: origin + '/token', device_authorization_endpoint: origin + '/device' }
      : { access_token: 'test.' + claims + '.fixture', expires_in: 3600 })
  }
  const op = scope(id)
  const request = await issueProviderAuthorizationAccountLease(current(id), accountId, op, fixture)
  assert.equal(calls, 2)
  updateStoredProviderAuthorizationAccountPolicy(id, accountId, service, { enabled: false })
  rejects({ ...request, op })
  assert.equal(view(id).credentialSelectable, false)
  assert.equal(auth(id).available, false)
  await assert.rejects(issueProviderAuthorizationAccountLease(current(id), accountId, scope(id), fixture))
  assert.equal(calls, 2)
  pass('authorization-revoked-after-issuance-no-new-refresh')
}
async function main() {
  keyChecks()
  await oauthChecks()
  end()
}
main().catch(error => { console.error(error); process.exitCode = 1 })
