'use strict'
// These responses stay in memory. No URI is opened, no system credentials are used.
const { randomUUID } = require('node:crypto')
const { api, accounts, p, auth, service, now } = require('./r404-authorization-fixture.cjs')

function device({ principal = randomUUID(), pause, reply, unavailable = false } = {}) {
  const mock = api(principal)
  const reached = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const deviceCode = randomUUID()
  const calls = []
  let blocked = false
  const fetch = async (url, init) => {
    const { pathname, origin } = new URL(url)
    const stage = pathname.includes('well-known') ? 'metadata' : pathname === '/device' ? 'device'
      : pathname === '/token' ? 'token' : pathname.endsWith('/models') ? 'models' : 'unexpected'
    calls.push(stage)
    if (stage === pause && !blocked) {
      blocked = true
      reached.resolve()
      await resume.promise
    }
    if (stage === 'device') {
      if (reply === 'device_failed') return Response.json({ error: 'denied' }, { status: 400 })
      return Response.json({
        device_code: deviceCode, user_code: randomUUID(), verification_uri: origin + '/verify',
        expires_in: 120, interval: 2
      })
    }
    if (stage === 'token') {
      if (init?.body?.get('device_code') !== deviceCode) {
        calls.push('wrong-device')
        return Response.json({ error: 'denied' }, { status: 400 })
      }
      if (reply && calls.filter(x => x === 'token').length === 1) {
        return Response.json({ error: reply }, { status: 400 })
      }
    }
    if (stage === 'models' && unavailable) return new Response(null, { status: 503 })
    if (stage === 'unexpected') throw Error('Unexpected transport')
    return mock.fetch(url, init)
  }
  return { fetch, calls, principal, replacement: mock.replacement, reached: reached.promise, resume: resume.resolve }
}

function login(id, options) {
  const remote = device(options)
  const start = () => id
    ? auth.startProviderAuthorization(id, remote.fetch, now)
    : auth.startQuickProviderAuthorization(remote.fetch, now)
  const poll = (flow, at = now + 1) => id
    ? auth.pollProviderAuthorization(id, flow.flowId, remote.fetch, at)
    : auth.pollQuickProviderAuthorization(flow.flowId, remote.fetch, at)
  function bound(result) {
    const accountId = remote.principal
    const providerId = id || result?.provider?.id
    return result?.status === 'authorized' && result.provider.id === providerId &&
      result.provider.authorization?.status === 'authorized' && result.account.id === accountId &&
      p.getProvider(providerId)?.authorization?.accountId === accountId &&
      accounts.resolveProviderAuthorizationRefreshToken(providerId, accountId, service) === remote.replacement
  }
  return { start, poll, remote, bound }
}

// Only compare opaque local values for equality. Never print their contents.
function snapshot() {
  return JSON.stringify(p.listProviders().map(({ id }) => {
    const entries = accounts.listProviderAuthorizationAccountsFromStore(id, undefined, service)
    return [p.getProvider(id), entries.map(row => [
      row, row.enabled === false ? undefined : accounts.resolveProviderAuthorizationRefreshToken(id, row.id, service)
    ])]
  }))
}

module.exports = { login, snapshot }
