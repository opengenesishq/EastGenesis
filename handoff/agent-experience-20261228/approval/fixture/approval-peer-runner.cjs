#!/usr/bin/env node
'use strict'

// Test-only additional source of one real native tool request in a separate main build.
// node scripts/approval-peer-runner.cjs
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
    const calls = !issued.has(key) ? [key] : []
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


async function both(pages, t) {
  await Promise.all(pages.map(page => page.waitForFunction(() => {
    const cards = Array.from(document.querySelectorAll('.permission-card'))
    return cards.length === 2 && ['first.txt','second.txt'].every(name =>
      cards.some(node => node.innerText.includes(name) &&
        node.closest('[data-permission-state="pending"]') &&
        node.querySelector('.permission-actions button:last-child:not(:disabled)')))
  }, wait)))
  const pair = await Promise.all(pages.map(page => snap(page, t.id)))
  assert.deepEqual(pair[0],pair[1])
  const live = pair[0]
  assert.equal(live.pending.length, 2)
  const refs = ['C','C2'].map(key => {
    const item = live.pending.find(p => p.toolUseId === callId(key))
    assert(item)
    assert.equal(item.toolName,'write_file')
    assert.deepEqual(item.input,toolInput(key))
    return { id:t.id, instance:live.instanceId, request:item.requestId, seq:live.seq }
  })
  assert.notEqual(refs[0].request, refs[1].request)
  return refs
}

async function buttonVisibility(page) {
  return page.evaluate(() => {
    const queue = document.querySelector('.permission-bar')
    const hit = item => {
      item.scrollIntoView({ behavior:'instant', block:'center' })
      const r = item.getBoundingClientRect()
      return item.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))
    }
    return {
      count:queue.querySelectorAll('.permission-card').length, viewport:queue.clientHeight, fullHeight:queue.scrollHeight,
      hitAfterScroll:Array.from(queue.querySelectorAll('.permission-actions button:not(:disabled)')).map(hit)
    }
  })
}

async function exercise(browser, main, [t, other], result, env) {
  await select(main, t)
  await detach(browser, main, t)
  const pages=[main,t.page]
  result.stage='send-one'
  assert(await send(main,t.id,'C'))
  result.stage='two-cards'
  const [x,y]=await both(pages,t)
  const started=Date.now()
  t.receipts=[x,y]
  result.gui=await Promise.all(pages.map(buttonVisibility))
  assert(result.gui.every(s=>s.hitAfterScroll.length>=4&&s.hitAfterScroll.every(Boolean)))
  result.pendingCounts=[(await snap(main,t.id)).pending.length]
  assert.deepEqual(result.posts.map(p=>p.issued),[['C']])
  result.before=[fileState(t,'C',false),fileState(t,'C2',false)]
  result.stage='same-task-reselect'
  await select(main,other)
  await main.waitForFunction(()=>!document.querySelector('.permission-card,.permission-sync'),wait)
  await select(main,t)
  assert.deepEqual(await both(pages,t),[x,y])
  result.reselectedTwo=true
  result.stage=mode==='deadline'?'await-sibling-deadline':'deny-sibling'
  if(mode==='deadline'){
    result.signalDeadlineMs=45000
    await main.waitForFunction(async id=>(await window.agentDesk.getPermissionSnapshot(id)).pending.length===1,
      {timeout:55000,polling:100},t.id)
    result.elapsedAfterCardsMs=Date.now()-started
    assert(result.elapsedAfterCardsMs>=35000)
  }else{
    result.secondReceipts=await Promise.all(pages.map(page=>submit(page,y,false)))
    assert.deepEqual([...result.secondReceipts].sort(),['already-processed','submitted'])
  }
  await main.waitForFunction(async id => (await window.agentDesk.getTranscript(id))
    .some(e=>e.event.kind==='tool-result'&&e.event.toolUseId==='call_fixture_C2'),wait,t.id)
  const first=await readCard(pages,t,'C')
  assert.equal(first.request,x.request)
  assert.equal(first.instance,x.instance)
  assert(first.seq>x.seq)
  result.pendingCounts.push((await snap(main,t.id)).pending.length)
  result.C2={log:await inspect(main,t,'C2',y),file:fileState(t,'C2',false)}
  checkSettlement(result.C2.log,false,mode==='deadline'?'runtime-interrupted':'user-denied')
  result.stage='remaining-request'
  await select(main,other)
  await main.waitForFunction(()=>!document.querySelector('.permission-card,.permission-sync'),wait)
  await select(main,t)
  assert.deepEqual(await readCard(pages,t,'C'),first)
  result.reselectedOne=true
  result.oldSibling=await submit(main,y,true)
  assert.equal(result.oldSibling,'already-processed')
  assert.deepEqual(await readCard(pages,t,'C'),first)
  assert.equal(result.posts.length,1)
  result.stage='approve-original'
  const allow='.permission-card .permission-actions button.btn-primary'
  assert.match(await t.page.$eval(allow,node=>node.innerText),/允许|同意|Allow/i)
  await click(t.page,allow)
  await finished(pages,t,'C')
  result.pendingCounts.push((await snap(main,t.id)).pending.length)
  assert.deepEqual(result.pendingCounts,[2,1,0])
  result.C={log:await inspect(main,t,'C',x),file:fileState(t,'C',true)}
  checkSettlement(result.C.log,true)
  result.timeline=await main.evaluate(async id => (await window.agentDesk.getTranscript(id))
    .filter(e=>['tool-start','permission-request','permission-resolved','tool-result'].includes(e.event.kind))
    .map(e=>e.event.kind),t.id)
  assert.deepEqual(result.timeline,[
    'tool-start','permission-request','tool-start','permission-request',
    'permission-resolved','tool-result','permission-resolved','tool-result'
  ])
  assert.equal(result.posts.length,2)
  assert.deepEqual(result.posts[1].tools,['C'])
  result.stage='first-exit'
}

async function runPeer() {
  assert(mode==='deadline'||mode==='parallel')
  const result={stage:'setup',passed:false,mode:mode==='deadline'?'test-only-deadline':'test-only-sibling',mainSha256:sha(fs.readFileSync(path.join(__dirname,'../out/main/index.js'))),
    modes:[],posts:[],authority:[],exits:[],unexpected:0}
  const server=provider(result)
  let env
  try {
    const port=await listen(server)
    env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-approval-peer-')),port)
    env.EG_APR_PEER_SCENARIO='fixed-approval-test'
    const tasks=['C','A'].map(key=>({key,cwd:path.join(env.USERPROFILE,'Documents',specimen[key].dir)}))
    await withDesktop(env,result,async(browser,main)=>{
      await setup(main,port,tasks,result)
      await exercise(browser,main,tasks,result,env)
    },__filename)
    result.stage='restart'
    delete env.EG_APR_PEER_SCENARIO
    await withDesktop(env,result,async(browser,main)=>{
      const t=tasks[0]
      await select(main,t)
      await detach(browser,main,t)
      const pages=[main,t.page]
      await finished(pages,t,'C')
      const states=await Promise.all(pages.map(page=>snap(page,t.id)))
      assert.deepEqual(states[0],states[1])
      result.restored={pending:states[0].pending.length,changed:states[0].instanceId!==t.receipts[0].instance,
        stale:await Promise.all(t.receipts.map(r=>submit(main,r,true))),
        cards:await Promise.all(pages.map(page=>page.$$eval('.permission-card,.permission-sync',cards=>cards.length))),
        files:[fileState(t,'C',true),fileState(t,'C2',false)]}
      assert(result.restored.changed&&result.restored.pending===0)
      assert.deepEqual(result.restored.stale,['session-changed','session-changed'])
      assert.deepEqual(result.restored.cards,[0,0])
      assert.deepEqual(await inspect(main,t,'C',t.receipts[0]),result.C.log)
      assert.deepEqual(await inspect(main,t,'C2',t.receipts[1]),result.C2.log)
    },__filename)
    assert.equal(result.posts.length,2)
    assert.equal(result.unexpected,0)
    assert(result.posts.every(p=>p.fileTool&&!p.auth))
    result.stage='complete'
    result.passed=true
  } catch(error) {
    delete result.windows
    result.failure={type:error.name,line:error.stack?.match(/approval-peer-runner\.cjs:(\d+)/)?.[1]}
    process.exitCode=1
  } finally {
    const state=env&&path.join(env.TEMP,'fixture-state.json')
    if(state&&fs.existsSync(state))result.peerState=JSON.parse(fs.readFileSync(state,'utf8')).phase
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    console.log(JSON.stringify(result,null,2))
  }
}
if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)desktop()
else runPeer().catch(()=>{process.exitCode=1})

