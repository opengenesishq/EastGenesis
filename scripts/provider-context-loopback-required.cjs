'use strict'
// Run from an isolated source build with only synthetic loopback profiles:
// node scripts/provider-context-loopback-required.cjs all [new output folder]
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createServer } = require('node:http')
const { setTimeout: pause } = require('node:timers/promises')
const { profileEnvironment, listen, withDesktop, element, click } = require('./session-restart-loopback-required.cjs')
const marks = { old: 'Q_FIXTURE_101', answer: 'A_FIXTURE_102', middle: 'Q_FIXTURE_201', partial: 'A_FIXTURE_202',
  next: 'Q_FIXTURE_301', final: 'A_FIXTURE_302' }
const cursor = 'resp_synthetic_first'
const scenarios = {
  steady: { cursor: true }, restart: { restart: true, cursor: true }, rename: { rename: true, cursor: true },
  model: { model: true }, provider: { provider: true },
  address: { address: true }, 'address-restart': { address: true, restart: true },
  key: { key: true }, 'key-restart': { key: true, restart: true },
  'key-inflight': { key: true, inflight: true }, 'key-inflight-restart': { key: true, inflight: true, restart: true },
  'store-disabled': { disableStorage: true }, 'chat-address': { chat: true, address: true },
  protocol: { protocol: true }, 'protocol-reverse': { protocol: true, chat: true },
  'chat-to-responses': { provider: true, chat: true }, 'responses-to-chat': { provider: true, nextChat: true },
  interrupt: { interrupt: true }, 'interrupt-restart': { interrupt: true, restart: true },
  truncated: { truncated: true }, 'truncated-restart': { truncated: true, restart: true },
  incomplete: { incomplete: true }, 'missing-id': { missing: true },
  'chat-truncated': { truncated: true, chat: true }, 'chat-truncated-restart': { truncated: true, chat: true, restart: true }
}
function server(label, scenario, run, samples) {
  return createServer(async (req, res) => {
    const api = req.url === '/v1/responses' ? 'responses' : req.url === '/v1/chat/completions' ? 'chat' : null
    if (req.method !== 'POST' || !api) {
      run.unexpected++
      res.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const raw = JSON.stringify(body.input ?? body.messages)
    const counts = Object.fromEntries(Object.entries(marks).map(([name, marker]) => [name, raw.split(marker).length - 1]))
    const previous = body.previous_response_id
    const key = samples.findIndex(item => req.headers.authorization === 'Bearer ' + item)
    const order = Object.keys(marks).filter(name => counts[name]).sort((a, b) => raw.indexOf(marks[a]) - raw.indexOf(marks[b]))
    const observation = { label, api, order, model: ['fixture-a', 'fixture-b'].includes(body.model) ? body.model : 'other',
      credential: key >= 0 ? key + 1 : req.headers.authorization ? 'unknown' : 'none',
      incomplete: raw.includes('[turn_status: incomplete,'), interrupted: raw.includes('[turn_status: interrupted,'),
      storageDisabled: body.store === false,
      previous: !previous ? 'none' : previous === cursor ? 'first' : 'other', counts }
    run.requests.push(observation)
    const delta = counts.next ? marks.final : counts.middle ? marks.partial : marks.answer
    const id = counts.next ? 'resp_synthetic_last' : counts.middle ? 'resp_synthetic_middle' : cursor
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
    const send = event => res.write('data: ' + JSON.stringify(event) + '\n\n')
    if (api === 'chat') {
      if (counts.middle && !counts.next && scenario.truncated) {
        send({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: delta } }] })
        res.end()
        return
      }
      send({ id, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: delta }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 16, completion_tokens: 5, total_tokens: 21 } })
    } else {
      send({ type: 'response.output_text.delta', delta })
      if (scenario.inflight && run.requests.length === 1) {
        for (let i = 0; i < 200 && !run.keyChanged; i++) await pause(40)
        run.changedBeforeCompletion = Boolean(run.keyChanged)
      }
      if (counts.middle && !counts.next && scenario.interrupt) return
      if (counts.middle && !counts.next && scenario.truncated) { res.end(); return }
      if (counts.middle && !counts.next && scenario.incomplete) {
        send({ type: 'response.incomplete', response: { id, status: 'incomplete' } })
        res.end('data: [DONE]\n\n')
        return
      }
      send({ type: 'response.completed', response: {
        ...(counts.middle && !counts.next && scenario.missing ? {} : { id }),
        status: 'completed', output_text: delta, usage: { input_tokens: 16, output_tokens: 5, total_tokens: 21 }
      } })
    }
    res.end('data: [DONE]\n\n')
  })
}
async function init(page, scenario, ports, cwd, samples) {
  return page.evaluate(async ({ scenario, ports, cwd, samples }) => {
    const api = window.agentDesk
    if ((await api.listSessions()).length || (await api.listProviders()).length) throw Error('Profile not empty')
    const models = ['fixture-a', 'fixture-b']
    const create = (port, name, protocol, keyed) => api.createProvider({
      name, baseUrl: 'http://127.0.0.1:' + port + '/v1', engine: 'openai', openaiProtocol: protocol,
      ...(keyed ? { token: samples[0], additionalTokens: [{ token: samples[1] }], credentialRoutingMode: 'manual' } : { authMode: 'none' }),
      models, advancedConfig: { schemaVersion: 1, ...(scenario.disableStorage ? { runtime: { storeResponses: false } } : {}),
        modelProfiles: models.map(model => ({
        model, capabilities: ['text', 'tools'], pricing: { currency: 'USD', inputPerMillion: 1, outputPerMillion: 2, source: 'user' },
        contextWindow: 128000
      })) }
    })
    const a = await create(ports[0], 'Fixture A', scenario.chat ? 'chat' : 'responses', scenario.key)
    const b = await create(ports[1], 'Fixture B', scenario.nextChat ? 'chat' : 'responses', false)
    if (!a.ready || !b.ready) throw Error('Invalid profile')
    await api.updateSettings({ defaultProviderId: a.id, defaultModel: models[0], defaultTaskStrategy: 'view', failoverEnabled: false })
    const meta = await api.createSession({ cwd, model: models[0], providerId: a.id,
      routingScope: 'fixed', engine: 'openai', taskStrategy: 'view', title: 'Context example', unassigned: true })
    return { id: meta.id, a: a.id, b: b.id, key: a.apiKeys[1]?.id }
  }, { scenario, ports, cwd, samples })
}
async function edit(page, scenario, session, port) {
  await page.evaluate(async ({ scenario, session, port }) => {
    const api = window.agentDesk
    if (scenario.address) await api.updateProvider(session.a, { baseUrl: 'http://127.0.0.1:' + port + '/v1' })
    if (scenario.rename) await api.updateProvider(session.a, { name: 'Updated fixture name' })
    if (scenario.key) await api.updateProvider(session.a, { activeKeyId: session.key })
    if (scenario.protocol) await api.updateProvider(session.a, { openaiProtocol: scenario.chat ? 'responses' : 'chat' })
    if (scenario.model) await api.setModel(session.id, 'fixture-b')
    if (scenario.provider) await api.setRoutingControl(session.id, { kind: 'locked', target: { providerId: session.b, model: 'fixture-a' } })
  }, { scenario, session, port })
}
async function snapshot(page, id) {
  return page.evaluate(async id => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(item => item.id === id)
    const events = (await api.getTranscript(id)).map(item => item.event)
    const turns = events.filter(e => e.kind === 'turn-result')
    const error = meta?.lastError || (turns.at(-1)?.isError && turns.at(-1).resultText) || ''
    return { status: meta?.status, cursor: Boolean(meta?.responsesContext), turns: turns.map(t => t.isError ? t.subtype || 'error' : 'ok'),
      users: events.filter(e => e.kind === 'user-message').length, replies: events.filter(e => e.kind === 'assistant-message').length,
      retainedPartial: events.some(e => e.kind === 'assistant-message' && e.blocks.some(b => b.type === 'text' && b.text.includes('A_FIXTURE_202'))),
      replay: events.filter(e => e.kind === 'hook-event' && e.event === 'conversation-ledger-replay').length,
      reason: !error ? undefined : /连接|connection|frozen/i.test(error) ? 'connection' : /恢复|Supervisor/.test(error) ? 'recovery' :
        /中断/.test(error) ? 'interrupt' : /模型|路由/.test(error) ? 'model' : 'other' }
  }, id)
}
async function send(page, session, text, count, interrupt, afterDispatch) {
  if (interrupt) await page.evaluate(id => {
    window.egPartial = false
    window.agentDesk.onSessionEvent((sid, event) => {
      if (sid === id && event.kind === 'text-delta' && event.text.includes('A_FIXTURE_202')) window.egPartial = true
    })
  }, session.id)
  const sent = await page.evaluate(async (id, text) => {
    try { return await window.agentDesk.sendMessage(id, text) }
    catch { return false }
  }, session.id, text)
  if (!sent) return { rejected: true, ...await snapshot(page, session.id) }
  if (afterDispatch) await afterDispatch()
  if (interrupt) {
    await page.waitForFunction(() => window.egPartial, { polling: 75, timeout: 8000 })
    await page.evaluate(id => window.agentDesk.interrupt(id), session.id)
  }
  await page.waitForFunction(async (id, count) => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(item => item.id === id)
    return ['idle', 'error'].includes(meta?.status) && (await api.getTranscript(id)).filter(item => item.event.kind === 'turn-result').length >= count
  }, { polling: 80, timeout: 12000 }, session.id, count)
  return snapshot(page, session.id)
}
async function runCase(name, output) {
  const scenario = scenarios[name]
  assert(scenario, 'Unknown scenario')
  const run = { name, stage: 'setup', build: createHash('sha256').update(fs.readFileSync(path.join(__dirname, '../out/main/index.js'))).digest('hex'),
    requests: [], unexpected: 0, exits: [], passed: false }
  const samples = [randomUUID(), randomUUID()]
  const servers = ['A', 'B'].map(label => server(label, scenario, run, samples))
  let session
  const middle = scenario.interrupt || scenario.truncated || scenario.incomplete || scenario.missing
  try {
    const ports = await Promise.all(servers.map(listen))
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-provider-context-')), ...ports)
    const finish = async page => {
      run.stage = 'send-followup'
      run.before = await snapshot(page, session.id)
      run.after = await send(page, session, marks.next, middle ? 3 : 2)
      await pause(140)
    }
    await withDesktop(env, run, async (_, page) => {
      run.stage = 'start'
      session = await init(page, scenario, ports, path.join(env.USERPROFILE, 'Documents'), samples)
      await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
        { timeout: 10000, polling: 80 }, session.id)
      run.stage = 'first'
      run.first = await send(page, session, marks.old, 1, false, !scenario.inflight ? undefined : async () => {
        for (let i = 0; i < 100 && !run.requests.length; i++) await pause(35)
        assert.equal(run.requests.length, 1)
        await edit(page, scenario, session, ports[1])
        run.keyChanged = true
      })
      assert.deepEqual(run.first.turns, ['ok'])
      assert.equal(run.requests.length, 1)
      assert.equal(run.requests[0].counts.old, 1)
      if (middle) {
        run.stage = 'middle'
        run.middle = await send(page, session, marks.middle, 2, scenario.interrupt)
      }
      run.stage = 'change'
      if (!scenario.inflight) await edit(page, scenario, session, ports[1])
      if (!scenario.restart) await finish(page)
    })
    if (scenario.restart) await withDesktop(env, run, async (_, page) => {
      run.stage = 'reopen'
      const card = '[data-session-id="' + session.id + '"] .session-card-open'
      await element(page, card)
      run.openedFrom = await page.$eval(card, button => button.closest('.history-card') ? 'history' : 'active')
      await click(page, card)
      await element(page, '.composer-input')
      await page.waitForFunction(async id => (await window.agentDesk.listSessions()).some(item => item.id === id),
        { timeout: 10000, polling: 80 }, session.id)
      await finish(page)
    })
    run.stage = 'validate'
    const last = run.requests.at(-1)
    assert.equal(run.unexpected, 0)
    {
      assert.equal(run.requests.length, middle ? 3 : 2)
      assert.equal(last.counts.next, 1)
      assert.equal(run.after.turns.at(-1), 'ok')
      if (scenario.interrupt) assert.equal(run.middle.turns.at(-1), 'interrupted')
      if (scenario.truncated || scenario.incomplete) assert.notEqual(run.middle.turns.at(-1), 'ok')
      if (scenario.missing) assert.equal(run.middle.turns.at(-1), 'ok')
      if (scenario.inflight) assert.equal(run.changedBeforeCompletion, true)
      if (scenario.disableStorage) {
        assert(run.requests.every(request => request.storageDisabled))
        assert(!run.first.cursor && !run.after.cursor)
      }
      if (scenario.protocol) assert.equal(last.api, scenario.chat ? 'responses' : 'chat')
      if (scenario.address || scenario.provider) assert.equal(last.label, 'B')
      if (scenario.key) {
        assert.equal(run.requests[0].credential, 1)
        assert.equal(last.credential, 2)
      }
      if (scenario.model) assert.equal(last.model, 'fixture-b')
      if (scenario.cursor) {
        assert.equal(last.previous, 'first')
        assert.equal(last.counts.old, 0)
      } else {
        assert.equal(last.previous, 'none', 'Old server reference must be retired')
        assert.equal(last.counts.old, 1, 'First prompt missing or duplicated')
        assert.equal(last.counts.answer, 1, 'First answer missing or duplicated')
        if (middle) {
          assert.equal(last.counts.middle, 1, 'Intermediate prompt missing or duplicated')
          assert.equal(run.after.retainedPartial, true, 'Local transcript must remain available')
          assert.equal(last.counts.partial, scenario.missing ? 1 : 0, 'Only complete answers may be used as history')
          assert.equal(last.interrupted, Boolean(scenario.interrupt))
          assert.equal(last.incomplete, Boolean(scenario.incomplete || scenario.truncated))
        }
        assert.deepEqual(last.order, ['old', 'answer', ...(middle ? ['middle'] : []), ...(scenario.missing ? ['partial'] : []), 'next'])
        if (scenario.chat && scenario.address) assert.equal(run.after.replay, 1)
      }
    }
    run.stage = 'complete'
    run.passed = true
  } catch (error) {
    run.error = error.code === 'ERR_ASSERTION' ? error.message.slice(0, 160) : error.name
    process.exitCode = 1
  } finally {
    delete run.windows
    for (const srv of servers) {
      srv.closeAllConnections()
      await new Promise(resolve => srv.close(resolve))
    }
    fs.mkdirSync(output, { recursive: true })
    fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(run, null, 2) + '\n', { flag: 'wx' })
    console.log(run.passed ? 'PASS' : 'FAIL', name, run.stage, run.requests.map(item => [item.label, item.api, item.previous, item.counts.old, item.counts.middle, item.counts.next]), run.error ?? '')
  }
}
const output = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'eg-provider-evidence-'))
const names = process.argv[2] === 'all' ? Object.keys(scenarios) : (process.argv[2] || 'steady').split(',')
;(async () => { for (const name of names) await runCase(name, output) })().catch(error => {
  console.error(error.name, error.code)
  process.exitCode = 1
})
