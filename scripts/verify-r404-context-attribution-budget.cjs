'use strict'
// Additional stress controls: rich optional citations must not cause an
// otherwise sendable request to fail, nor make prior mandatory quotes disappear.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const fixture = require('./lib/r404-context-recovery.cjs')('attribution-budget')
const checkBefore = require('./lib/r404-context-attribution-before.cjs')({ engine: true })
const { OpenAIEngine } = require('../src/main/openaiEngine')
const { restoreContextPack } = require('../src/main/agent/context-pack-persistence')
const { commitProviderProfileStore } = require('../src/main/providers')
const { measureNativeRequest, assertNativeRequestContext } = require('../src/main/model/native-request-cost')
const { summaryMessage } = require('../src/main/openai-text-history')
const { historyQuoteSuffix, quoteLines } = require('../src/main/agent/context-source-quotes')
const { root } = fixture
const provider = 'offline-manual'
const limit = 12288
const prior = 'Never distribute the original inspection forms.'
const current = 'The project budget changed to EUR 617.'
const before = process.argv.includes('--before')
const examples = [
  ['single manual', 1, 340, false],
  ['eight manuals', 8, 40, false],
  ['individual clauses', 148, 1, false],
  ['multibyte output', 96, 1, false, '资料依原文核查。'.repeat(48)],
  ['mandatory restrictions', 1, 340, true]
]
const results = []
async function run(name, documents, clauses, mandatory, summary = 'Local summary.') {
  const id = 'manual-' + results.length
  const row = { name, documents, clauses, mandatory, sent: 0, summaries: 0, max: 0, actions: 0, ok: false }
  results.push(row)
  const events = []
  const engine = new OpenAIEngine({ id, sdkSessionId: id, providerId: provider, model: provider, engine: 'openai',
    title: name, cwd: root, status: 'idle', createdAt: 100, taskStrategy: 'execute', permissionMode: 'default',
    routingScope: 'fixed', costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 },
  event => events.push(event))
  const emit = e => engine.emitSyntheticEvent(e)
  emit({ kind: 'init', sdkSessionId: id, model: provider })
  engine.systemMessage = () => ({ role: 'system', content: 'Synthetic manual.' })
  engine.nativeToolRuntime.executeToolWithPermission = async () => { row.actions++; throw Error('Tools forbidden') }
  let payload
  engine.modelAttempts.fetch = async ({ init, consume }) => {
    const body = JSON.parse(init.body)
    row.max = Math.max(row.max, measureNativeRequest(body, true).total)
    assertNativeRequestContext(body, limit)
    if (!body.stream) {
      row.summaries++
      return consume(new Response(JSON.stringify({ choices: [{ finish_reason: 'stop',
        message: { role: 'assistant', content: summary } }] })), () => {})
    }
    row.sent++
    payload = init.body
    const response = { choices: [{ delta: { content: 'Noted.' }, finish_reason: 'stop' }] }
    return consume(new Response('data: ' + JSON.stringify(response) + '\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } }), () => {})
  }
  const seed = (messageId, text) => {
    emit({ kind: 'user-message', messageId, text })
    emit({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'Noted.' }] })
    emit({ kind: 'turn-result', messageId, isError: false, subtype: 'success' })
    engine.chatHistory.push({ role: 'user', content: text }, { role: 'assistant', content: 'Noted.' })
  }
  const inputs = new Map()
  for (let i = 0; i < documents; i++) {
    const lines = Array.from({ length: clauses }, (_, j) => {
      const n = i * clauses + j + 1
      return mandatory ? 'Never circulate the archive reference sheet number ' + n + '.'
        : 'The studio manual, section ' + n + ', specifies a brass fitting.'
    })
    if (!i) lines.unshift(prior)
    if (i === documents - 1) lines.push(current)
    const key = 'manual-' + i
    inputs.set(key, lines)
    seed(key, lines.join('\n'))
  }
  seed('pressure', 'f'.repeat(16000))
  assert.equal(engine.send({ text: 'Acknowledge in chat only. No tools.', messageId: 'next', images: [], documents: [] }), true)
  await engine.activeTurn
  const turn = events.findLast(e => e.kind === 'turn-result')
  row.outcome = turn.subtype
  const pack = restoreContextPack(root, id)
  assert.equal(row.actions, 0)
  if (mandatory) {
    assert.ok(turn.isError && turn.subtype === 'routing-blocked' && turn.contextOverflow?.source === 'history')
    assert.equal(row.summaries + row.sent, 0)
    assert.equal(pack, undefined)
  } else {
    assert.equal(turn.isError, false, turn.resultText)
    assert.ok(row.summaries > 0 && row.sent === 1 && row.max <= limit)
    const rows = quoteLines([summaryMessage(pack.summary)]).map(line => JSON.parse(line))
    for (const value of [prior, current]) {
      assert.equal(payload.split(value).length, 2)
      assert.equal(rows.flatMap(r => r.quotes).filter(q => q === value).length, 1)
    }
    for (const r of rows) for (const text of r.quotes) assert.ok(inputs.get(r.messageId)?.includes(text))
    row.citations = rows.flatMap(r => r.quotes).length - 2
    if (!before && documents > 1) assert.ok(row.citations > 0 && row.citations < documents * clauses)
    const history = engine.transcript.readAll().filter(entry => entry.seq < pack.recentFromSeq)
    const repeated = historyQuoteSuffix(history, [summaryMessage(pack.summary)])
    assert.deepEqual(quoteLines([summaryMessage(repeated)]), rows.map(r => JSON.stringify(r)))
  }
  row.ok = true
}
async function main() {
  commitProviderProfileStore([{ id: provider, name: provider, engine: 'openai', openaiProtocol: 'chat',
    authMode: 'none', encryptedToken: '', baseUrl: 'http://127.0.0.1:1/v1', createdAt: 1, models: [provider],
    advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 900 }, modelProfiles: [{ model: provider, contextWindow: limit }] } }])
  for (const example of examples) {
    try { await run(...example) } catch (e) { results.at(-1).error = String(e.message).slice(0, 240) }
  }
  const failed = results.filter(r => !r.ok).map(r => r.name)
  const result = { suite: 'r404-context-attribution-budget', root, revision: before ? '4ab4637' : 'worktree',
    passed: results.length - failed.length, total: results.length, failed, network: fixture.network(), results }
  fs.writeFileSync(join(root, 'results.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
  console.log(JSON.stringify(result, null, 2))
  fixture.verify()
  checkBefore()
  if (results.length !== 5 || failed.length) process.exitCode = 1
}
const watchdog = setTimeout(() => { throw Error('Archive budget did not finish') }, 120000)
main().catch(e => { console.error(e); process.exitCode = 1 }).finally(() => clearTimeout(watchdog))
