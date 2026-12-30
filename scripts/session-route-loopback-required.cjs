#!/usr/bin/env node
'use strict'
// Run after electron-vite build. Only temporary profiles and loopback transports.
// node scripts/session-route-loopback-required.cjs [scenario] [report-dir]
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const { createServer } = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { profileEnvironment, listen, withDesktop, element, click, observe, view } = require('./session-restart-loopback-required.cjs')
const marks = ['FIRST-599', 'TRACE-599', 'ASK-431', 'REPLY-431']
const scenarios = {
  healthy: { scope: 'global', expected: ['A1', 'A1'] },
  click: { scope: 'global', limit: true, expected: ['A1', 'B1', 'B1'] },
  enter: { scope: 'global', limit: true, enter: true, expected: ['A1', 'B1', 'B1'] },
  single: { scope: 'provider', pair: true, limit: true, expected: ['A1', 'A2', 'A2'] },
  multiple: { scope: 'provider', pair: true, multi: true, limit: true, expected: ['A1', 'A2', 'A2'] },
  manual: { scope: 'provider', pair: true, manual: true, limit: true, blocked: true, expected: ['A1'] },
  fixed: { scope: 'fixed', limit: true, blocked: true, expected: ['A1'] },
  unavailable: { scope: 'global', limit: true, all: true, blocked: true, expected: ['A1', 'B1'] },
  expires: { scope: 'global', limit: true, expires: true, expected: ['A1', 'B1', 'A1'] }
}

function endpoint(name, labels, result, scenario) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      result.unexpected++
      res.writeHead(404).end()
      return
    }
    const parts = []
    for await (const part of req) parts.push(part)
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'))
    const text = JSON.stringify(body.messages)
    const [first, reply, next] = marks.slice(0, 3).map(word => text.indexOf(word))
    const label = labels.get(req.headers.authorization)
    const valid = Boolean(label && label[0] === name)
    const limited = scenario.limit && (label === 'A1' || scenario.all) &&
      (!scenario.expires || !result.requests.some(item => item.key === label))
    result.requests.push({
      endpoint: name, key: valid ? label : 'unknown',
      model: ['fixture-a', 'fixture-a2', 'fixture-b'].includes(body.model) ? body.model : 'other',
      status: valid ? limited ? 429 : 200 : 403,
      first: first >= 0, reply: reply > first, next: next > reply, count: text.split(marks[2]).length - 1
    })
    if (!valid || limited) {
      res.writeHead(valid ? 429 : 403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { type: 'rate_limit_error', message: 'Synthetic rate limit', code: 'rate_limit_exceeded' } }))
      return
    }
    const send = (delta, finish_reason, usage) => res.write('data: ' + JSON.stringify({
      id: 'fixture-' + result.requests.length, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }], usage
    }) + '\n\n')
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    send({ role: 'assistant', content: next >= 0 ? marks[3] : marks[1] }, null)
    send({}, 'stop', { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 })
    res.end('data: [DONE]\n\n')
  })
}

async function initialize(page, scenario, ports, samples) {
  return page.evaluate(async ({ scenario, ports, samples, prompt }) => {
    const api = window.agentDesk
    if ((await api.listSessions()).length || (await api.listProviders()).length) throw new Error('Profile not empty')
    const provider = async (name, port, models, token, second) => api.createProvider({
      name, engine: 'openai', openaiProtocol: 'chat', models,
      baseUrl: 'http://127.0.0.1:' + port + '/v1', token, credentialRoutingMode: scenario.manual ? 'manual' : 'preferred',
      additionalTokens: second ? [{ token: second }] : undefined,
      advancedConfig: { schemaVersion: 1, modelProfiles: models.map(model => {
        const preferred = model === 'fixture-a'
        return { model, capabilities: preferred ? ['text', 'tools', 'reasoning', 'coding', 'summarization', 'longcontext'] : ['text', 'tools'],
          pricing: { currency: 'USD', inputPerMillion: preferred ? 0.1 : 100, outputPerMillion: preferred ? 0.2 : 100, source: 'user' },
          contextWindow: 128000 }
      }) }
    })
    const main = await provider('A', ports[0], scenario.multi ? ['fixture-a', 'fixture-a2'] : ['fixture-a'], samples[0], scenario.pair ? samples[1] : null)
    const other = await provider('B', ports[1], ['fixture-b'], samples[2])
    if (![main, other].every(p => p.ready && p.credentialStorage === 'encrypted')) throw new Error('Synthetic credentials cannot be persisted')
    await api.updateProvider(main.id, { keyUpdates: [{ id: main.apiKeys[0].id, policy: { failureCooldownMinutes: scenario.expires ? 1 : 7 } }] })
    await api.updateSettings({ defaultProviderId: main.id, defaultModel: 'auto', defaultTaskStrategy: 'view',
      fallbackProviderId: other.id, fallbackModel: 'fixture-b', failoverEnabled: true })
    const settings = await api.getSettings()
    if (settings.fallbackProviderId !== other.id || !settings.failoverEnabled) throw new Error('Failover setting did not persist')
    const receipt = await api.submitPersonalTask({ text: prompt, clientRequestId: crypto.randomUUID(), businessLineId: 'assistant',
      driveMode: 'core', taskStrategy: 'view', routingScope: scenario.scope,
      providerId: scenario.scope === 'global' ? 'auto-provider' : main.id, model: scenario.scope === 'fixed' ? 'fixture-a' : 'auto' })
    if (receipt.status !== 'submitted') throw new Error('Unexpected submission ' + receipt.status + ' / ' + receipt.error?.code)
    return { id: receipt.binding.sessionId, main: main.id, other: other.id }
  }, { scenario, ports, samples, prompt: marks[0] })
}

async function snapshot(page, session) {
  return page.evaluate(async session => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(s => s.id === session.id)
    const name = id => id === session.main ? 'A' : id === session.other ? 'B' : 'other'
    const providers = (await api.listProviders()).map(p => ({
      provider: name(p.id), configured: p.ready, selectable: p.credentialSelectable,
      reason: p.credentialBlockedCode, keys: p.apiKeys.map((k, index) => ({
        index: index + 1, selected: k.active, reason: k.routingBlockedCode,
        cooldownMinutes: k.routingRetryAt && (k.routingRetryAt - k.lastFailureAt) / 60000,
        pending: k.routingRetryAt && k.routingRetryAt > Date.now()
      }))
    }))
    const items = (await api.getTranscript(session.id)).map(item => item.event)
    const status = meta?.status
    const error = meta?.lastError || items.filter(e => e.kind === 'turn-result' && e.isError).at(-1)?.resultText || ''
    const issue = !error ? undefined : /冷却/.test(error) ? 'cooldown' : /仅授权重试|Supervisor/.test(error) ? 'supervisor'
      : /已授权待恢复/.test(error) ? 'pending' : /429|限流/.test(error) ? 'rate-limit'
      : /API Key/.test(error) ? 'missing' : /授权|凭据/.test(error) ? 'authority' : 'other'
    return {
      status, issue, ...(error ? { retryTime: /冷却.*\d{2}:\d{2}:\d{2}/.test(error),
        recoveryAction: /恢复中心/.test(error) } : {}),
      scope: meta?.routingScope, active: name(meta?.providerId), decision: name(meta?.modelRoutingDecision?.providerId),
      providers, route: items.flatMap(e => e.kind === 'failover' ? [name(e.fromProviderId) + '-' + name(e.toProviderId)]
        : e.kind === 'provider-key-failover' ? ['key'] : []),
      user: items.filter(e => e.kind === 'user-message').length,
      replies: items.filter(e => e.kind === 'assistant-message').length
    }
  }, session)
}

async function run(name, output) {
  const scenario = scenarios[name]
  assert(scenario)
  const result = { name, passed: false, scope: scenario.scope, stage: 'setup',
    build: createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../out/main/index.js'))).digest('hex'),
    requests: [], unexpected: 0, exits: [] }
  const samples = [randomUUID(), randomUUID(), randomUUID()]
  const labels = new Map(samples.map((sample, i) => ['Bearer ' + sample, ['A1', 'A2', 'B1'][i]]))
  const servers = ['A', 'B'].map(key => endpoint(key, labels, result, scenario))
  try {
    const ports = await Promise.all(servers.map(listen))
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-route-ui-')), ...ports)
    const firstExpected = scenario.blocked ? scenario.expected : scenario.expected.slice(0, -1)
    let session, identity
    await withDesktop(env, result, async (_, page) => {
      result.stage = 'first-submit'
      session = await initialize(page, scenario, ports, samples)
      result.stage = 'first-response'
      await page.waitForFunction(async id => (await window.agentDesk.getTranscript(id)).some(e => e.event.kind === 'turn-result'),
        { timeout: 15000, polling: 100 }, session.id)
      result.first = await snapshot(page, session)
      assert.deepEqual(result.requests.map(r => r.key), firstExpected)
      assert.equal(result.first.scope, scenario.scope)
      assert.equal(result.first.replies, scenario.blocked ? 0 : 1)
      assert.equal(result.first.user, 1)
      if (scenario.blocked) {
        assert.equal(result.first.issue, 'cooldown')
        assert(result.first.retryTime)
      } else {
        assert.equal(result.first.active, firstExpected.at(-1)[0])
        assert.equal(result.first.decision, result.first.active)
      }
      assert(result.requests.every(req => req.first && !req.count))
      identity = await page.evaluate(async id => {
        const meta = (await window.agentDesk.listSessions()).find(s => s.id === id)
        return [meta.id, meta.sdkSessionId, meta.createdAt, meta.workItemId]
      }, session.id)
      assert(identity.every(Boolean))
      result.session = createHash('sha256').update(identity.join('/')).digest('hex').slice(0, 12)
      result.stage = 'first-exit'
    })
    await withDesktop(env, result, async (browser, page) => {
      result.stage = 'reopen'
      const card = '[data-session-id="' + session.id + '"] .session-card-open'
      await element(page, card)
      if (scenario.enter) { await page.focus(card); await page.keyboard.press('Enter') }
      else await click(page, card)
      await element(page, '.composer-input')
      result.sameTask = await page.evaluate(async identity => {
        const all = await window.agentDesk.listSessions()
        const meta = all[0]
        return all.length === 1 && [meta.id, meta.sdkSessionId, meta.createdAt, meta.workItemId].every((v, i) => v === identity[i])
      }, identity)
      assert(result.sameTask)
      result.before = await snapshot(page, session)
      assert.deepEqual(result.before.providers, result.first.providers)
      if (scenario.limit) assert.equal(result.before.providers.find(p => p.provider === 'A').keys[0].cooldownMinutes, scenario.expires ? 1 : 7)
      result.stage = 'second-window'
      await page.evaluate(id => window.agentDesk.openTaskWindow(id), session.id)
      const target = await browser.waitForTarget(t => t.type() === 'page' && t !== page.target() && t.url().startsWith('file:'), { timeout: 12000 })
      const task = await target.page()
      await element(task, '[data-task-window-session="' + session.id + '"] .composer-input')
      const pages = [page, task]
      await Promise.all(pages.map(p => observe(p, session.id)))
      if (!scenario.blocked) {
        const old = await Promise.all(pages.map(p => view(p, marks.slice(0, 2))))
        assert(old.every(v => v.visible.every(Boolean)))
      }
      if (scenario.expires) {
        result.stage = 'cooldown'
        const until = await page.evaluate(async id =>
          (await window.agentDesk.listProviders()).find(p => p.id === id)?.credentialRetryAt, session.main)
        result.remainingMs = until - Date.now()
        assert(result.remainingMs > 0 && result.remainingMs < 60000)
        await pause(result.remainingMs + 600)
        const reopened = await snapshot(page, session)
        assert(reopened.providers.find(p => p.provider === 'A').selectable)
        result.unpromptedRequests = result.requests.length - firstExpected.length
        assert.equal(result.unpromptedRequests, 0)
      }
      assert.deepEqual(result.requests.map(r => r.key), firstExpected)
      result.stage = 'second-submit'
      const sender = scenario.enter ? task : page
      await sender.type('.composer-input', marks[2])
      const send = '.composer [data-composer-action="send"]:not(:disabled)'
      await element(sender, send)
      if (scenario.enter) await sender.keyboard.press('Enter')
      else await click(sender, send)
      result.stage = 'second-response'
      try {
        if (scenario.blocked) {
          await sender.waitForFunction(() => /冷却.*\d{2}:\d{2}:\d{2}/.test(document.body.innerText), { timeout: 5500, polling: 100 })
          await pause(550)
          result.visibleRetryTime = await sender.evaluate(() => /冷却.*\d{2}:\d{2}:\d{2}/.test(document.body.innerText))
          assert(result.visibleRetryTime)
          result.draftPreserved = await sender.$eval('.composer-input', (node, text) => node.value === text, marks[2])
          assert(result.draftPreserved)
        } else {
          await Promise.all(pages.map(p => p.waitForFunction(reply => document.querySelector('.chat-scroll')?.innerText.includes(reply)
            && window.egObserved.some(e => e.kind === 'turn-result') && window.egObserved.filter(e => e.kind === 'status').at(-1)?.status === 'idle',
            { timeout: 13000, polling: 100 }, marks[3])))
          const both = await Promise.all(pages.map(p => view(p, marks)))
          result.bothWindows = both.every(v => v.visible.every(Boolean) && v.inputAvailable && v.idle)
          result.sameEvents = JSON.stringify(both[0].events) === JSON.stringify(both[1].events)
          assert(result.bothWindows && result.sameEvents)
          const last = result.requests.at(-1)
          assert(last.first && last.reply && last.next && last.count === 1)
        }
      } finally {
        result.after = await snapshot(page, session)
      }
      assert.deepEqual(result.requests.map(r => r.key), scenario.expected)
      assert.equal(result.unexpected, 0)
      assert.equal(result.after.user, scenario.blocked ? 1 : 2)
      assert.equal(result.after.replies, scenario.blocked ? 0 : 2)
      if (scenario.blocked) {
        assert.equal(result.after.issue, 'cooldown')
        assert(result.after.retryTime && result.after.recoveryAction)
      } else {
        assert.equal(result.after.active, scenario.expected.at(-1)[0])
        assert.equal(result.after.decision, result.after.active)
      }
      result.stage = 'second-exit'
    })
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message).split('\n')[0].slice(0, 160)
    process.exitCode = 1
  } finally {
    for (const server of servers) {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
    if (output) {
      fs.mkdirSync(output, { recursive: true })
      fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(result, null, 2) + '\n')
    }
    console.log(result.passed ? 'PASS' : 'FAIL', name, result.stage, result.requests.map(r => r.key).join('/'), result.error ?? '')
  }
}
const cases = process.argv[2] && process.argv[2] !== 'all' ? [process.argv[2]] : Object.keys(scenarios)
;(async () => { for (const name of cases) await run(name, process.argv[3]) })().catch(error => { console.error(error); process.exitCode = 1 })
