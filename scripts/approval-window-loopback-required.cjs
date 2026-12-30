#!/usr/bin/env node
'use strict'

// Exercise production IPC, preload, renderer and native tools from an isolated build.
// node scripts/approval-window-loopback-required.cjs [parallel|serial|disconnect] [main-denies]
// Every invocation uses a new empty profile and fixed synthetic file names. No
// credentials, host user settings, internet access or real workspace are required.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { createServer } = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { desktop, profileEnvironment, listen, withDesktop, element, click } =
  require('./session-restart-loopback-required.cjs')

const mode = process.argv[2] || 'parallel'
const model = 'eg-approval-loopback'
const wait = { timeout: 15000, polling: 100 }
const sha = value => createHash('sha256').update(value).digest('hex')
const specimen = {
  A:  { dir: 'a', path: 'file-a.txt', content: 'A' },
  B:  { dir: 'b', path: 'file-b.txt', content: 'B' },
  B2: { dir: 'b', path: 'file-b.txt', content: 'B2' },
  C:  { dir: 'c', path: 'first.txt', content: 'C' },
  C2: { dir: 'c', path: 'second.txt', content: 'D' },
  D:  { dir: 'd', path: 'offline.txt', content: 'E' }
}
const toolInput = key => ({ path: specimen[key].path, content: specimen[key].content })
const callId = key => 'call_fixture_' + key
const message = key => 'EG_APR_USER_' + key + '_END'
const finalMessage = key => 'EG_APR_REPLY_' + key + '_END'
const scopes = key => key === 'C' ? ['C', 'C2'] : [key]
const card = id => '[data-session-id="' + id + '"] .session-card-open'
const snap = (page, id) => page.evaluate(id => window.agentDesk.getPermissionSnapshot(id), id)
const send = (page, id, key) => page.evaluate((id, text) => window.agentDesk.sendMessage(id, text), id, message(key))
const submit = (page, receipt, allow) => page.evaluate(async ({ id, instance, request }, allow) =>
  (await window.agentDesk.submitPermissionDecision(id, instance, request, allow)).status, receipt, allow)
const idle = (page, id) => page.waitForFunction(async id =>
  (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle', wait, id)

function provider(result) {
  const issued = new Set()
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/v1/models') {
      return response.writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ data: [{ id: model, object: 'model' }] }))
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      result.unexpected++
      return response.writeHead(404).end()
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const messages = body.messages
    const lastUser = JSON.stringify(messages.filter(m => m.role === 'user').at(-1))
    const key = Object.keys(specimen).find(k => lastUser?.includes(message(k)))
    if (!key) {
      result.unexpected++
      return response.writeHead(400).end()
    }
    const tools = messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)
    const calls = !issued.has(key) ? scopes(key) : []
    const post = {
      key, tools: tools.map(id => Object.keys(specimen).find(k => callId(k) === id) ?? 'other'),
      issued: calls, fileTool: body.tools?.some(t => t.function?.name === 'write_file') ?? false,
      auth: Boolean(request.headers.authorization || request.headers['x-api-key'])
    }
    result.posts.push(post)
    const emit = (delta, finish_reason) => response.write('data: ' + JSON.stringify({
      id: 'chatcmpl-fixture-' + result.posts.length, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }]
    }) + '\n\n')
    if (mode === 'disconnect' && !calls.length) {
      post.disconnected = true
      response.destroy()
      return
    }
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    if (calls.length) {
      issued.add(key)
      emit({ role: 'assistant', tool_calls: calls.map((name, index) => ({
        index, id: callId(name), type: 'function',
        function: { name: 'write_file', arguments: JSON.stringify(toolInput(name)) }
      })) }, null)
      emit({}, 'tool_calls')
    } else {
      emit({ role: 'assistant', content: finalMessage(key) }, null)
      emit({}, 'stop')
    }
    response.end('data: [DONE]\n\n')
  })
}

async function setup(main, port, tasks, result) {
  const providerId = await main.evaluate(async ({ port, model }) => {
    const api = window.agentDesk
    if ((await api.listProviders()).length || (await api.listSessions()).length) throw Error('Expected empty profile')
    const provider = await api.createProvider({ name: 'Anonymous local fixture', baseUrl: 'http://127.0.0.1:' + port + '/v1',
      authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: [model] })
    if (!provider.ready || provider.hasToken) throw Error('Invalid local provider')
    return provider.id
  }, { port, model })
  for (const t of tasks) {
    result.stage = 'create-' + t.key
    fs.mkdirSync(t.cwd)
    assert.equal(fs.readdirSync(t.cwd).length, 0)
    const meta = await main.evaluate(async ({ providerId, cwd, model, name }) => {
      const session = await window.agentDesk.createSession({ cwd, model, providerId, engine: 'openai',
        routingScope: 'fixed', taskStrategy: 'execute', title: name, unassigned: true })
      return { id: session.id, cwd: session.cwd }
    }, { providerId, cwd: t.cwd, model, name: 'Local approval ' + t.key })
    assert.equal(fs.realpathSync(meta.cwd), fs.realpathSync(t.cwd))
    t.id = meta.id
    await idle(main, t.id)
    result.stage = 'grant-' + t.key
    result.authority.push(await configureScope(main, t, 'grant', 0))
    // New execute tasks derive acceptEdits. Request the stricter per-call mode
    // using the public desktop API before dispatching the first test message.
    const modes = await main.evaluate(async id => {
      const api = window.agentDesk
      const read = async () => (await api.listSessions()).find(s => s.id === id)?.permissionMode
      const initial = await read()
      await api.setPermissionMode(id, 'default')
      return [initial, await read()]
    }, t.id)
    assert.equal(modes[1], 'default')
    result.modes.push({ key: t.key, modes })
  }
  result.isolatedRoots = new Set(tasks.map(t => fs.realpathSync(t.cwd))).size === tasks.length
  assert(result.isolatedRoots)
  // The synthetic provider was provisioned out of band. Initialize the UI once
  // before any tools or requests exist. All later state changes must be live.
  await main.reload({ waitUntil: 'domcontentloaded' })
}

async function configureScope(main, t, action, expected) {
  const files = scopes(t.key).map(k => specimen[k].path).sort()
  const view = await main.evaluate(async ({ id, action, files, expected }) => {
    const api = window.agentDesk
    const before = await api.getTaskExecutionAuthority(id)
    if (before.revision !== expected) throw Error('Unexpected revision')
    const after = action === 'grant'
      ? await api.grantTaskExecutionAuthority(id, { expectedRevision: before.revision,
        expectedBindingDigest: before.bindingDigest, allowedWriteTools: ['write_file'], pathPatterns: files,
        allowedCommandPatterns: [] })
      : await api.revokeTaskExecutionAuthority(id, { expectedRevision: before.revision })
    return { available: after.available, revision: after.revision, status: after.status,
      tools: after.allowedWriteTools, files: after.pathPatterns, commands: after.allowedCommandPatterns.length }
  }, { id: t.id, action, files, expected })
  assert.deepEqual(view.files, files)
  assert.deepEqual(view.tools, ['write_file'])
  assert.equal(view.commands, 0)
  assert.equal(view.revision, expected + 1)
  assert.equal(view.status, action === 'grant' ? 'granted' : 'revoked')
  assert.equal(view.available, action === 'grant')
  return { key: t.key, ...view }
}

async function select(main, t) {
  await element(main, card(t.id))
  await click(main, card(t.id))
  await element(main, '.composer-input')
}

async function detach(browser, main, t) {
  const existing = new Set(browser.targets())
  await main.evaluate(id => window.agentDesk.openTaskWindow(id), t.id)
  const target = await browser.waitForTarget(t => !existing.has(t) && t.type() === 'page' && t.url().startsWith('file:'),
    { timeout: wait.timeout })
  t.page = await target.page()
  await element(t.page, '[data-task-window-session="' + t.id + '"] .composer-input')
  assert.equal(await t.page.evaluate(() => window.agentDesk.taskWindowSessionId), t.id)
}

async function readCard(pages, t, key) {
  await Promise.all(pages.map(page => page.waitForFunction(({ path, content }) => {
    const cards = document.querySelectorAll('.permission-card')
    return cards.length === 1 && cards[0].innerText.includes(path) && cards[0].innerText.includes(content) &&
      cards[0].closest('[data-permission-state="pending"]') &&
      cards[0].querySelector('.permission-actions button:last-child:not(:disabled)')
  }, wait, toolInput(key))))
  const states = await Promise.all(pages.map(page => snap(page, t.id)))
  const state = states[0]
  for (const other of states.slice(1)) assert.deepEqual(other, state)
  assert.equal(state.sessionId, t.id)
  assert.equal(state.pending.length, 1)
  const item = state.pending[0]
  assert.equal(item.toolName, 'write_file')
  assert.equal(item.toolUseId, callId(key))
  assert.deepEqual(item.input, toolInput(key))
  assert(item.requestId && state.instanceId)
  return { id: t.id, request: item.requestId, instance: state.instanceId, seq: state.seq }
}

async function finished(pages, t, key) {
  await idle(pages[0], t.id)
  await Promise.all(pages.map(page => page.waitForFunction(end =>
    !document.querySelector('.permission-card,.permission-sync') &&
    document.querySelector('.chat-scroll')?.innerText.includes(end), wait, finalMessage(key))))
  const states = await Promise.all(pages.map(page => snap(page, t.id)))
  for (const other of states) assert.deepEqual(other, states[0])
  assert.equal(states[0].pending.length, 0)
}

function fileState(t, key, expected) {
  const file = path.join(t.cwd, specimen[key].path)
  if (!expected) {
    assert.equal(fs.existsSync(file), false)
    return { exists: false, bytes: 0 }
  }
  const data = fs.readFileSync(file)
  assert.equal(data.toString('utf8'), specimen[key].content)
  return { exists: true, bytes: data.length, sha256: sha(data) }
}

async function inspect(main, t, key, receipt) {
  const log = await main.evaluate(async ({ id, request, tool }) => {
    const events = (await window.agentDesk.getTranscript(id)).map(e => e.event)
    const asks = events.filter(e => e.kind === 'permission-request' && e.request.requestId === request)
    const decisions = events.filter(e => e.kind === 'permission-resolved' && e.requestId === request)
    const tools = events.filter(e => e.kind === 'tool-result' && e.toolUseId === tool)
    return {
      requested: asks.length, link: asks.every(e => e.request.toolUseId === tool), decisions: decisions.map(e => ({
        behavior: e.behavior, reason: e.reasonKind, user: e.permissionOutcome?.userDecision,
        final: e.permissionOutcome?.finalDecision
      })), tools: tools.map(e => ({
        error: Boolean(e.isError), effect: e.effectStatus, final: e.permissionOutcome?.finalDecision,
        reason: e.permissionOutcome?.reasonKind
      }))
    }
  }, { id: t.id, request: receipt.request, tool: callId(key) })
  const entries = fs.readFileSync(path.join(t.cwd, '.caogen/audit.log'), 'utf8').trim().split(/\r?\n/)
    .map(line => JSON.parse(line)).filter(e => e.toolUseId === callId(key) && e.toolName === 'write_file')
  const related = entries.filter(e => e.requestId === receipt.request && e.sessionId === t.id)
  return {
    ...log,
    requestSha256: sha(receipt.request), instanceSha256: sha(receipt.instance), observedSeq: receipt.seq,
    audit: {
      requests: related.filter(e => e.action === 'ask').length,
      decisions: related.filter(e => e.stage === 'decision').length,
      dispatches: related.filter(e => e.stage === 'settlement' && e.action === 'execute').length,
      stages: related.map(e => [e.stage, e.action, e.effectStatus ?? null, e.reasonKind ?? null]),
      singleAttempt: new Set(related.map(e => e.executionId)).size === 1 && Boolean(related[0]?.executionId),
      singleEffect: new Set(related.map(e => e.effectId)).size === 1 && Boolean(related[0]?.effectId)
    }
  }
}

function checkSettlement(log, expected, reason) {
  assert.equal(log.requested, 1)
  assert(log.link)
  assert.equal(log.decisions.length, 1)
  assert.equal(log.decisions[0].behavior, expected ? 'allow' : 'deny')
  assert.equal(log.decisions[0].reason, reason)
  assert.equal(log.tools.length, 1)
  assert.equal(log.tools[0].error, !expected)
  assert.equal(log.tools[0].reason, reason)
  assert.equal(log.tools[0].effect, expected ? 'confirmed' : 'abandoned')
  const final = expected ? 'allowed' : reason === 'user-denied' ? 'denied' : 'not-authorized'
  assert.equal(log.tools[0].final, final)
  assert.equal(log.decisions[0].final, final)
  assert.equal(log.audit.requests, 1)
  assert.equal(log.audit.decisions, 1)
  assert.equal(log.audit.dispatches, expected ? 1 : 0)
  assert(log.audit.singleAttempt && log.audit.singleEffect)
}

async function revokePending(main, task, receipt, result) {
  result.stage = 'revoke-B'
  const pages = [main, task.page]
  const revoked = await configureScope(main, task, 'revoke', 1)
  result.authority.push(revoked)
  // The authority mutation must settle the request before the IPC call
  // returns. The two renderers may need one more frame to remove their cards.
  result.afterRevocation = await Promise.all(pages.map(async page => {
    const state = await snap(page, task.id)
    assert.equal(state.instanceId, receipt.instance)
    assert.equal(state.pending.length, 0)
    assert(state.seq > receipt.seq)
    await page.waitForFunction(() => !document.querySelector('.permission-card,.permission-sync'), wait)
    return page.evaluate(async id => {
      const authority = await window.agentDesk.getTaskExecutionAuthority(id)
      return { policy: authority.status, revision: authority.revision, available: authority.available,
        pending: (await window.agentDesk.getPermissionSnapshot(id)).pending.length,
        cards: document.querySelectorAll('.permission-card').length }
    }, task.id)
  }))
  assert.deepEqual(result.afterRevocation, Array(2).fill({
    policy: 'revoked', revision: revoked.revision, available: false, pending: 0, cards: 0
  }))
  result.beforeOldB = fileState(task, 'B', false)
  result.revokedReceipts = await Promise.all(pages.map(page => submit(page, receipt, true)))
  assert.deepEqual(result.revokedReceipts, ['already-processed', 'already-processed'])
  result.stage = 'settle-revoked-B'
  await finished(pages, task, 'B')
  result.B = { file: fileState(task, 'B', false), log: await inspect(main, task, 'B', receipt) }
  checkSettlement(result.B.log, false, 'authorization-lost')
  assert.equal(result.B.log.decisions[0].user, undefined)
}

async function parallel(browser, main, [a, b], result) {
  result.stage = 'attach-A-B'
  await select(main, a)
  await detach(browser, main, a)
  await select(main, b)
  await detach(browser, main, b)
  assert.notEqual(a.id, b.id)
  assert.notEqual(a.page, b.page)
  result.stage = 'concurrent-start'
  assert.deepEqual(await Promise.all([send(a.page, a.id, 'A'), send(b.page, b.id, 'B')]), [true, true])
  result.stage = 'two-native-pending'
  const x = await readCard([a.page], a, 'A')
  const y = await readCard([main, b.page], b, 'B')
  assert.notEqual(x.request, y.request)
  assert.notEqual(x.instance, y.instance)
  a.receipts = [x]
  b.receipts = [y]
  result.initial = [fileState(a, 'A', false), fileState(b, 'B', false)]
  result.bothPending = await main.evaluate(async ids => Promise.all(ids.map(async id =>
    (await window.agentDesk.getPermissionSnapshot(id)).pending.length)), [a.id, b.id])
  assert.deepEqual(result.bothPending, [1, 1])
  result.stage = 'switch-B-A-B-A'
  result.switches = ['B']
  for (const t of [a, b, a]) {
    await select(main, t)
    assert.deepEqual(await readCard([main, t.page], t, t.key), t === a ? x : y)
    result.switches.push(t.key)
  }
  result.stage = 'detach-reattach-B'
  await select(main, b)
  assert.deepEqual(await readCard([main, b.page], b, 'B'), y)
  const original = b.page
  await original.close()
  assert(original.isClosed())
  assert.deepEqual(await readCard([main], b, 'B'), y)
  await detach(browser, main, b)
  assert.notEqual(original, b.page)
  assert.deepEqual(await readCard([main, b.page], b, 'B'), y)
  result.reattachedB = true
  const mainAllows = process.argv[3] !== 'main-denies'
  if (!mainAllows) {
    await revokePending(main, b, y, result)
    result.afterB = [(await snap(main, a.id)).pending.length, (await snap(main, b.id)).pending.length]
    assert.deepEqual(result.afterB, [1, 0])
  }
  await select(main, a)
  assert.deepEqual(await readCard([main, a.page], a, 'A'), x)
  result.stage = 'opposing-A'
  result.choices = [mainAllows, !mainAllows]
  result.opposing = await Promise.all([submit(main, x, mainAllows), submit(a.page, x, !mainAllows)])
  assert.deepEqual([...result.opposing].sort(), ['already-processed', 'submitted'])
  a.allowed = result.choices[result.opposing.indexOf('submitted')]
  result.stage = 'settle-A'
  await finished([main, a.page], a, 'A')
  result.A = { allowed: a.allowed, file: fileState(a, 'A', a.allowed), log: await inspect(main, a, 'A', x) }
  checkSettlement(result.A.log, a.allowed, a.allowed ? undefined : 'user-denied')
  result.lateA = await submit(a.page, x, true)
  assert.equal(result.lateA, 'already-processed')
  await select(main, b)
  result.afterA = [(await snap(main, a.id)).pending.length, (await snap(main, b.id)).pending.length]
  assert.deepEqual(result.afterA, [0, mainAllows ? 1 : 0])
  if (mainAllows) {
    result.stage = 'B-unaffected'
    assert.deepEqual(await readCard([main, b.page], b, 'B'), y)
    await revokePending(main, b, y, result)
  }
  result.stage = 'reauthorize-B'
  result.authority.push(await configureScope(main, b, 'grant', 2))
  assert(await send(main, b.id, 'B2'))
  result.stage = 'fresh-B'
  const z = await readCard([main, b.page], b, 'B2')
  assert.notEqual(z.request, y.request)
  assert.equal(z.instance, y.instance)
  assert(z.seq > y.seq)
  b.receipts.push(z)
  result.oldBReplayed = await submit(main, y, true)
  assert.equal(result.oldBReplayed, 'already-processed')
  assert.deepEqual(await readCard([main, b.page], b, 'B2'), z)
  result.beforeFreshB = fileState(b, 'B2', false)
  result.stage = 'fresh-B-allow'
  const allow = '.permission-card .permission-actions button.btn-primary'
  assert.match(await b.page.$eval(allow, node => node.innerText), /允许|同意|Allow/i)
  await click(b.page, allow)
  await finished([main, b.page], b, 'B2')
  result.B2 = { file: fileState(b, 'B2', true), log: await inspect(main, b, 'B2', z) }
  checkSettlement(result.B2.log, true)
  assert.equal(await submit(main, z, true), 'already-processed')
  result.finalPending = [(await snap(main, a.id)).pending.length, (await snap(main, b.id)).pending.length]
  assert.deepEqual(result.finalPending, [0, 0])
  assert.equal(fs.existsSync(path.join(a.cwd, specimen.B.path)), false)
  assert.equal(fs.existsSync(path.join(b.cwd, specimen.A.path)), false)
  result.noCrossWrite = true
  assert.equal(result.posts.length, 6)
  for (const key of ['A', 'B', 'B2']) {
    const rows = result.posts.filter(r => r.key === key)
    assert.equal(rows.length, 2)
    assert.deepEqual(rows[0].issued, [key])
    assert.equal(rows[1].tools.filter(k => k === key).length, 1)
  }
}

async function serial(browser, main, [t], result) {
  result.stage = 'start-two-calls'
  await select(main, t)
  await detach(browser, main, t)
  const pages = [main, t.page]
  assert(await send(main, t.id, 'C'))
  result.stage = 'first-pending'
  const x = await readCard(pages, t, 'C')
  t.receipts = [x]
  assert.deepEqual(result.posts.map(r => r.issued), [['C', 'C2']])
  const timeline = () => main.evaluate(async id => (await window.agentDesk.getTranscript(id))
    .filter(e => ['tool-start','permission-request','permission-resolved','tool-result'].includes(e.event.kind))
    .map(e => e.event.kind), t.id)
  result.firstTimeline = await timeline()
  result.firstCards = await Promise.all(pages.map(page => page.$$eval('.permission-card', cards => cards.length)))
  assert.deepEqual(result.firstCards, [1, 1])
  result.stage = 'same-choice-first'
  result.same = await Promise.all(pages.map(page => submit(page, x, false)))
  assert.deepEqual([...result.same].sort(), ['already-processed', 'submitted'])
  result.stage = 'second-pending'
  const y = await readCard(pages, t, 'C2')
  t.receipts.push(y)
  assert.notEqual(x.request, y.request)
  assert.equal(x.instance, y.instance)
  result.secondTimeline = await timeline()
  result.secondCards = await Promise.all(pages.map(page => page.$$eval('.permission-card', cards => cards.length)))
  assert.deepEqual(result.secondCards, [1, 1])
  assert.deepEqual(result.firstTimeline, ['tool-start','permission-request'])
  assert.deepEqual(result.secondTimeline, ['tool-start','permission-request','permission-resolved','tool-result','tool-start','permission-request'])
  let waiting = 0
  result.sameSessionPeak = Math.max(...result.secondTimeline.map(kind => {
    if (kind === 'permission-request') waiting++
    if (kind === 'permission-resolved') waiting--
    return waiting
  }))
  assert.equal(result.sameSessionPeak, 1)
  result.first = await inspect(main, t, 'C', x)
  checkSettlement(result.first, false, 'user-denied')
  result.staleDuringSecond = await submit(main, x, true)
  assert.equal(result.staleDuringSecond, 'already-processed')
  assert.deepEqual(await readCard(pages, t, 'C2'), y)
  result.beforeExit = { first: fileState(t, 'C', false), second: fileState(t, 'C2', false),
    pending: (await snap(main, t.id)).pending.length, posts: result.posts.length }
  assert.equal(result.beforeExit.pending, 1)
  assert.equal(result.beforeExit.posts, 1)
  result.stage = 'quit-while-waiting'
}

async function disconnect(browser, main, [t], result) {
  result.stage = 'start-offline'
  await select(main, t)
  await detach(browser, main, t)
  const pages = [main, t.page]
  assert(await send(main, t.id, 'D'))
  result.stage = 'pending-offline'
  const r = await readCard(pages, t, 'D')
  t.receipts = [r]
  result.before = fileState(t, 'D', false)
  result.stage = 'allow-before-disconnect'
  result.receipt = await submit(t.page, r, true)
  assert.equal(result.receipt, 'submitted')
  result.stage = 'disconnect-after-effect'
  await main.waitForFunction(async id => {
    const api = window.agentDesk
    const state = (await api.listSessions()).find(s => s.id === id)
    return ['idle','error'].includes(state?.status) &&
      (await api.getTranscript(id)).some(e => e.event.kind === 'tool-result')
  }, { timeout: 45000, polling: 100 }, t.id)
  result.endStatus = await main.evaluate(async id =>
    (await window.agentDesk.listSessions()).find(s => s.id === id).status, t.id)
  assert(result.posts.some(r => r.disconnected && r.tools.includes('D')))
  result.cards = await Promise.all(pages.map(page => page.$$eval('.permission-card', cards => cards.length)))
  assert.deepEqual(result.cards, [0, 0])
  result.executed = { file: fileState(t, 'D', true), log: await inspect(main, t, 'D', r) }
  checkSettlement(result.executed.log, true)
  result.lateD = await Promise.all(pages.map(page => submit(page, r, true)))
  assert.deepEqual(result.lateD, ['already-processed','already-processed'])
}

async function afterRestart(browser, main, tasks, result) {
  result.restored = []
  for (const t of tasks) {
    result.stage = 'reopen-' + t.key
    await select(main, t)
    await detach(browser, main, t)
    const pages = [main, t.page]
    const states = await Promise.all(pages.map(page => snap(page, t.id)))
    assert.deepEqual(states[0], states[1])
    const checks = {
      key: t.key, pending: states[0].pending.length,
      instanceChanged: states[0].instanceId !== t.receipts[0].instance,
      late: await Promise.all(t.receipts.map(r => submit(main, r, true))),
      cards: await Promise.all(pages.map(page => page.$$eval('.permission-card,.permission-sync', cards => cards.length)))
    }
    result.restored.push(checks)
    assert(checks.instanceChanged && checks.late.every(status => status === 'session-changed'))
    assert.equal(checks.pending, 0)
    assert.deepEqual(checks.cards, [0, 0])
    const keys = t.key === 'B' ? ['B','B2'] : scopes(t.key)
    checks.finalFile = fileState(t, keys.at(-1), t.key === 'A' ? t.allowed : t.key !== 'C')
    if (t.key === 'C') checks.firstFile = fileState(t, 'C', false)
    checks.logs = []
    for (const [i,key] of keys.entries()) {
      const log = await inspect(main, t, key, t.receipts[i])
      checks.logs.push(log)
      if (key === 'C2') {
        checkSettlement(log, false, 'runtime-interrupted')
      } else {
        const allowed = key === 'A' ? t.allowed : key === 'B2' || key === 'D'
        checkSettlement(log, allowed, allowed ? undefined : key === 'B' ? 'authorization-lost' : 'user-denied')
      }
    }
  }
}

async function run() {
  assert(['parallel', 'serial', 'disconnect'].includes(mode))
  if (process.argv[3] !== undefined) assert(mode === 'parallel' && process.argv[3] === 'main-denies')
  const result = {
    mode, stage: 'start', passed: false, mainSha256: sha(fs.readFileSync(path.join(__dirname, '../out/main/index.js'))),
    exits: [], posts: [], authority: [], modes: [], unexpected: 0
  }
  const server = provider(result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-approval-windows-')), port)
    const tasks = (mode === 'parallel' ? ['A','B'] : [mode === 'serial' ? 'C' : 'D'])
      .map(key => ({ key, cwd: path.join(env.USERPROFILE, 'Documents', specimen[key].dir) }))
    await withDesktop(env, result, async (browser, main) => {
      await setup(main, port, tasks, result)
      await ({ parallel, serial, disconnect })[mode](browser, main, tasks, result)
    }, __filename)
    result.postsBeforeRestart = result.posts.length
    result.stage = 'restart'
    await withDesktop(env, result, async (browser, main) => {
      await afterRestart(browser, main, tasks, result)
      await pause(350)
    }, __filename)
    result.newPostsOnRestart = result.posts.length - result.postsBeforeRestart
    assert.equal(result.newPostsOnRestart, 0)
    assert(result.posts.every(p => p.fileTool && !p.auth))
    assert.equal(result.unexpected, 0)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    delete result.windows
    result.failure = { type: error.name, line: error.stack?.match(/approval-window-loopback-required\.cjs:(\d+)/)?.[1] }
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log(JSON.stringify(result, null, 2))
  }
}
if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT === __filename) desktop()
else if (require.main !== module) {
  module.exports = { wait, sha, specimen, callId, send, snap, provider, setup, configureScope,
    select, detach, readCard, finished, fileState, inspect, checkSettlement }
} else run().catch(() => { process.exitCode = 1 })
