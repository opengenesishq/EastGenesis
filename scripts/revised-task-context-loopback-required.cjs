#!/usr/bin/env node
'use strict'
// Run from an electron-vite build. Exercise shipping IPC, provider dispatch,
// compression and recovery. Only the replies and usage figures are synthetic.
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { createHash } = require('node:crypto')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { listen, profileEnvironment, withDesktop } = require('./session-restart-loopback-required.cjs')
const model = 'eg-local-revised'
const profile = { amount: 4.25, currency: 'USD' }
const tiny = { amount: 0.001, currency: 'USD' }
const ban = '禁止覆盖原文件或上传资料'
const tests = {
  deck: {
    objective: '把这些数据做成客户汇报，控制在六页，输出 PPTX。',
    change: '第二页补来源；改成八页。', expected: ['八页', '第二页补来源', 'PPTX'], old: '六页',
    intent: 'requirementRevisionIntent', kind: 'revise_delivery_requirements', phase: 'requirements_applied'
  },
  pelican: {
    objective: 'A pelican riding a bicycle. Take it as far as it can possibly go.',
    change: '改为海岸日落，保留鹈鹕和自行车，严禁外发，只交付本地动画',
    expected: ['海岸日落', '保留鹈鹕和自行车', '严禁外发', '只交付本地动画'], old: 'Take it as far',
    intent: 'goalRevisionIntent', kind: 'revise_goal_objective', phase: 'goal_revised'
  }
}
const checksum = data => createHash('sha256').update(data).digest('hex')
const markers = ['ORIGIN-34', 'NEXT-19', 'NEXT-27', 'RESTORED-90']
const occurrences = (text, key) => text.split(key).length - 1

function makeServer(test, result) {
  return createServer(async (req, res) => {
    result.httpRequests++
    const credential = req.headers.authorization || req.headers['x-api-key']
    if (!credential && req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: model, object: 'model' }] }))
      return
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || credential) {
      result.unexpectedRequests++
      res.writeHead(400).end()
      return
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = JSON.parse(raw)
    const wire = JSON.stringify(body.messages)
    const text = body.messages.at(-1)?.content || ''
    const current = typeof text === 'string' ? text : JSON.stringify(text)
    const index = result.requests.filter(r => r.stream).length
    const request = { stream: body.stream, bytes: Buffer.byteLength(raw), maxOutput: body.max_tokens ?? body.max_completion_tokens,
      role: body.messages.at(-1)?.role, markerCount: occurrences(wire, markers[index]), oldInCurrent: current.includes(test.old),
      oldInHistory: JSON.stringify(body.messages.slice(0, -1)).includes(test.old),
      initialGoal: wire.includes(test.objective), banAnywhere: wire.includes(ban),
      hasBan: current.includes(ban), budgetMentioned: current.includes(String(profile.amount)),
      expected: test.expected.map(word => current.includes(word)),
      ...(index === 3 && body.stream ? { previousQuestion: occurrences(wire, markers[2]), previousReply: occurrences(wire, 'REPLY-2') } : {}),
      firstSummary: occurrences(wire, 'HISTORY-1'), secondSummary: occurrences(wire, 'HISTORY-2') }
    const revision = current.split('\n').find(line => line.startsWith('{"goalRevision":'))
    if (revision) {
      const facts = JSON.parse(revision)
      request.revision = { ...facts, source: /^workflow:run:.+:requirements$/.test(facts.source)
        ? 'run' : result.eventId && facts.source === result.eventId ? 'amendment' : 'unexpected' }
    }
    result.requests.push(request)
    // Deliberately stale summaries. Current truth must come from the Run.
    if (body.stream === false) {
      const content = 'HISTORY-' + index + ' 历史计划 v1：' + test.objective
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 3500, completion_tokens: 32, total_tokens: 3532 } }))
      return
    }
    const content = 'REPLY-' + index + (index < 2 ? ' data'.repeat(2850) : '')
    const send = (delta, finish_reason, usage) => res.write('data: ' + JSON.stringify({
      id: 'wire-' + result.requests.length, object: 'chat.completion.chunk', model,
      choices: [{ index: 0, delta, finish_reason }], usage
    }) + '\n\n')
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    send({ role: 'assistant', content }, null)
    const completion = index < 2 ? 2855 : 5
    send({}, 'stop', { prompt_tokens: 800, completion_tokens: completion, total_tokens: 800 + completion })
    res.end('data: [DONE]\n\n')
  })
}

async function initialize(page, test, port, cwd, budget = profile) {
  const id = await page.evaluate(async ({ test, port, cwd, model, profile, ban }) => {
    const api = window.agentDesk
    if ((await api.listProviders()).length || (await api.listSessions()).length) throw Error('Expected an empty profile')
    const provider = await api.createProvider({ name: 'Local fixture', baseUrl: 'http://127.0.0.1:' + port + '/v1',
      authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: [model],
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 3276 },
        modelProfiles: [{ model, contextWindow: 16384,
          pricing: { inputPerMillion: 1, outputPerMillion: 2, source: 'user' } }] } })
    if (!provider.ready || provider.hasToken) throw Error('Expected local anonymous provider')
    const workspace = await api.createProjectWorkspace({ id: 'revision-project', name: 'Local revision' })
    const { goal, workItem } = await api.createProjectGoalTask({ projectId: workspace.id, requestId: 'revision-origin', objective: test.objective })
    await api.updateProjectGoal(goal.id, { budget: profile, forbiddenActions: [ban] }, { expectedRevision: goal.revision })
    const meta = await api.createSession({ cwd, model, providerId: provider.id, routingScope: 'fixed', engine: 'openai',
      taskStrategy: 'plan', title: 'Local revision only', workspaceId: workspace.id, goalId: goal.id,
      workItemId: workItem.id, businessLineId: 'studio' })
    return meta.id
  }, { test, port, cwd, model, profile: budget, ban })
  await waitIdle(page, id)
  await page.evaluate(async (id, objective) => {
    const api = window.agentDesk
    const { currentVersion } = await api.generateTaskPlan(id, { objective })
    const { version, digest } = currentVersion
    const approved = await api.approveTaskPlan(id, { version, digest })
    if (approved.approvedVersion !== 1) throw Error('Initial approval failed')
    await api.setTaskStrategy(id, 'execute')
  }, id, test.objective)
  return id
}

async function waitIdle(page, id) {
  const result = await page.waitForFunction(async id => {
    const meta = (await window.agentDesk.listSessions()).find(s => s.id === id)
    if (meta?.status === 'error') return meta.lastError || 'Session failed'
    return meta?.status === 'idle'
  }, { timeout: 20000, polling: 100 }, id)
  const ready = await result.jsonValue()
  if (ready !== true) throw Error(String(ready))
}

// Session idle/error can precede the final durable Supervisor event. Verify the
// historical run budget only after its matching terminal status has persisted.
async function waitForFinalRun(page, id, count, status) {
  await page.waitForFunction(async (id, count, status) => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(session => session.id === id)
    if (!meta?.workItemId || !meta.goalId || !meta.workspaceId) return false
    const runs = (await api.listSupervisorRuns({ projectId: meta.workspaceId })).filter(run =>
      run.origin === 'task_run' && run.projectId === meta.workspaceId &&
      run.workItemId === meta.workItemId && run.goalId === meta.goalId)
    return runs.length === count && runs.every(run => run.status === status && run.usage?.turns === 1)
  }, { timeout: 15_000, polling: 100 }, id, count, status)
}

async function send(page, id, text, index) {
  await page.evaluate(async (id, text) => {
    const api = window.agentDesk
    if (!await api.sendMessage(id, text)) {
      const meta = (await api.listSessions()).find(s => s.id === id)
      throw Error(meta?.lastError || 'Dispatch rejected')
    }
  }, id, text)
  await waitIdle(page, id)
  await waitForFinalRun(page, id, index + 1, 'completed')
  return page.evaluate(async (id, index) => {
    const api = window.agentDesk
    const events = (await api.getTranscript(id)).map(e => e.event)
    if (!events.some(e => e.kind === 'assistant-message' && e.blocks.some(b => b.text?.startsWith('REPLY-' + index)))) throw Error('Missing answer ' + index)
    const { limitUsd, goalLimitUsd, frozenRunLimitUsd, recordedSpentUsd, reservedCount, remainingState } = await api.getTaskBudget(id)
    return { compressed: events.filter(e => e.kind === 'hook-event' && e.event === 'context-compressed').length,
      limitUsd, goalLimitUsd, frozenRunLimitUsd, recordedSpentUsd, reservedCount, remainingState }
  }, id, index)
}

async function revise(page, id, test) {
  return page.evaluate(async ({ id, test }) => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(s => s.id === id)
    const original = (await api.getTaskPlan(id)).currentVersion
    const goal = await api.getProjectGoal(meta.goalId)
    const item = await api.getProjectWorkItem(meta.workItemId)
    await api.queueSessionInput(id, 'amendment', { text: test.change, [test.intent]: {
      schemaVersion: 1, kind: test.kind, expectedGoalRevision: goal.revision, expectedWorkItemRevision: item.revision } })
    const receipt = await api.applySessionInput(id, 'amendment')
    if (receipt.phase !== test.phase) throw Error(receipt.error || receipt.phase)
    const revision = receipt.requirementRevision ?? receipt.goalRevision
    await api.setTaskStrategy(id, 'plan')
    let staleBlocked = false, unapprovedBlocked = false
    try { await api.approveTaskPlan(id, { version: original.version, digest: original.digest }) }
    catch (error) { staleBlocked = /交付要求已更新/.test(error.message) }
    const goalNow = await api.getProjectGoal(meta.goalId)
    const { currentVersion } = await api.generateTaskPlan(id, { objective: goalNow.objective, expectedGoalRevision: revision.goalRevision })
    try { await api.setTaskStrategy(id, 'execute') } catch (error) { unapprovedBlocked = /计划|批准/.test(error.message) }
    const { version, digest } = currentVersion
    const approved = await api.approveTaskPlan(id, { version, digest })
    if (approved.approvedVersion !== 2 || approved.approvedDigest !== digest) throw Error('Revision approval failed')
    await api.setTaskStrategy(id, 'execute')
    return { sdk: meta.sdkSessionId, eventId: revision.sourceEventId, goalRevision: revision.goalRevision,
      version, digest, staleBlocked, unapprovedBlocked, currentAcceptance: goalNow.contract.acceptance.map(item => item.criterion) }
  }, { id, test })
}

function pack(env, id) {
  const path = join(env.CAOGEN_USER_DATA_DIR, 'context-packs', checksum(id) + '.json')
  const record = JSON.parse(readFileSync(path, 'utf8'))
  return { boundary: record.boundarySeq, recent: record.recentFromSeq, digest: record.digest,
    first: record.summary.includes('HISTORY-1'), second: record.summary.includes('HISTORY-2') }
}

async function transcript(page, id, test) {
  return page.evaluate(async ({ id, markers, original }) => {
    const events = (await window.agentDesk.getTranscript(id)).map(entry => entry.event)
    const users = events.filter(e => e.kind === 'user-message')
    return {
      original: users.filter(e => e.text === original && e.messageId?.startsWith('plan-objective-') && !e.payloadDigest).length,
      sends: markers.map(word => users.filter(e => e.text.startsWith(word) && e.payloadDigest).length),
      replies: markers.map((_, index) => events.filter(e => e.kind === 'assistant-message' &&
        e.blocks.some(b => b.text?.startsWith('REPLY-' + index))).length),
      actions: events.filter(e => /^(tool-|permission-)/.test(e.kind)).length
    }
  }, { id, markers, original: test.objective })
}

async function limitedBudget(page, id) {
  let failure
  try {
    await page.evaluate(id => window.agentDesk.sendMessage(id, '按已确认的计划开始。'), id)
    await waitIdle(page, id)
  } catch (error) { failure = error.message }
  await waitForFinalRun(page, id, 1, 'failed')
  const report = await page.evaluate(async id => {
    const api = window.agentDesk
    const meta = (await api.listSessions()).find(s => s.id === id)
    const plan = await api.getTaskPlan(id)
    const events = (await api.getTranscript(id)).map(entry => entry.event)
    const { limitUsd, goalLimitUsd, frozenRunLimitUsd, recordedSpentUsd, reservedCount } = await api.getTaskBudget(id)
    return {
      approved: plan.approvalStatus === 'approved' && plan.approvedVersion === 1 && meta.taskStrategy === 'execute',
      limitUsd, goalLimitUsd, frozenRunLimitUsd, recordedSpentUsd, reservedCount,
      actions: events.filter(e => /^(tool-|permission-|assistant-message)/.test(e.kind)).length,
      reason: meta.lastError || events.findLast(e => e.kind === 'turn-result' && e.isError)?.resultText ||
        events.findLast(e => e.kind === 'status' && e.error)?.error
    }
  }, id)
  return { ...report, reason: String(report.reason || failure || '').split('\n')[0].slice(0, 200) }
}

function verify(result, test) {
  assert.equal(result.unexpectedRequests, 0)
  if (result.name === 'limit') {
    assert.deepEqual(result.exits, [0])
    assert.equal(result.httpRequests, 0, 'The limit must be checked before sending any bytes to the provider')
    assert.equal(result.refusal.approved, true)
    assert.match(result.refusal.reason, /预算|budget/i)
    assert.equal(result.refusal.limitUsd, tiny.amount)
    assert.equal(result.refusal.goalLimitUsd, tiny.amount)
    assert.equal(result.refusal.frozenRunLimitUsd, tiny.amount)
    assert.equal(result.refusal.recordedSpentUsd, 0)
    assert.equal(result.refusal.reservedCount, 0)
    assert.equal(result.refusal.actions, 0)
    return
  }
  assert.deepEqual(result.exits, [0, 0])
  assert.equal(result.httpRequests, 8)
  assert.equal(result.sameIdentity, true)
  assert.equal(result.revision.staleBlocked, true)
  assert.equal(result.revision.unapprovedBlocked, true)
  assert.equal(result.revision.goalRevision, 3)
  assert.equal(result.revision.planVersion, 2)
  const acceptance = result.revision.acceptance.join('\n')
  assert(!acceptance.includes(test.old))
  for (const word of test.expected) assert(acceptance.includes(word))
  assert.deepEqual(result.transcript, { original: 1, sends: [1, 1, 1, 1], replies: [1, 1, 1, 1], actions: 0 })
  assert.deepEqual(result.requests.map(r => r.stream), [true, false, false, true, false, false, true, true])
  for (const r of result.requests) {
    assert(r.bytes > 0 && r.bytes + r.maxOutput <= 16384)
    assert.equal(r.role, 'user')
    assert.equal(r.maxOutput, r.stream ? 3276 : 800)
    assert.equal(r.markerCount, r.stream ? 1 : 0, 'A pending command leaked into a summary or was lost/duplicated')
    assert.equal(r.budgetMentioned, false)
  }
  const chat = result.requests.filter(r => r.stream)
  assert.deepEqual(chat.map(r => [r.firstSummary, r.secondSummary]), [[0, 0], [1, 0], [0, 1], [0, 1]])
  for (const [index, r] of chat.entries()) {
    assert(r.hasBan && r.revision?.steps?.length > 0)
    assert(r.revision.steps.every(step => step.id && step.title && step.description))
    assert.deepEqual(r.revision.forbiddenActions, [ban])
    assert.equal(r.revision.goalRevision, index ? 3 : 2)
    assert.equal(r.revision.planVersion, index ? 2 : 1)
    assert.equal(r.revision.source, index ? 'amendment' : 'run')
    if (index === 0) assert.equal(r.revision.objective, test.objective)
    else {
      assert(r.expected.every(Boolean) && !r.oldInCurrent && r.oldInHistory)
      if (test.intent === 'goalRevisionIntent') assert.equal(r.revision.objective, test.change)
    }
  }
  assert.equal(chat[3].previousQuestion, 1)
  assert.equal(chat[3].previousReply, 1)
  assert.deepEqual(result.budget.map(item => item.compressed), [0, 1, 2, 2])
  for (const [index, b] of result.budget.entries()) {
    assert.equal(b.limitUsd, profile.amount)
    assert.equal(b.goalLimitUsd, profile.amount)
    assert.equal(b.frozenRunLimitUsd, profile.amount)
    assert.equal(b.reservedCount, 0)
    assert.equal(b.remainingState, 'available')
    assert(Math.abs(b.recordedSpentUsd - [0.00651, 0.020148, 0.028086, 0.028896][index]) < 1e-9,
      'Costs must include each turn and summary exactly once')
  }
  const [a, b, restored] = result.packs
  assert(a.first && !a.second && b.second && !b.first && a.digest !== b.digest)
  assert(b.boundary > a.boundary && b.recent > a.recent)
  assert.deepEqual(restored, b)
}

async function exercise(name) {
  const test = name === 'limit' ? tests.deck : tests[name]
  assert(test)
  const result = { name, passed: false, stage: 'startup', requests: [], budget: [], packs: [], httpRequests: 0, unexpectedRequests: 0, exits: [] }
  const server = makeServer(test, result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(mkdtempSync(join(tmpdir(), 'eg-revised-context-')), port)
    const cwd = join(env.USERPROFILE, 'Documents')
    writeFileSync(join(cwd, 'caogen.md'), 'Local test only. Never publish or upload.')
    let id, info
    await withDesktop(env, result, async (_browser, page) => {
      result.stage = 'initial plan'
      id = await initialize(page, test, port, cwd, name === 'limit' ? tiny : profile)
      assert.equal(result.requests.length, 0)
      if (name === 'limit') {
        result.stage = 'pre-request budget check'
        result.refusal = await limitedBudget(page, id)
        return
      }
      result.stage = 'initial turn'
      result.budget.push(await send(page, id, markers[0] + ' 按已确认的计划开始。', 0))
      result.stage = 'revision'
      info = await revise(page, id, test)
      result.eventId = info.eventId
      result.revision = { goalRevision: info.goalRevision, planVersion: info.version, acceptance: info.currentAcceptance,
        staleBlocked: info.staleBlocked, unapprovedBlocked: info.unapprovedBlocked }
      assert.equal(result.requests.length, 1)
      for (const index of [1, 2]) {
        result.stage = 'compression ' + index
        result.budget.push(await send(page, id, markers[index] + ' 请核对当前要求。', index))
        result.packs.push(pack(env, id))
      }
    })
    if (name !== 'limit') await withDesktop(env, result, async (_browser, page) => {
      result.stage = 'restart'
      await waitIdle(page, id)
      result.sameIdentity = await page.evaluate(async ({ id, info }) => {
        const api = window.agentDesk
        const meta = (await api.listSessions()).find(s => s.id === id)
        const plan = await api.getTaskPlan(id)
        return meta?.sdkSessionId === info.sdk && plan.approvedVersion === info.version && plan.approvedDigest === info.digest
      }, { id, info })
      result.stage = 'post-restart send'
      result.budget.push(await send(page, id, markers[3] + ' 继续核对。', 3))
      result.packs.push(pack(env, id))
      result.transcript = await transcript(page, id, test)
    })
    result.stage = 'assertions'
    verify(result, test)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message ?? error).replaceAll(tmpdir(), '<temp>').split('\n')[0]
    process.exitCode = 1
  } finally {
    delete result.eventId
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
  return result
}

;(async () => {
  const main = checksum(readFileSync(join(__dirname, '..', 'out', 'main', 'index.js')))
  const checks = []
  for (const name of process.argv.length > 2 ? process.argv.slice(2) : [...Object.keys(tests), 'limit']) checks.push(await exercise(name))
  console.log(JSON.stringify({ main, checks }, null, 2))
})().catch(error => { console.error(error); process.exitCode = 1 })
