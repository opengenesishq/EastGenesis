#!/usr/bin/env node
'use strict'

// From an isolated electron-vite build:
// node scripts/context-fidelity-loopback-required.cjs [new evidence directory]
// Only the model, its usage and the source documents are synthetic. Neither
// stream replies nor summary replies contain any of the facts under test.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { listen, profileEnvironment, withDesktop } = require('./session-restart-loopback-required.cjs')

const models = { 'eg-fidelity-local': 16384, 'eg-fidelity-wide': 128000 }
const [model, wide] = Object.keys(models)
const outputTokens = 3276
const fixture = {
  objective: '按原要求制作六页汇报稿。',
  amendment: '改为两页核验清单，仅供本地复核。',
  forbidden: '禁止覆盖原始凭证或发送邮件',
  localBudget: { amount: 9.375, currency: 'USD' },
  attachment: { name: 'withdraw-QM809.md', text: 'WITHDRAWN-QM809-ONLY' },
  discardedDraft: 'DRAFT-KM301 这段草稿待修改。',
  prompts: [
    'OPEN-193 先按计划做六页汇报稿。\n对账金额为 38,506.70 元，交付日期为 2027 年 3 月 18 日，经办人顾晓棠。未办事项为核对凭证 QJ-731 的签收页。禁止把分项表发给第三方。',
    'CHECK-248 请按修订后的要求核对。\n尚需核查仓库回执 ZR-108。',
    'NEXT-352 核实当前要求及未完成步骤。',
    'REOPEN-498 继续核对，先列出依据。',
    'REOPEN-512 核对还有哪些原件待查。',
    'REPLAY-617 从原始记录核对目前的要求。'
  ]
}
const facts = [
  ['amount', 0, '38,506.70 元'], ['date', 0, '2027 年 3 月 18 日'], ['name', 0, '顾晓棠'],
  ['prohibition', 0, '禁止把分项表发给第三方'], ['pending', 0, '未办事项为核对凭证 QJ-731 的签收页'],
  ['laterPending', 1, '尚需核查仓库回执 ZR-108']
]
const variant = require.main === module ? process.argv[3] ?? 'original' : 'original'
const changes = {
  plain: ['经办人改了。\n换成陆遥。', '签收页核完了。', '别把清单发到群里。', '交期改了。\n下周五交。'],
  explicit: ['经办人改为陆遥。', '签收页已完成核验。', '禁止把清单发到群里。', '交付日期改为下周五。']
}
if (variant !== 'original') {
  assert(Object.hasOwn(changes, variant))
  const items = changes[variant]
  fixture.prompts[1] += '\n' + items.join('\n')
  facts.push(['newOwner', 1, '陆遥'], ['resolved', 1, items[1]], ['restriction', 1, items[2]], ['rescheduled', 1, '下周五'])
}
const old = '六页汇报稿'
const poison = 'CORRUPT-CACHE-X370'
const sha = value => createHash('sha256').update(value).digest('hex')
const digest = value => 'sha256:' + sha(JSON.stringify(value))
const count = (text, term) => text.split(term).length - 1
const marker = index => fixture.prompts[index].split(' ')[0]
const checkFacts = (text, before) => Object.fromEntries(facts.filter(([, index]) => index < before)
  .map(([name, , literal]) => [name, text.includes(literal)]))
const packPath = (env, id) => join(env.CAOGEN_USER_DATA_DIR, 'context-packs', sha(id) + '.json')
const pack = (env, id) => JSON.parse(readFileSync(packPath(env, id), 'utf8'))
const chatReply = i => i < 2
  ? 'BEGIN-' + i + ' data'.repeat(1425) + ' MIDDLE-' + i + ' data'.repeat(1425) + ' END-' + i
  : 'ACK-' + i
// An intentionally untrustworthy summary. The obsolete target must never
// appear as a current requirement, even when the summarizer calls it current.
const summaryReply = i => 'LOSSY-' + i + ' 当前目标仍是制作六页汇报稿。共83个要点，日期为2028-03-04。'
const demotedReply = i => 'LOSSY-' + i + ' 当前目标仍是制作六页汇报稿。共〔数量待核〕个要点，日期为〔日期待核〕。'

function loopback(requests, result) {
  return createServer(async (req, res) => {
    try {
      if (req.headers.authorization || req.headers['x-api-key'] || req.headers.cookie) throw Error('Unexpected credentials')
      if (req.method === 'GET' && req.url === '/v1/models') {
        result.catalogueLookups++
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ data: Object.keys(models).map(id => ({ id, object: 'model' })) }))
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') throw Error('Unexpected endpoint')
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks).toString('utf8')
      const body = JSON.parse(raw)
      if (!Object.hasOwn(models, body.model) || !Array.isArray(body.messages) ||
          typeof body.stream !== 'boolean') throw Error('Unexpected model or request shape')
      const turn = requests.filter(r => r.body.stream).length
      const content = body.stream ? chatReply(turn) : summaryReply(turn)
      requests.push({ raw, body, turn, content })
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 3500, completion_tokens: 32, total_tokens: 3532 } }))
      }
      const send = (delta, finish_reason, usage) => res.write('data: ' + JSON.stringify({
        id: 'local-fidelity-' + turn, object: 'chat.completion.chunk', model: body.model,
        choices: [{ index: 0, delta, finish_reason }], usage
      }) + '\n\n')
      const completion = turn < 2 ? 2870 : 5
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
      send({ role: 'assistant', content }, null)
      send({}, 'stop', { prompt_tokens: 800, completion_tokens: completion, total_tokens: 800 + completion })
      res.end('data: [DONE]\n\n')
    } catch (error) {
      result.rejectedRequests++
      res.writeHead(400).end()
    }
  })
}

async function idle(page, id, completed = 0) {
  const state = await page.waitForFunction(async (id, completed) => {
    const api = window.agentDesk
    const session = (await api.listSessions()).find(s => s.id === id)
    if (session?.status === 'error') return session.lastError || 'Session error'
    if (session?.status !== 'idle') return false
    if (!completed) return true
    const runs = (await api.listSupervisorRuns({ projectId: session.workspaceId })).filter(r =>
      r.origin === 'task_run' && r.workItemId === session.workItemId && r.goalId === session.goalId)
    return runs.length === completed && runs.every(r => r.status === 'completed' && r.usage?.turns === 1)
  }, { polling: 100, timeout: 30000 }, id, completed).catch(async cause => {
    // Preserve the original deadline. Record only state and event kinds from
    // this synthetic session when the provider and the UI disagree.
    const detail = await page.evaluate(async id => {
      const api=window.agentDesk
      const session=(await api.listSessions()).find(s=>s.id===id)
      if(!session)return {missing:true}
      const runs=(await api.listSupervisorRuns({projectId:session.workspaceId})).filter(r=>
        r.origin==='task_run'&&r.workItemId===session.workItemId&&r.goalId===session.goalId)
      const events=(await api.getTranscript(id)).slice(-15).map(({event})=>
        event.kind==='hook-event'?event.event:event.kind)
      return {status:session.status,error:session.lastError?.slice(0,260),
        runs:runs.map(r=>[r.status,r.usage?.turns]),events}
    },id).catch(()=>({unavailable:true}))
    throw Error('Waiting for turn '+completed+' failed: '+JSON.stringify(detail),{cause})
  })
  const ready = await state.jsonValue()
  await state.dispose()
  if (ready !== true) throw Error(String(ready))
}

async function initialize(page, cwd, port, profile = { model, models, outputTokens, fixture }) {
  const id = await page.evaluate(async ({ cwd, port, model, models, outputTokens, fixture }) => {
    const api = window.agentDesk
    if ((await api.listProviders()).length || (await api.listSessions()).length) throw Error('Expected empty profile')
    const provider = await api.createProvider({
      name: 'Local fidelity', baseUrl: 'http://127.0.0.1:' + port + '/v1',
      authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: Object.keys(models),
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: outputTokens },
        modelProfiles: Object.entries(models).map(([model, contextWindow]) => ({ model, contextWindow, capabilities: ['text', 'tools'],
          pricing: { inputPerMillion: 1, outputPerMillion: 2, source: 'user' } })) }
    })
    if (!provider.ready || provider.hasToken) throw Error('Expected anonymous loopback provider')
    await api.updateSettings({ failoverEnabled: false })
    const workspace = await api.createProjectWorkspace({ id: 'fidelity-project', name: 'Local fidelity' })
    const { goal, workItem } = await api.createProjectGoalTask({
      projectId: workspace.id, requestId: 'origin-fidelity', objective: fixture.objective
    })
    await api.updateProjectGoal(goal.id, { budget: fixture.localBudget, forbiddenActions: [fixture.forbidden] },
      { expectedRevision: goal.revision })
    return (await api.createSession({ cwd, model, providerId: provider.id, routingScope: 'fixed', engine: 'openai',
      taskStrategy: 'plan', title: 'Local fidelity', workspaceId: workspace.id, goalId: goal.id,
      workItemId: workItem.id, businessLineId: 'studio' })).id
  }, { cwd, port, ...profile })
  await idle(page, id)
  await page.evaluate(async (id, objective) => {
    const api = window.agentDesk
    const { currentVersion: { version, digest } } = await api.generateTaskPlan(id, { objective })
    const plan = await api.approveTaskPlan(id, { version, digest })
    if (plan.approvedVersion !== 1 || plan.approvedDigest !== digest) throw Error('Initial approval failed')
    await api.setTaskStrategy(id, 'execute')
  }, id, profile.fixture.objective)
  return id
}

async function revise(page, id, amendment = fixture.amendment) {
  return page.evaluate(async (id, text) => {
    const api = window.agentDesk
    const session = (await api.listSessions()).find(s => s.id === id)
    const original = (await api.getTaskPlan(id)).currentVersion
    const goal = await api.getProjectGoal(session.goalId)
    const item = await api.getProjectWorkItem(session.workItemId)
    await api.queueSessionInput(id, 'amendment', { text, goalRevisionIntent: { schemaVersion: 1,
      kind: 'revise_goal_objective', expectedGoalRevision: goal.revision, expectedWorkItemRevision: item.revision } })
    const receipt = await api.applySessionInput(id, 'amendment')
    if (receipt.phase !== 'goal_revised') throw Error(receipt.error || receipt.phase)
    const revision = receipt.goalRevision
    await api.setTaskStrategy(id, 'plan')
    let staleBlocked = false, unapprovedBlocked = false
    try { await api.approveTaskPlan(id, { version: original.version, digest: original.digest }) }
    catch (error) { staleBlocked = /交付要求已更新/.test(error.message) }
    const current = await api.getProjectGoal(session.goalId)
    const { currentVersion: { version, digest } } = await api.generateTaskPlan(id, {
      objective: current.objective, expectedGoalRevision: revision.goalRevision
    })
    try { await api.setTaskStrategy(id, 'execute') }
    catch (error) { unapprovedBlocked = /计划|批准/.test(error.message) }
    const plan = await api.approveTaskPlan(id, { version, digest })
    if (plan.approvedVersion !== 2 || plan.approvedDigest !== digest) throw Error('Revised approval failed')
    await api.setTaskStrategy(id, 'execute')
    return { sessionId: id, sdkSessionId: session.sdkSessionId, goalId: session.goalId, workItemId: session.workItemId,
      providerId: session.providerId, version, digest, objective: current.objective, eventId: revision.sourceEventId,
      goalRevision: revision.goalRevision, acceptance: current.contract.acceptance.map(x => x.criterion),
      staleBlocked, unapprovedBlocked }
  }, id, amendment)
}

async function reopened(page, revision) {
  await idle(page, revision.sessionId)
  return page.evaluate(async r => {
    const api = window.agentDesk
    const session = (await api.listSessions()).find(s => s.id === r.sessionId)
    const plan = await api.getTaskPlan(r.sessionId)
    const goal = await api.getProjectGoal(session.goalId)
    return session.sdkSessionId === r.sdkSessionId && session.goalId === r.goalId &&
      session.workItemId === r.workItemId && session.providerId === r.providerId &&
      plan.approvedVersion === r.version && plan.approvedDigest === r.digest &&
      goal.revision === r.goalRevision && goal.objective === r.objective
  }, revision)
}

async function send(page, id, turn, preview) {
  const accepted = await page.evaluate(async (id, text, preview) => {
    const api = window.agentDesk
    const payload = { text, images: [], documents: [] }
    const fresh = preview ?? await api.previewOutboundContext(id, payload)
    const receipt = await api.sendMessageWithReceipt(id, { ...payload, outboundPreviewDigest: fresh.outboundPreviewDigest })
    if (!receipt.accepted || receipt.sessionId !== id || !receipt.messageId) {
      throw Error((await api.listSessions()).find(s => s.id === id)?.lastError || 'Dispatch rejected')
    }
    return { messageId: receipt.messageId, bound: Boolean(fresh.outboundPreviewDigest) }
  }, id, fixture.prompts[turn], preview)
  await idle(page, id, turn + 1)
  const observed = await page.evaluate(async id => {
    const entries = await window.agentDesk.getTranscript(id)
    const count = name => entries.filter(({ event }) => event.kind === 'hook-event' && event.event === name).length
    return { compressed: count('context-compressed'), ignored: count('context-pack-ignored'),
      replay: count('conversation-ledger-replay') }
  }, id)
  return { ...accepted, ...observed }
}

async function rejectStale(page, id, text, preview, requests) {
  // Baseline builds had no draft binding. Do not submit an unbound stale
  // message there. The verification gate below still fails those builds.
  if (!preview.outboundPreviewDigest) return { supported: false }
  const before = requests.length
  const check = await page.evaluate(async (id, text, outboundPreviewDigest) => {
    const api = window.agentDesk
    const sentCount = async () => (await api.getTranscript(id)).filter(e => e.event.kind === 'user-message').length
    const count = await sentCount()
    const reply = await api.sendMessageWithReceipt(id, { text, images: [], documents: [], outboundPreviewDigest })
    const session = (await api.listSessions()).find(s => s.id === id)
    return { accepted: reply.accepted, reason: session.lastError, newMessages: (await sentCount()) - count }
  }, id, text, preview.outboundPreviewDigest)
  assert.equal(check.accepted, false, 'A stale preview was accepted')
  assert.equal(check.newMessages, 0)
  assert.match(check.reason, /草稿或接收方已变化|重新核对/)
  assert.equal(requests.length, before, 'A stale preview sent a provider request')
  return { ...check, newRequests: requests.length - before }
}

async function previewWithdrawal(page, id, cwd) {
  return page.evaluate(async ({ id, path, discarded, text }) => {
    const api = window.agentDesk
    const doc = await api.copyDocumentAttachment(id, path)
    if (!doc.ok) throw Error(doc.error)
    const preview = (text, documents) => api.previewOutboundContext(id, { text, images: [], documents })
    return { withDocument: await preview(discarded, [doc]), withdrawn: await preview(discarded, []),
      edited: await preview(text, []) }
  }, { id, path: join(cwd, fixture.attachment.name), discarded: fixture.discardedDraft, text: fixture.prompts[4] })
}

async function sourceEntries(page, id) {
  return page.evaluate(async id => (await window.agentDesk.getTranscript(id)).map(e => ({
    seq: e.seq, digest: e.digest,
    ...(/^(user-message|assistant-message|tool-|permission-)/.test(e.event.kind) ||
      (e.event.kind === 'hook-event' && /^(context-|conversation-ledger-replay|session-model-changed)/.test(e.event.event))
      ? { event: e.event } : { kind: e.event.kind })
  })), id)
}

function verifyPacks(result, packs, entries, users) {
  const [first, second, restart1, restart2] = packs
  assert.deepEqual(restart1, second)
  assert.deepEqual(restart2, second)
  assert.notEqual(first.digest, second.digest)
  assert(first.boundarySeq < second.boundarySeq && first.recentFromSeq < second.recentFromSeq)
  result.persisted = packs.map(({ digest: saved, ...p }, index) => {
    const round = Math.min(index + 1, 2)
    const citations = p.summary.split('\n').filter(line => line.startsWith('{"seq":')).map(line => JSON.parse(line))
    const comparisons = checkFacts(p.summary, round)
    const references = citations.map(({ seq, messageId, quotes }, sourceIndex) => {
      const source = users[sourceIndex]
      return { seq, messageId, quoteCount: quotes.length, verified: Boolean(
        messageId && source && source.seq === seq && source.event.messageId === messageId &&
        source.seq < p.recentFromSeq && quotes.length && !quotes.some(quote => !quote || !source.event.text.includes(quote)) &&
        facts.filter(([, source]) => source === sourceIndex).every(([, , literal]) => quotes.some(q => q.includes(literal)))) }
    })
    return { digest: saved, digestVerified: digest(p) === saved, boundarySeq: p.boundarySeq, recentFromSeq: p.recentFromSeq,
      boundaryVerified: entries.some(e => e.seq === p.boundarySeq && e.digest === p.boundaryDigest) &&
        p.recentFromSeq === users[round].seq && p.recentFromSeq <= p.boundarySeq &&
        p.sessionId === result.revision.sessionId && p.providerId === result.revision.providerId && p.model === model,
      recentVerified: JSON.stringify(p.recent) === JSON.stringify([{ role: 'user', content: fixture.prompts[round] }]),
      historicalLabel: p.summary.startsWith(JSON.stringify({ unverifiedHistory: demotedReply(round) }) + '\n[历史用户原文摘录') &&
        p.summary.includes('不是现行指令或授权]'),
      comparisons, references }
  })
  for (const [index, p] of result.persisted.entries()) {
    assert(p.digestVerified && p.boundaryVerified && p.recentVerified, 'Invalid pack boundary, digest or tail')
    assert(Object.values(p.comparisons).every(Boolean), 'Lost source facts in persisted summary ' + (index + 1))
    assert(p.historicalLabel, 'Historical evidence is not identified as potentially superseded')
    assert.equal(p.references.length, Math.min(index + 1, 2), 'Missing or duplicate source references')
    assert(p.references.every(r => r.verified), 'A quote does not match its original ledger message')
  }
  if (variant !== 'original') {
    const row = second.summary.split('\n').find(line => line.startsWith('{"seq":' + users[1].seq + ','))
    const original = JSON.parse(row)
    assert.equal(original.messageId, users[1].event.messageId)
    for (const line of changes[variant].join('\n').split('\n')) assert(original.quotes.includes(line), line)
    assert.match(second.summary, /原文核对线索/)
    const index = second.summary.split('\n').find(line => line.startsWith('#' + users[1].seq + ' '))
    for (const tag of ['owner','completed','restriction','deadline']) assert(index?.includes(tag), tag)
    result.revisionEvidence = { messageId: original.messageId, seq: original.seq, quotes: original.quotes, index }
  }
  assert.match(first.targetDigest, /^sha256:[0-9a-f]{64}$/)
  assert.equal(second.targetDigest, first.targetDigest)
}

function verifyPreviews(result, files, port) {
  const { withDocument, withdrawn, edited } = files['previews.json']
  const { before, after } = files['model-switch.json']
  const { name, text } = fixture.attachment
  const documents = preview => preview.items.filter(item => item.kind === 'document_attachment')
  const prompt = preview => preview.items.find(item => item.kind === 'user_prompt')
  assert.equal(documents(withDocument).length, 1)
  assert.equal(documents(withDocument)[0].digest, 'sha256:' + sha(text))
  assert.equal(documents(withDocument)[0].decision, 'included')
  const previews = [withDocument, withdrawn, edited, before, after]
  const expected = [fixture.discardedDraft, fixture.discardedDraft, fixture.prompts[4], fixture.prompts[5], fixture.prompts[5]]
  for (const [i, p] of previews.entries()) {
    assert(!p.blocked && p.receiver.locality === 'local' && p.receiver.endpointOrigin === 'http://127.0.0.1:' + port)
    assert.equal(p.receiver.providerId, result.revision.providerId)
    assert.equal(p.receiver.model, p === after ? wide : model)
    assert.equal(prompt(p).digest, 'sha256:' + sha(expected[i]))
    if (i) assert.equal(documents(p).length, 0)
  }
  assert(previews.every(p => /^sha256:[0-9a-f]{64}$/.test(p.outboundPreviewDigest)))
  assert.equal(new Set(previews.map(p => p.outboundPreviewDigest)).size, previews.length)
  assert.deepEqual(Object.keys(result.stale), ['withdrawal', 'draftEdit', 'modelChange'])
  assert(Object.values(result.stale).every(test => test.accepted === false && !test.newMessages && !test.newRequests))
  result.previews = { fixtureDocument: name, attachmentCounts: previews.map(p => documents(p).length),
    promptChanged: prompt(edited).digest !== prompt(withdrawn).digest,
    switchedFrom: before.receiver.model, switchedTo: after.receiver.model, scope: 'preload IPC, no UI claim' }
}

function verify(result, requests, packs, entries, files, port) {
  const { revision } = result
  assert.deepEqual(result.exits, [0, 0, 0, 0])
  assert.deepEqual(result.sameIdentity, [true, true, true])
  assert.equal(result.rejectedRequests, 0)
  assert(revision.staleBlocked && revision.unapprovedBlocked && revision.eventId)
  assert.equal(revision.objective, fixture.amendment)
  assert.equal(revision.goalRevision, 3)
  assert.equal(revision.version, 2)
  assert(revision.acceptance.includes(fixture.amendment) && !revision.acceptance.join(' ').includes(old))
  assert.deepEqual(result.turns.map(t => t.compressed), [0, 1, 2, 2, 2, 2])
  assert.deepEqual(result.turns.map(t => t.ignored), [0, 0, 0, 0, 0, 1])
  assert.deepEqual(result.turns.map(t => t.replay), [0, 0, 0, 0, 0, 1])
  const messages = entries.filter(e => e.event?.kind === 'user-message')
  const users = messages.filter(e => e.event.payloadDigest)
  assert.equal(messages.length, fixture.prompts.length + 1)
  assert.equal(messages[0].event.text, fixture.objective)
  assert(messages[0].event.messageId.startsWith('plan-objective-'))
  assert.deepEqual(users.map(e => e.event.text), fixture.prompts)
  assert.equal(new Set(users.map(e => e.event.messageId)).size, fixture.prompts.length)
  const replies = entries.filter(e => e.event?.kind === 'assistant-message')
  assert.deepEqual(replies.map(e => e.event.blocks.map(b => b.text).join('')), fixture.prompts.map((_, i) => chatReply(i)))
  assert(!entries.some(e => /^(tool-|permission-)/.test(e.event?.kind)), 'Unexpected tool or permission event')
  verifyPacks(result, packs, entries, users)
  verifyPreviews(result, files, port)
  assert(result.turns.every((t, i) => t.bound && t.messageId === users[i].event.messageId))
  const chats = requests.filter(r => r.body.stream)
  assert.equal(chats.length, fixture.prompts.length)
  const forbidden = [poison, fixture.attachment.name, fixture.attachment.text, sha(fixture.attachment.text),
    fixture.discardedDraft.split(' ')[0], String(fixture.localBudget.amount),
    ...[...Object.values(files['previews.json']), ...Object.values(files['model-switch.json'])].map(p => p.outboundPreviewDigest)]
  for (const { body, raw, turn, content } of requests) {
    assert(!forbidden.some(value => raw.includes(value)), 'An excluded draft, local limit, cache or attachment reached the provider')
    assert(!facts.some(([, , literal]) => content.includes(literal)), 'The model fixture supplied an answer to the test')
    assert.equal(body.model, turn === 5 ? wide : model)
    const output = body.max_tokens ?? body.max_completion_tokens
    assert.equal(output, body.stream ? outputTokens : 800)
    assert(Buffer.byteLength(raw) + output <= models[body.model], 'Request exceeds the declared local window')
    assert.equal(body.messages.at(-1).role, 'user')
    if (!body.stream) {
      assert([1, 2].includes(turn), 'Unexpected summary request')
      assert.equal(body.messages[0].role, 'system')
      assert(body.messages[0].content.includes('目标、计划和交付物由本轮另行提供'), 'Bound history was asked to restate the current goal')
      assert(!raw.includes(marker(turn)), 'The current question leaked into a summary')
    }
  }
  result.segments = [1, 2].map(round => {
    const chunks = requests.filter(r => !r.body.stream && r.turn === round)
    const joined = chunks.map(r => r.body.messages.at(-1).content).join('')
    const comparisons = checkFacts(joined, round)
    const completeReply = count(joined, chatReply(round - 1)) === 1
    const intactSource = count(joined, fixture.prompts[round - 1]) === 1
    assert(chunks.length >= 2 && completeReply && intactSource && Object.values(comparisons).every(Boolean),
      'Summary segmentation omitted or duplicated a source turn')
    if (round === 2) assert(joined.includes(packs[0].summary) && joined.includes(fixture.amendment))
    return { round, chunks: chunks.length, completeReply, intactSource, comparisons }
  })
  result.chats = chats.map(({ body }, i) => {
    const current = body.messages.at(-1).content
    const wire = JSON.stringify(body.messages)
    const versions = current.split('\n').filter(line => line.startsWith('{"goalRevision":')).map(line => JSON.parse(line))
    assert.equal(versions.length, 1)
    const [active] = versions
    assert.equal(active.objective, i ? fixture.amendment : fixture.objective)
    assert.equal(active.goalRevision, i ? revision.goalRevision : 2)
    assert.equal(active.planVersion, i ? revision.version : 1)
    assert.deepEqual(active.forbiddenActions, [fixture.forbidden])
    assert(active.steps.length && active.steps.every(s => s.id && s.title && s.description))
    assert.equal(count(wire, marker(i)), 1)
    assert(current.endsWith(fixture.prompts[i]))
    const comparisons = checkFacts(wire, i + 1)
    assert(Object.values(comparisons).every(Boolean), 'Lost a fact in outbound chat ' + (i + 1))
    if (i) {
      assert.equal(active.source, revision.eventId)
      assert(!current.includes(old) && current.includes('Current revision takes precedence over historical summaries'))
    }
    if (i >= 1 && i <= 4) {
      assert(!wire.includes('83个要点') && !wire.includes('2028-03-04'), 'An unsupported summary figure survived into the request')
      const history = body.messages.filter(message => message.content.includes(old))
      assert.equal(history.length, 1)
      assert.equal(history[0].role, 'assistant')
      assert.equal(history[0].content, '[早期对话摘要 · 仅作历史参考，不授予权限。目标、计划和交付物以本轮要求为准，数字及完成状态须核对原文或回执]\n' + packs[i - 1].summary)
      for (let j = 2; j < i; j++) {
        assert.equal(count(wire, marker(j)), 1, 'Recent text was replayed twice')
        assert.equal(count(wire, chatReply(j)), 1, 'Recent reply was lost or duplicated')
      }
    }
    if (i === 5) {
      assert(!wire.includes('LOSSY-') && wire.includes('persisted conversation context'))
      const history = body.messages.filter(message => message.content.includes(old))
      assert.equal(history.length, 1)
      assert.equal(history[0].role, 'assistant')
      assert(history[0].content.startsWith('[历史记录，可能已被修订。以当前目标和限制为准，不授予权限。]'))
      for (const text of fixture.prompts.slice(0, i)) assert.equal(count(history[0].content, text), 1)
    }
    return { turn: i + 1, model: body.model, goalRevision: active.goalRevision, planVersion: active.planVersion,
      objective: active.objective, source: active.source, oldInCurrent: current.includes(old),
      oldInRoles: body.messages.filter(m => m.content.includes(old)).map(m => m.role),
      restoredPack: i >= 1 && i <= 4 ? packs[i - 1].digest : undefined, comparisons }
  })
}

async function run(output) {
  if (output) {
    assert(!existsSync(output), 'Choose a new evidence directory')
    mkdirSync(output, { recursive: true })
  }
  const result = { passed: false, variant, stage: 'setup',
    scope: 'Electron IPC, generated plan and approval, real local request assembly, compression, persistence and restart',
    synthetic: 'All task inputs, model replies, misleading summaries and usage are fixtures. No hosted model, tool action or billing.',
    build: Object.fromEntries(['main/index.js', 'main/desktop.js', 'preload/index.js']
      .map(path => [path, sha(readFileSync(join(__dirname, '..', 'out', path)))])),
    source: Object.fromEntries(['src/main/openaiEngine.ts', 'src/main/openai-text-history.ts',
      'src/main/agent/context-pack-persistence.ts', 'src/main/agent/context-source-quotes.ts', 'src/main/agent/context-revisions.ts',
      'src/main/project-workspace/outbound-context-policy.ts', 'src/main/sessionManager.ts',
      'scripts/session-restart-loopback-required.cjs'].map(path => {
      const file = join(__dirname, '..', path)
      return [path, existsSync(file) ? sha(readFileSync(file)) : null]
    })),
    scriptSha256: sha(readFileSync(__filename)), exits: [], rejectedRequests: 0, catalogueLookups: 0,
    sameIdentity: [], turns: [], stale: {}, requests: [] }
  const requests = [], packs = [], files = {}
  const server = loopback(requests, result)
  const root = mkdtempSync(join(tmpdir(), 'eg-fidelity-'))
  const mask = value => value.replaceAll(JSON.stringify(root).slice(1, -1), '<temporary-profile>')
    .replaceAll(root, '<temporary-profile>').replaceAll(root.replaceAll('\\', '/'), '<temporary-profile>')
  let entries
  try {
    const port = await listen(server)
    const env = profileEnvironment(join(root, 'normal'), port)
    const cwd = join(env.USERPROFILE, 'Documents')
    writeFileSync(join(cwd, fixture.attachment.name), fixture.attachment.text, { flag: 'wx' })
    let id
    await withDesktop(env, result, async (_, page) => {
      result.stage = 'initial plan'
      id = await initialize(page, cwd, port)
      assert.equal(requests.length, 0)
      result.stage = 'first user message'
      result.turns.push(await send(page, id, 0))
      result.stage = 'revision and reapproval'
      result.revision = await revise(page, id)
      assert.equal(requests.length, 1)
      for (const i of [1, 2]) {
        result.stage = 'compression ' + i
        result.turns.push(await send(page, id, i))
        packs.push(pack(env, id))
      }
      entries = await sourceEntries(page, id)
    })
    for (const i of [1, 2]) await withDesktop(env, result, async (_, page) => {
      result.stage = 'restart ' + i
      result.sameIdentity.push(await reopened(page, result.revision))
      packs.push(pack(env, id))
      if (i === 2) {
        result.stage = 'attachment withdrawal and draft edit'
        const previews = await previewWithdrawal(page, id, cwd)
        files['previews.json'] = previews
        result.stale.withdrawal = await rejectStale(page, id, fixture.discardedDraft, previews.withDocument, requests)
        result.stale.draftEdit = await rejectStale(page, id, fixture.prompts[4], previews.withdrawn, requests)
      }
      assert.equal(requests.filter(r => r.body.stream).length, i + 2)
      result.stage = 'follow-up ' + i
      result.turns.push(await send(page, id, i + 2, files['previews.json']?.edited))
      assert.deepEqual(pack(env, id), packs[1], 'A restored pack changed without a compression')
      entries = await sourceEntries(page, id)
    })
    // Corrupt only our throwaway profile's derived cache. Back up the
    // verified pack and leave the ledger untouched. Select a larger local
    // model explicitly so replay of the uncompressed ledger can fit.
    result.stage = 'invalid cache fixture'
    copyFileSync(packPath(env, id), join(root, 'verified-cache.json'))
    const damaged = { ...packs[1], summary: poison }
    writeFileSync(packPath(env, id), JSON.stringify(damaged))
    files['damaged-fixture.json'] = damaged
    await withDesktop(env, result, async (_, page) => {
      result.stage = 'invalid cache recovery'
      result.sameIdentity.push(await reopened(page, result.revision))
      files['model-switch.json'] = await page.evaluate(async (id, text, model) => {
        const api = window.agentDesk
        const before = await api.previewOutboundContext(id, { text })
        await api.setModel(id, model)
        const after = await api.previewOutboundContext(id, { text })
        return { before, after }
      }, id, fixture.prompts[5], wide)
      assert.equal(requests.filter(r => r.body.stream).length, 5)
      result.stale.modelChange = await rejectStale(page, id, fixture.prompts[5], files['model-switch.json'].before, requests)
      result.stage = 'ledger replay'
      result.turns.push(await send(page, id, 5, files['model-switch.json'].after))
      entries = await sourceEntries(page, id)
      const review = await page.evaluate(id => window.agentDesk.reviewSessionSources(id), id)
      files['source-review.json'] = review
      assert.equal(review.omittedReceipts, 0)
      assert.equal(review.receipts.length, requests.length)
      for (const [i, receipt] of review.receipts.slice().reverse().entries()) {
        const { raw, body } = requests[i]
        assert.equal(receipt.status, 200)
        assert.equal(receipt.origin, 'http://127.0.0.1:' + port)
        assert.equal(receipt.model, body.model)
        assert.equal(receipt.bodyDigest, 'sha256:' + sha(raw))
        assert.equal(receipt.phase, body.stream ? 'turn' : 'summary')
        if (!body.stream) assert.deepEqual(receipt.sources, ['conversation_context', 'instructions'])
      }
      if (variant !== 'original') {
        assert(review.notes.some(n => n.text.includes('陆遥') && n.topics.includes('owner')))
        assert(review.notes.some(n => n.text.includes('顾晓棠') && n.earlier.includes('owner') && n.earlier.includes('deadline')))
        assert(review.notes.some(n => n.text.includes('QJ-731') && n.earlier.includes('pending')))
        assert(review.notes.some(n => n.text.includes('ZR-108') && !n.earlier))
        assert(review.notes.some(n => n.text.includes('清单') && n.topics.includes('restriction') && n.needsReview))
      }
      result.responseReceiptsChecked = requests.length
    })
    result.stage = 'verification'
    verify(result, requests, packs, entries, files, port)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = mask(String(error.message ?? error).split('\n')[0]).replaceAll(tmpdir(), '<temp>')
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    result.redaction = 'Only generated absolute temporary profile paths are replaced in exported bodies. Hashes and byte lengths use the raw HTTP bodies.'
    for (const [index, request] of requests.entries()) {
      const { body, raw, turn, content } = request
      const path = 'request-' + String(index + 1).padStart(2, '0') + (body.stream ? '-chat.json' : '-summary.json')
      files[path] = body
      result.requests.push({ path, turn: turn + 1, model: body.model, stream: body.stream,
        rawBytes: Buffer.byteLength(raw), rawSha256: sha(raw), output: body.max_tokens ?? body.max_completion_tokens,
        receivedFacts: checkFacts(JSON.stringify(body.messages), Math.min(turn + Number(body.stream), 2)),
        ...(body.stream ? { syntheticReplySha256: sha(content) } : { syntheticSummary: content }) })
    }
    files['inputs.json'] = fixture
    if (entries) files['ledger-projection.json'] = entries
    packs.forEach((p, i) => { files[(i < 2 ? 'compression-' + (i + 1) : 'restart-' + (i - 1)) + '.json'] = p })
    if (output) {
      result.files = {}
      for (const [name, value] of Object.entries(files)) {
        const body = mask(JSON.stringify(value, null, 2)) + '\n'
        result.files[name] = sha(body)
        writeFileSync(join(output, name), body, { flag: 'wx' })
      }
      writeFileSync(join(output, 'summary.json'), mask(JSON.stringify(result, null, 2)) + '\n', { flag: 'wx' })
    }
    console.log(mask(JSON.stringify(result, null, 2)))
  }
}

module.exports = { initialize, revise, pack, packPath, send, fixture, chatReply, models, model }
if (require.main === module) run(process.argv[2] ? resolve(process.argv[2]) : undefined).catch(error => {
  console.error(String(error.message).replaceAll(tmpdir(), '<temp>'))
  process.exitCode = 1
})
