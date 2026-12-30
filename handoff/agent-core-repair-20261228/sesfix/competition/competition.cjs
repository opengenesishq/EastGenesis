#!/usr/bin/env node
'use strict'

// Isolated desktop test against EG_SESFIX_SUITE. A local provider emits exactly one fixed
// append to an absent marker in the new profile. No credentials or external connections.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { createServer } = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { desktop, profileEnvironment, listen, withDesktop, element, click } =
  require(path.join(process.env.EG_SESFIX_SUITE,'scripts/session-restart-loopback-required.cjs'))

const waiting = { timeout: 15000, polling: 100 }
const marker = () => 'eg-competition-local.txt'
const append = "node -e \"require('node:fs').appendFileSync('eg-competition-local.txt','A')\""
const prefer = process.argv[2] === 'allow-first'
const model = 'eg-loopback-only'
const end = 'EG_DENIAL_FINISHED'
const profile = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eg-dual-denial-'))

function provider(result) {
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
    const calls = body.messages.filter(m => m.role === 'tool')
    const round = result.posts.length + 1
    result.posts.push({
      auth: Boolean(request.headers.authorization || request.headers['x-api-key']),
      commandTool: body.tools?.some(t => t.function?.name === 'bash') ?? false,
      toolResponses: calls.length
    })
    const send = (delta, finish_reason) => response.write('data: ' + JSON.stringify({
      id: 'chatcmpl-local-' + round, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }]
    }) + '\n\n')
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    if (round === 1) {
      send({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_local_' + round, type: 'function',
        function: { name: 'bash', arguments: JSON.stringify({ command: append }) }
      }] }, null)
      send({}, 'tool_calls')
    } else {
      send({ role: 'assistant', content: end }, null)
      send({}, 'stop')
    }
    response.end('data: [DONE]\n\n')
  })
}

async function windows(browser, main, id) {
  const card = '[data-session-id="' + id + '"] .session-card-open'
  await element(main, card)
  await click(main, card)
  await element(main, '.composer-input')
  await main.evaluate(id => window.agentDesk.openTaskWindow(id), id)
  const target = await browser.waitForTarget(candidate => candidate.type() === 'page' &&
    candidate !== main.target() && candidate.url().startsWith('file:'), { timeout: 12000 })
  const task = await target.page()
  await element(task, '[data-task-window-session="' + id + '"] .composer-input')
  return [main, task]
}

const snapshot = (page, id) => page.evaluate(id => window.agentDesk.getPermissionSnapshot(id), id)
const deny = (page, id, instanceId, request) => page.evaluate(async (id, instanceId, request) =>
  (await window.agentDesk.submitPermissionDecision(id, instanceId, request, false)).status, id, instanceId, request)
const read = async (pages, id, round) => {
  await Promise.all(pages.map(page => page.waitForFunction(file => {
    const cards = document.querySelectorAll('.permission-card')
    return cards.length === 1 && cards[0].innerText.includes(file) &&
      cards[0].closest('[data-permission-state="pending"]') &&
      cards[0].querySelector('.permission-actions button:last-child:not(:disabled)')
  }, waiting, marker(round))))
  const [one, other] = await Promise.all(pages.map(page => snapshot(page, id)))
  assert.deepEqual(one, other)
  assert.equal(one.pending.length, 1)
  assert.equal(one.sessionId, id)
  assert(one.instanceId && Number.isSafeInteger(one.seq))
  return { request: one.pending[0].requestId, seq: one.seq, instance: one.instanceId }
}

async function run() {
  const entry = path.join(process.env.EG_SESFIX_SUITE, 'out/main/index.js')
  const result = {
    passed: false, stage: 'start', mainSha256: createHash('sha256').update(fs.readFileSync(entry)).digest('hex'),
    scope: 'Built Electron, two hidden windows, one real native request, opposing IPC submissions, anonymous loopback, synthetic marker only',
    exits: [], posts: [], unexpected: 0
  }
  const server = provider(result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(profile(), port)
    env.EG_SESFIX_SUITE = process.env.EG_SESFIX_SUITE
    const cwd = path.join(env.USERPROFILE, 'Documents')
    const filename = path.join(cwd,marker())
    const bytes=()=>fs.existsSync(filename)?fs.readFileSync(filename,'utf8'):''
    result.initialBytes=bytes().length
    assert.equal(fs.existsSync(filename),false)
    result.preferred = prefer ? 'allow':'deny'
    let permitted, originalRequest
    let id, instance
    result.stage = 'first-start'
    await withDesktop(env, result, async (_browser, main) => {
      id = await main.evaluate(async ({ port, cwd, model }) => {
        const api = window.agentDesk
        if ((await api.listSessions()).length || (await api.listProviders()).length) throw new Error('Expected empty profile')
        const provider = await api.createProvider({ name: 'Local denial fixture', baseUrl: 'http://127.0.0.1:' + port + '/v1',
          authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: [model] })
        if (!provider.ready || provider.hasToken) throw new Error('Invalid local profile')
        return (await api.createSession({ cwd, model, providerId: provider.id, routingScope: 'fixed', engine: 'openai',
          taskStrategy: 'execute', title: 'Synthetic append competition', unassigned: true })).id
      }, { port, cwd, model })
      await main.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
        waiting, id)
      const isolated=await main.evaluate(async id=>(await window.agentDesk.listSessions()).find(s=>s.id===id).cwd,id)
      assert.equal(fs.realpathSync(isolated),fs.realpathSync(cwd))
      result.cwdVerified=true
      assert.equal(await main.evaluate(id => window.agentDesk.sendMessage(id, 'EG_MARKER_RACE_TEST'), id), true)
      result.stage = 'first-request'
      await main.waitForFunction(async id => (await window.agentDesk.getPermissionSnapshot(id)).pending.length === 1, waiting, id)
      await main.reload({ waitUntil: 'domcontentloaded' })
      result.stage = 'window-attach'
      const pages = await windows(_browser, main, id)
      result.stage = 'first-card'
      const first = await read(pages, id, 1)
      instance = first.instance
      result.staleReceipt = await deny(main, id, 'previous-test-instance', first.request)
      assert.equal(result.staleReceipt, 'session-changed')
      assert.deepEqual(await read(pages, id, 1), first)
      originalRequest = first.request
      const item = (await snapshot(main,id)).pending[0]
      result.toolName = item.toolName
      result.toolKeys = Object.keys(item)
      assert.equal(item.toolName,'bash')
      assert.equal(item.input?.command,append)
      assert.equal(bytes(),'')
      const choose = (page, allow) => page.evaluate(async (id, instance, request, allow) =>
        (await window.agentDesk.submitPermissionDecision(id, instance, request, allow)).status,
        id, instance, first.request, allow)
      result.stage = 'opposing-choices'
      result.choices = [prefer,!prefer]
      result.receipts = await Promise.all([choose(main, prefer),choose(pages[1],!prefer)])
      assert.deepEqual([...result.receipts].sort(),['already-processed','submitted'])
      permitted = result.choices[result.receipts.indexOf('submitted')]
      result.permitted = permitted
      result.stage = 'settled'
      await Promise.all(pages.map(page=>page.waitForFunction(text =>
        !document.querySelector('.permission-card,.permission-sync') &&
        document.querySelector('.chat-scroll')?.innerText.includes(text),waiting,end)))
      const empty=await Promise.all(pages.map(page=>snapshot(page,id)))
      assert.deepEqual(empty[0],empty[1])
      assert.equal(empty[0].pending.length,0)
      result.positions=[first.seq,empty[0].seq]
      result.settled=await main.evaluate(async id=>(await window.agentDesk.getTranscript(id))
        .filter(e=>e.event.kind==='permission-resolved').map(e=>[e.event.behavior,e.event.reasonKind]),id)
      result.events=await main.evaluate(async id=>(await window.agentDesk.getTranscript(id))
        .filter(e=>e.event.kind.startsWith('tool-')).map(e=>[e.event.kind,!!e.event.isError]),id)
      assert.equal(result.settled.length,1)
      assert.equal(result.settled[0][0],permitted?'allow':'deny')
      result.afterBytes = bytes().length
      assert.equal(bytes(),permitted?'A':'')
      result.stage = 'late-submissions'
      result.late = await Promise.all([choose(main,true),choose(pages[1],false)])
      assert.deepEqual(result.late,['already-processed','already-processed'])
      assert.equal(bytes(),permitted?'A':'')
      assert.deepEqual(result.posts.map(p=>p.toolResponses),[0,1])
      assert(result.posts.every(p=>!p.auth&&p.commandTool))
    }, __filename)
    result.stage = 'restart'
    await withDesktop(env, result, async (browser, main) => {
      const pages = await windows(browser, main, id)
      result.stage = 'post-restart'
      await Promise.all(pages.map(page => page.waitForFunction(text =>
        document.querySelector('.chat-scroll')?.innerText.includes(text), waiting, end)))
      const empty = await Promise.all(pages.map(page => snapshot(page, id)))
      assert.deepEqual(empty[0], empty[1])
      assert.notEqual(empty[0].instanceId, instance)
      result.expiredReceipt=await main.evaluate(async(id,instance,request)=>(await window.agentDesk.submitPermissionDecision(id,instance,request,true)).status,id,instance,originalRequest)
      assert.equal(result.expiredReceipt,'session-changed')
      result.recoveredPending = empty[0].pending.length
      result.recoveredCards = await Promise.all(pages.map(page => page.$$eval('.permission-card,.permission-sync', list => list.length)))
      assert.equal(result.recoveredPending, 0)
      assert.deepEqual(result.recoveredCards, [0, 0])
    }, __filename)
    result.finalBytes = bytes().length
    result.targetExists=fs.existsSync(filename)
    assert.equal(result.targetExists,permitted)
    assert.equal(bytes(),permitted?'A':'')
    assert.equal(result.posts.length,2)
    assert.equal(result.unexpected, 0)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message).replaceAll(os.tmpdir(), '<temp>').split('\n')[0].slice(0, 150)
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log(JSON.stringify(result, null, 2))
  }
}

if (process.versions.electron) desktop()
else run().catch(error => { console.error(error); process.exitCode = 1 })
