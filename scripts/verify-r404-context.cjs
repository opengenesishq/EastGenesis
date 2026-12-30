'use strict'

// node scripts/verify-r404-context.cjs
// Only a disposable profile and synthetic records. Importing the npm Electron
// shim can initiate a download, so replace it before loading any engine code.
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { Module } = require('node:module')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
require('tsx/cjs')

const temp = resolve(tmpdir())
const root = mkdtempSync(join(temp, 'eg-r404-context-'))
Object.assign(process.env, {
  HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
  CAOGEN_TEMPORARY_PROFILE_ID: 'context-test', ELECTRON_OVERRIDE_DIST_PATH: root
})
delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
globalThis.fetch = async () => { throw new Error('Network disabled in context checks') }
writeFileSync(join(root, 'caogen.md'), 'Synthetic project only.')
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => root, isPackaged: false } }
  return load.call(this, name, ...args)
}
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { NativeContextOverflowError, assertNativeRequestContext, measureNativeRequest } = require('../src/main/model/native-request-cost.ts')
const { summaryMessage, packHistorySummary, projectedSummaryHistory } = require('../src/main/openai-text-history.ts')
const { historyQuoteSuffix, sourceSentences, quoteLines } = require('../src/main/agent/context-source-quotes.ts')
const { pendingChoice, choiceToolScope, allowedByChoice } = require('../src/main/agent/context-choice-state.ts')
const { localDecisionReview } = require('../src/main/agent/context-decision.ts')
const { restoreContextPack } = require('../src/main/agent/context-pack-persistence.ts')
const { chatContextChecks } = require('./chat-context-recovery-required.ts')
const { contextOverflowChecks } = require('./context-overflow-required.ts')

const conflict = 'The orders conflict. Ellie approved 21 books. Colin approved 42 books. Wait for my decision.'
const baseUrl = 'https://offline.invalid'
const windowTokens = 16_384
const output = 1200
const limit = { windowTokens, declared: true }
const auth = {
  baseUrl, headers: {}, provider: {
    baseUrl, id: 'offline', advancedConfig: {
      modelProfiles: [{ model: 'probe', contextWindow: windowTokens }],
      runtime: { maxOutputTokens: output, parallelToolCalls: true }
    }
  }
}
const user = content => ({ role: 'user', content })
const topics = sentence => sourceSentences(sentence).flatMap(row => row.topics)
const checks = []
const stats = []

// Use the actual compiler, adapters, stream parser and sealed ledger. The two
// existing suites below also exercise the real variable-length system prompt.
function scenario(id, resume = false) {
  const meta = {
    id, model: 'probe', engine: 'openai', providerId: 'offline', title: id, cwd: root,
    status: 'idle', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default',
    costUsd: 0, createdAt: 1, contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  }
  const events = [], chats = [], summaries = []
  const engine = new OpenAIEngine(meta, event => events.push(event), resume ? id : undefined)
  if (!resume) engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model: meta.model })
  const controller = new AbortController()
  engine.abort = controller
  engine.systemMessage = () => ({ role: 'system', content: 'fixed' })
  engine.executeToolWithPermission = async () => { throw new Error('Unexpected tool execution') }
  const test = { engine, events, chats, summaries, seed, send, start, summary: 'Synthetic.', finish: 'stop' }
  function seed(text) {
    engine.emitSyntheticEvent({ kind: 'user-message', messageId: 'm' + events.length, text })
    engine.emitSyntheticEvent({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'REPLY' }] })
    engine.chatHistory.push(user(text), { role: 'assistant', content: 'REPLY' })
  }
  function start(text) {
    const messageId = 'm' + events.length
    engine.nativeToolRuntime.beginFileTurn(text, () => engine.transcript.readAll())
    engine.emitSyntheticEvent({ kind: 'user-message', messageId, text,
      ...(engine.nativeToolRuntime.needsUserChoice() ? { localOnly: true } : {}) })
    return messageId
  }
  async function send(text) {
    const messageId = start(text)
    assert.equal(engine.nativeToolRuntime.needsUserChoice(), false)
    await engine.runChatCompletion({ text, messageId, images: [], documents: [] }, controller, auth)
  }
  engine.fetchWithRetry = async (_url, init, _signal, _config, consume) => {
    const body = JSON.parse(init.body)
    assertNativeRequestContext(body, windowTokens)
    if (!body.tools) assert.equal(body.parallel_tool_calls, undefined)
    if (!body.stream) {
      assert.equal(body.tools, undefined)
      assert.equal(body.max_tokens, 800)
      summaries.push(body)
      return consume(new Response(JSON.stringify({ choices: [{ message: { content: test.summary } }] })))
    }
    assert.equal(body.max_tokens, output)
    chats.push(body)
    const chunk = { choices: [{ delta: { content: test.finish === 'length' ? '{"incomplete":"' : 'RESPONSE' }, finish_reason: test.finish }] }
    const stream = 'data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n'
    return consume(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
  }
  return test
}

function sourceChecks() {
  const scope = text => choiceToolScope(text, pendingChoice(text, () => [conflict], undefined, true))
  const safe = [
    'Please remember this update. Respond with a JSON object without using any tools.',
    'Save is a boolean indicating whether a local save is allowed. Answer without tools.',
    'Note that latest update. Return plain text, no preamble or tools.',
    '只回复收到。请勿使用任何工具。'
  ]
  for (const text of safe) {
    assert.equal(pendingChoice(text, () => [conflict]), false, text)
    assert.equal(scope(text), 'none', text)
    for (const action of ['Read later. Send now.', 'Write it.', 'Upload records.', '请立即提交。', '保存到文件。']) {
      assert.equal(scope(text + ' ' + action), 'review', text + action)
    }
  }
  for (const text of ['Answer without tools?', 'The host can reply without tools.', 'Explain how to respond without tools.',
    'Please translate "Answer without tools."', 'Return without any office tools.', '只解释“不要使用工具”。']) {
    assert.equal(choiceToolScope(text, false), undefined, text)
  }
  checks.push('explicit tool bans, real actions, questions and reported scope')

  for (const text of ['Case AZ-771 is no longer approved.', '此单不再视为已完成。']) {
    assert(topics(text).includes('revoked'), text)
    assert(!topics(text).includes('completed'), text)
  }
  for (const text of ['The shipment isn’t signed off.', 'The permit was not signed off.', '巡检记录并未办结。']) {
    assert.deepEqual(sourceSentences(text).map(s => s.text), [text])
    assert(!topics(text).includes('completed'), text)
  }
  for (const text of ['If the invoice is reopened, pause.', '如果发票已核对，请等待。', 'The shipment wasn’t reopened.',
    '不要重新打开已经办结的事项。', 'Is the issue no longer approved?', 'If the order is signed off, continue.']) {
    assert(!topics(text).some(t => ['completed', 'reinstated', 'revoked'].includes(t)), text)
  }
  for (const text of ['单据 DZ-671 核对完成。', 'Cases OP-61 and Q-48 were closed.']) assert(topics(text).includes('completed'), text)
  for (const text of ['The dry run takes 2.75 hours.', '取样用时为 92 秒。', 'Owen succeeds Mina as team lead.']) {
    assert.deepEqual(sourceSentences(text).map(s => s.text), [text])
  }
  for (const text of ['假如试验耗时 92 秒。', 'If the parcel takes 82 days.', 'Token refresh takes 19 seconds.']) {
    assert.deepEqual(sourceSentences(text), [], text)
  }
  checks.push('status negation, corrections, handoff and literal duration units')

  const oldLine = 'This record was reopened.'
  const unseen = 'The journey takes 5.5 hours.'
  const text = oldLine + ' ' + unseen
  const record = { seq: 9, event: { kind: 'user-message', messageId: 'prior', text } }
  const fresh = historyQuoteSuffix([record], [user(text)])
  assert(fresh.includes(oldLine) && fresh.includes(unseen))
  const prior = fresh.slice(0, fresh.indexOf('{"seq":')) + JSON.stringify({ seq: 9, messageId: 'prior', quotes: [oldLine] })
  assert.equal(historyQuoteSuffix([record], [summaryMessage(prior)]), prior)
  assert.equal(historyQuoteSuffix([record], [summaryMessage(prior.replace('reopened', 'closed'))]), '')
  assert.equal(historyQuoteSuffix([record], [user('Unrelated selected turn.')]), '')
  checks.push('revalidate an earlier bounded quote without importing unselected evidence')

  const contradictory = [
    ['抽查单仍待核对。未完成事项：无，所有事项均已核对。', '仍待核对', '所有事项均已核对'],
    ['A claim remains outstanding. All items have been completed.', 'remains outstanding', 'All items have been completed'],
    ['双方意见仍不一致。未决分歧：无。', '意见仍不一致', '未决分歧：无']
  ]
  for (const [generated, keep, disputed] of contradictory) {
    const saved = summaryMessage(packHistorySummary(generated, fresh))
    const [view] = projectedSummaryHistory([saved])
    assert(view.content.includes(keep) && !view.content.includes(disputed))
    assert(saved.content.includes(disputed))
    assert.deepEqual(quoteLines([view]), quoteLines([saved]))
    assert(Buffer.byteLength(JSON.stringify(view)) <= Buffer.byteLength(JSON.stringify(saved)))
    assert.deepEqual(projectedSummaryHistory([view]), [view])
    const legacy = summaryMessage(generated)
    assert.deepEqual(projectedSummaryHistory([legacy, user(generated)]), [legacy, user(generated)])
  }
  for (const generated of ['All issues are resolved.', 'The order remains open. All requests from another project are complete.',
    '报告仍待核对。不要说“所有事项均已完成”。', '报告仍待核对。\n~~~text\n无待办事项。\n~~~']) {
    const original = [summaryMessage(packHistorySummary(generated, fresh))]
    assert.deepEqual(projectedSummaryHistory(original), original)
  }
  checks.push('only the generated projection can downgrade an internally contradictory blanket claim')
}

async function budgetChecks() {
  const seed = conflict + '\n' + 'Budget limit $558.\n'.repeat(38) + 'Z'.repeat(10_000)
  for (const size of [12_000, 12_300, 13_200, 17_000]) {
    const s = scenario('scoped-' + size)
    s.seed(seed)
    s.summary = 's'.repeat(470)
    const current = 'read_file\n' + 'a'.repeat(size)
    if (size >= 13_200) {
      await assert.rejects(s.send(current), e => e instanceof NativeContextOverflowError &&
        e.source === (size > windowTokens ? 'message' : 'history'))
      assert.equal(s.chats.length + s.summaries.length, 0)
      assert.equal(restoreContextPack(root, s.engine.meta.id), undefined)
      assert.deepEqual(s.engine.chatHistory.map(m => m.role), ['user', 'assistant'])
      stats.push({ size, blockedBeforeTransport: true })
      continue
    }
    await s.send(current)
    assert.equal(s.chats.length, 1)
    assert.equal(s.summaries.length, 1)
    const wire = s.chats[0]
    const offered = (wire.tools ?? []).map(t => t.function.name)
    assert(offered.every(name => allowedByChoice('inspect', name)))
    if (size === 12_000) assert(offered.includes('read_file') && offered.length < 7)
    else assert.deepEqual(offered, [])
    assert.throws(() => s.engine.nativeToolRuntime.checkChoiceBatch([{ name: 'read_file' }, { name: 'write_file' }]))
    assert.equal(wire.messages.at(-1).content, current)
    assert.equal(wire.messages[1].role, 'assistant')
    assert.equal(wire.messages[1].content.split('Budget limit $558.').length - 1, 38)
    assert(!s.summaries[0].messages[1].content.includes(current))
    stats.push({ size, offered, ...measureNativeRequest(wire, true) })
  }
  checks.push('an inspection-only catalogue cannot evict quoted history, the active turn or the reply allowance')

  const edge = scenario('framing')
  edge.seed(conflict)
  edge.start('Read.')
  const request = n => edge.engine.prepareChatRequest(auth, edge.engine.systemMessage(), [
    summaryMessage(packHistorySummary('proof', '')), user('read_file\n' + 'a'.repeat(n))
  ], limit, { packed: true })
  const base = request(0)
  assert.equal(base.tools.length, 7)
  for (let delta = -1; delta <= 64; delta++) {
    const prepared = request(windowTokens - base.size.total + delta)
    assertNativeRequestContext(prepared.body, windowTokens)
    assert.equal(prepared.size.output, output)
    assert.equal(prepared.tools.length === base.tools.length, delta <= 0)
    assert(prepared.tools.every(tool => allowedByChoice('inspect', tool.function.name)))
    if (delta === 0) assert.equal(prepared.size.total, windowTokens)
  }
  checks.push('adapter overhead at the exact window and 1–64 bytes over it')

  for (const size of [11_200, 12_500, 13_000]) {
    const s = scenario('boundary-' + size)
    const recent = 'The owner is Dana.\n' + 'a'.repeat(size)
    s.seed('The owner is Jin.\n'.repeat(80) + 'z'.repeat(16_400))
    s.seed(recent)
    s.summary = 's'.repeat(300)
    await s.send('No tools.')
    const wire = s.chats[0]
    assert.equal(s.chats.length, 1)
    assert.equal(wire.tools, undefined)
    assert.equal(wire.messages.at(-1).content, 'No tools.')
    assert.equal(wire.messages.length, size === 11_200 ? 5 : 3)
    const packed = restoreContextPack(root, s.engine.meta.id)
    assert.equal(packed.sourceMessageCount, size === 11_200 ? 2 : 4)
    assert.equal(packed.summary.split('The owner is Jin.').length - 1, 80)
    const parts = s.summaries.map(p => p.messages[1].content).join('')
    assert(!parts.includes('No tools.'))
    assert.equal(parts.includes(recent), size !== 11_200)
    assert.equal(wire.messages.filter(m => m.content.includes('The owner is Dana.')).length, 1)
    stats.push({ size, compressedMessages: packed.sourceMessageCount, ...measureNativeRequest(wire, true) })
  }
  checks.push('choose a complete boundary using the escaped quote envelope before sending a summary')
}

async function continuationChecks() {
  const s = scenario('paired')
  s.seed('The deadline is next Monday.\n' + 'z'.repeat(17_000))
  const current = 'Inspect CURRENT_ONLY.'
  s.start(current)
  const active = [user(current), {
    role: 'assistant', content: '', tool_calls: [{ id: 'call-a', type: 'function', function: { name: 'read_file', arguments: '{}' } }]
  }, { role: 'tool', tool_call_id: 'call-a', content: 'TOOL_RESULT_ONLY' }]
  s.engine.chatHistory.push(...active)
  const system = s.engine.systemMessage()
  const wire = s.engine.prepareChatRequest(auth, system, s.engine.chatHistory, limit)
  await s.engine.compressHistoryIfNeeded(auth, system, wire.size, limit)
  assert(s.summaries.length > 0)
  assert(!/CURRENT_ONLY|call-a|TOOL_RESULT_ONLY/.test(JSON.stringify(s.summaries)))
  assert.deepEqual(s.engine.chatHistory.slice(1), active)
  assert.equal(s.engine.chatHistory.at(-1), active.at(-1))
  const body = JSON.parse(s.engine.prepareChatRequest(auth, system, s.engine.chatHistory, limit, { packed: true }).body)
  assert.deepEqual(body.messages.slice(-3), active)
  assertNativeRequestContext(body, windowTokens)
  checks.push('never detach or summarize the active user, tool call and tool result')

  const first = scenario('field-handoff')
  first.seed(conflict + '\n' + 'b'.repeat(20_000))
  first.summary = 'The order remains pending. All items are complete.'
  await first.send('Current JSON. archived for the completed order ID. live for the pending order ID. No tools.')
  assert.equal(first.chats.length, 1)
  const sent = first.chats[0].messages
  assert(sent[0].content.includes('ID fields'))
  assert(!JSON.stringify(first.summaries).includes('ID fields'))
  assert(sent[1].content.includes('remains pending') && !sent[1].content.includes('All items are complete'))
  assert(restoreContextPack(root, 'field-handoff').summary.includes('All items are complete.'))
  first.engine.finishTurn(false)
  const restart = scenario('field-handoff', true)
  const question = 'Only save the order if decided. Otherwise ask me to choose.'
  const messageId = restart.start(question)
  assert(restart.engine.nativeToolRuntime.needsUserChoice())
  const answer = localDecisionReview(restart.engine.transcript.readAll(), messageId, question)
  assert.equal(answer.refs.length, 1)
  assert(answer.text.includes('Ellie approved 21 books.') && answer.text.includes('Colin approved 42 books.'))
  await restart.engine.runResponse({ text: question, messageId, images: [], documents: [] }, restart.engine.abort)
  assert(restart.events.some(e => e.event === 'decision-pending-local' && e.detail === '#' + answer.refs[0]))
  assert(restart.events.some(e => e.kind === 'assistant-message' && e.localOnly && e.blocks[0].text === answer.text))
  assert.equal(restart.chats.length + restart.summaries.length, 0)
  checks.push('first-pack field guidance, persisted original and local unresolved decision after reopening')

  const short = scenario('truncated')
  short.finish = 'length'
  await assert.rejects(short.send('Return JSON. No tools.'), /输出达到长度上限/)
  assert.equal(short.chats.length, 1)
  assert.equal(short.chats[0].max_tokens, output)
  assert.deepEqual(short.engine.chatHistory, [])
  checks.push('truncated output stays a failure without raising the ceiling, resending or inventing fields')
}

async function main() {
  sourceChecks()
  await budgetChecks()
  await continuationChecks()
  const chat = await chatContextChecks(root)
  const overflow = await contextOverflowChecks(root)
  console.log(JSON.stringify({
    suite: 'r404-context', environment: 'Node, synthetic transport, isolated profile',
    checks, stats, inherited: { chat: chat.checks.length, overflow: overflow.length }
  }, null, 2))
}

main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
  Module._load = load
  if (dirname(root) === temp && basename(root).startsWith('eg-r404-context-')) rmSync(root, { recursive: true, force: true })
})
