'use strict'
// Each pass runs in a separate Node process. No desktop or loopback server.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const { join } = require('node:path')
const before = process.argv.includes('--before')
const phase = process.env.R404_CONTEXT_RECOVERY_PHASE
const fixture = require('./lib/r404-context-recovery.cjs')('recovery', {
  before: before && !!phase, root: phase ? process.env.R404_CONTEXT_RECOVERY_ROOT : undefined
})
const { root } = fixture
const digest = value => createHash('sha256').update(value).digest('hex')
const parse = file => JSON.parse(fs.readFileSync(join(root, file), 'utf8'))
const save = (file, data) => fs.writeFileSync(join(root, file), JSON.stringify(data, null, 2), { flag: 'wx' })
const expectations = {
  empty: '未返回摘要正文', malformed: '响应格式无效', mid: '未返回摘要正文', truncated: '摘要未完整生成',
  refused: '摘要未完整生成', disconnected: '响应体未读完', http: '服务返回错误',
  oversize: '压缩后仍超出容量', cancelled: null, merge: '未返回摘要正文',
  explicitNull: '摘要未完整生成', functionCall: '摘要未完整生成', toolCalls: '摘要未完整生成',
  roleUser: '响应格式无效', roleSystem: '响应格式无效', roleTool: '响应格式无效',
  refusal: '摘要未完整生成'
}
const marker = 'UNTRUSTED_SUMMARY_BODY'
const active = 'NOT_A_SUMMARY_SOURCE'
const manual = 'MANUAL_FOLLOWUP'
const seen = '禁止外发未核对的蓝联。'
const concealed = '金额更正为 813 元。'
const previous = 'The estimate is USD 173.40.'
const corrected = 'The estimate changed to USD 558.92.'
const dispute = '有分歧。许提议 12 箱。邓提议 28 箱。必须等我决定后才可写入。'
const recipient = 'offline-errors'
const windowTokens = 8192, maxOutputTokens = 1000
const user = content => ({ role: 'user', content })
const assistant = content => ({ role: 'assistant', content })
const occurrences = (text, part) => text.split(part).length - 1

function run() {
  const phases = ['fail', 'reopen', 'compact', 'verify']
  const rows = []
  for (const name of phases) {
    const child = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], {
      env: { ...process.env, R404_CONTEXT_RECOVERY_PHASE: name, R404_CONTEXT_RECOVERY_ROOT: root },
      windowsHide: true, timeout: 90000, encoding: 'utf8'
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, child.stderr.slice(0, 700))
    const data = parse(name + '.json')
    assert.equal(data.network, 0)
    assert.equal(data.phase, name)
    rows.push(data)
  }
  assert.deepEqual(rows.map(row => row.checks.length), [22, 17, 4, 11])
  const checks = rows.flatMap(row => row.checks)
  const failed = checks.filter(row => !row.ok)
  const result = { suite: 'context-recovery-faults', root, revision: rows[0].revision, processes: rows.length,
    attempts: rows.reduce((total, row) => total + row.wires.length, 0),
    maxMeasured: Math.max(...rows.flatMap(row => row.wires.map(wire => wire.total))), windowTokens,
    passed: checks.length - failed.length, total: checks.length, failed, network: fixture.network() }
  assert.ok(result.maxMeasured > 0 && result.maxMeasured <= windowTokens)
  assert.ok(rows.every(row => row.revision === result.revision))
  save('results.json', result)
  console.log(JSON.stringify(result, null, 2))
  fixture.verify()
  if (failed.length) process.exitCode = 1
}

async function child() {
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { measureNativeRequest, assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { historyQuoteSuffix, quoteLines } = require('../src/main/agent/context-source-quotes')
  const { historyFromContextPack, projectRetainedTurns, summaryMessage, packHistorySummary } = require('../src/main/openai-text-history')
  const { buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay')
  const { contextPackPath, restoreContextPack } = require('../src/main/agent/context-pack-persistence')
  const { commitProviderProfileStore, getProvider } = require('../src/main/providers')
  const checks = [], wires = []
  const check = async (name, operation) => {
    try { await operation(); checks.push({ name, ok: true }) }
    catch (e) {
      checks.push({ name, ok: false, error: String(e.message).slice(0, 185),
        at: e.stack.split('\n').find(s => s.includes(__filename))?.trim() })
    }
  }
  const provider = { id: recipient, name: recipient, engine: 'openai', openaiProtocol: 'chat',
    authMode: 'none', encryptedToken: '', baseUrl: 'http://127.0.0.1:1/v1', createdAt: 10, models: [recipient],
    advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens }, modelProfiles: [{ model: recipient, contextWindow: windowTokens }] } }
  if (phase === 'fail') {
    commitProviderProfileStore([provider])
    save('recipient.json', getProvider(recipient).connectionIdentity)
  } else assert.deepEqual(getProvider(recipient).connectionIdentity, parse('recipient.json'))
  const pack = id => restoreContextPack(root, id)
  const hash = id => digest(fs.readFileSync(contextPackPath(root, id)))
  const lines = id => quoteLines([summaryMessage(pack(id).summary)]).map(line => JSON.parse(line))
  const identifier = mode => 'case-' + mode
  const make = (id, resume = false) => {
    const events = [], chats = [], summaries = [], violations = []
    const meta = { id, sdkSessionId: id, providerId: recipient, engine: 'openai', model: recipient, cwd: root,
      status: 'idle', title: id, createdAt: 11, routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default',
      costUsd: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
    const engine = new OpenAIEngine(meta, e => events.push(e), resume ? id : undefined)
    const emit = e => engine.emitSyntheticEvent(e)
    if (!resume) emit({ kind: 'init', sdkSessionId: id, model: recipient })
    engine.systemMessage = () => ({ role: 'system', content: 'Synthetic context fixture.' })
    engine.nativeToolRuntime.executeToolWithPermission = async () => { violations.push('tool execution'); throw Error('Tool forbidden') }
    const t = { engine, events, chats, summaries, emit, seed, send, violations, fault: '', segments: 0, injections: 0 }
    function seed(text, suffix, answer = 'Observed') {
      emit({ kind: 'user-message', text, messageId: id + '-' + suffix })
      emit({ kind: 'assistant-message', blocks: [{ type: 'text', text: answer }] })
      emit({ kind: 'turn-result', isError: false, subtype: 'success' })
      engine.chatHistory.push(user(text), assistant(answer))
    }
    async function send(text, suffix) {
      const from = events.length
      assert.equal(engine.send({ text, messageId: id + '-' + suffix, images: [], documents: [] }), true, meta.lastError)
      await engine.activeTurn
      const current = events.slice(from)
      const turns = current.filter(event => event.kind === 'turn-result')
      assert.equal(turns.length, 1)
      assert.equal(current.some(e => ['tool-start', 'permission-request'].includes(e.kind)), false)
      assert.deepEqual(violations, [])
      return { turn: turns[0], current }
    }
    engine.modelAttempts.fetch = async ({ init, consume }) => {
      const req = JSON.parse(init.body), summary = !req.stream
      const size = measureNativeRequest(req, true)
      wires.push({ id, summary, total: size.total })
      if (size.total > windowTokens) violations.push('request over context limit')
      assertNativeRequestContext(req, windowTokens)
      if (!summary) {
        chats.push(req)
        const event = { choices: [{ delta: { content: 'A local reply' }, finish_reason: 'stop' }] }
        return consume(new Response('data: ' + JSON.stringify(event) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } }), () => {})
      }
      if (req.tools?.length || req.max_tokens !== 800 || init.body.includes(active) || init.body.includes(manual)) {
        violations.push('invalid summary envelope')
      }
      const input = req.messages.at(-1).content
      summaries.push(input)
      const mode = t.fault
      const part = ++t.segments
      const answer = (content, finish_reason = 'stop', extra = {}) => new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content, ...extra }, finish_reason }],
        usage: { prompt_tokens: 35, completion_tokens: 12, total_tokens: 47 }
      }))
      const fault = mode === 'mid' ? part === 2 : mode === 'merge' ? input.includes('MERGE-PART-') : !!mode
      if (fault) t.injections++
      let response
      if (!fault) response = answer(mode === 'merge' ? 'MERGE-PART-' + part + 'p'.repeat(1970) : 'Brief ' + part)
      else switch (mode) {
        case 'empty': case 'mid': case 'merge': response = answer('  ', 'stop', { reasoning_content: marker }); break
        case 'malformed': response = new Response('{"private":"' + marker + '","choices":['); break
        case 'http': response = new Response(JSON.stringify({ error: { message: marker } }), { status: 400 }); break
        case 'truncated': response = answer(marker, 'length'); break
        case 'refused': response = answer(marker, 'content_filter'); break
        case 'refusal': response = answer(marker, 'stop', { refusal: 'declined' }); break
        case 'disconnected': response = new Response(new ReadableStream({ start(c) { c.error(Error(marker)) } })); break
        case 'cancelled': engine.abort.abort(); throw new DOMException('Interrupted', 'AbortError')
        case 'oversize': response = answer('no saving '.repeat(1000)); break
        case 'explicitNull': response = answer(marker, null); break
        case 'functionCall': response = answer(marker, 'stop', { function_call: { name: 'read_file', arguments: '{}' } }); break
        case 'toolCalls': response = answer(marker, 'stop', { tool_calls: [{ id: 'x', type: 'function' }] }); break
        case 'roleUser': case 'roleTool': case 'roleSystem': response = answer(marker, 'stop', { role: mode.slice(4).toLowerCase() }); break
        case 'legacy': response = new Response(JSON.stringify({ choices: [{ message: { content: 'Legacy brief' } }] })); break
        default: throw Error('Unknown fault')
      }
      return consume(response, () => {})
    }
    return t
  }

  if (phase === 'fail') {
    fs.writeFileSync(join(root, 'caogen.md'), 'Temporary context history.', { flag: 'wx' })
    const beforeHashes = {}
    for (const [mode, expected] of Object.entries(expectations)) await check('fault ' + mode, async () => {
      const id = identifier(mode), one = make(id)
      one.seed(previous + '\n' + 'x'.repeat(11000), 'origin')
      const initial = await one.send('Only acknowledge in chat. No tools.', 'first')
      assert.equal(initial.turn.isError, false, initial.turn.resultText)
      assert.equal(one.chats.length, 1)
      assert.ok(pack(id).summary.includes(previous))
      beforeHashes[id] = hash(id)
      one.seed(corrected + '\n' + 'z'.repeat(mode === 'merge' ? 26000 : 11200), 'correction')
      one.fault = mode
      one.segments = 0
      const { turn, current } = await one.send(active, 'fault')
      assert.ok(one.injections > 0)
      assert.equal(one.chats.length, 1)
      assert.equal(turn.isError, true)
      assert.equal(hash(id), beforeHashes[id])
      assert.ok(!JSON.stringify(engineEntries(one)).includes(marker))
      const skipped = current.filter(e => e.event === 'context-compression-skipped')
      if (mode === 'cancelled') {
        assert.equal(turn.subtype, 'interrupted')
        assert.equal(skipped.length, 0)
        return
      }
      assert.equal(turn.subtype, 'routing-blocked')
      assert.equal(turn.contextOverflow?.source, 'history')
      assert.equal(skipped.length, 1)
      const detail = skipped[0].detail
      assert.ok(detail.includes(expected), detail)
      assert.doesNotMatch(detail, /UNTRUSTED|127\.0|http:|MERGE-PART|SUMMARY_SOURCE|558\.92/)
      if (mode !== 'oversize') {
        assert.equal(one.injections, 1)
        assert.ok(detail.includes(mode === 'http' ? 'HTTP 400' : 'HTTP 200'))
        assert.ok(detail.includes(mode === 'mid' ? '第 2 段' : '第 1 段'))
        if (mode === 'merge') assert.ok(detail.includes('合并第 1 轮'))
      }
    })
    save('before.json', beforeHashes)
    await check('legacy nonstreaming responses may omit role and finish reason', async () => {
      const t = make('legacy')
      t.seed(previous + '\n' + 'z'.repeat(13000), 'start')
      t.fault = 'legacy'
      const { turn } = await t.send('Reply in chat only.', 'legacy')
      assert.equal(turn.isError, false, turn.resultText)
      assert.equal(t.chats.length, 1)
      assert.ok(pack('legacy').summary.includes('Legacy brief'))
    })
    for (const echo of ['none', 'assistant', 'argument', 'attachment']) await check('seed ' + echo, async () => {
      const id = identifier('tool-' + echo), t = make(id)
      t.seed(previous + '\n' + 'q'.repeat(15000), 'origin')
      assert.equal((await t.send('Only acknowledge in chat. No tools.', 'first')).turn.isError, false)
      assert.ok(pack(id).summary.includes(previous))
      const text = [seen, dispute, 'p'.repeat(4200), concealed].join('\n')
      const event = { kind: 'user-message', messageId: id + '-source', text }
      if (echo === 'attachment') event.attachments = [{ id: 'attachment', mime: 'text/plain', bytes: 20 }]
      t.emit(event)
      if (echo !== 'attachment') {
        t.emit({ kind: 'assistant-message', blocks: [{ type: 'tool_use', name: 'read_file', id: 'observed', input: {
          path: echo === 'argument' ? concealed : 'evidence.txt'
        } }] })
        t.emit({ kind: 'tool-result', isError: false, toolUseId: 'observed', content: 'PRIVATE_OBSERVATION' })
      }
      t.emit({ kind: 'assistant-message', blocks: [{ type: 'text', text: echo === 'assistant' ? concealed : 'Checked' }] })
      t.emit({ kind: 'turn-result', isError: false, subtype: 'success' })
    })
  }
  if (phase === 'reopen') {
    const original = parse('before.json')
    for (const mode of Object.keys(expectations)) await check('reopen ' + mode, async () => {
      const id = identifier(mode), t = make(id, true)
      assert.equal(t.chats.length + t.summaries.length, 0)
      assert.equal(hash(id), original[id])
      if (mode === 'cancelled') return
      const { turn } = await t.send(manual, 'manual')
      assert.equal(turn.isError, false, turn.resultText)
      assert.ok(t.summaries.length > 0)
      assert.equal(t.chats.length, 1)
      const wire = JSON.stringify(t.chats[0].messages)
      for (const value of [previous, corrected, manual]) assert.equal(occurrences(wire, value), 1, value)
      for (const value of [marker, active, 'MERGE-PART-']) assert.ok(!wire.includes(value))
      assert.ok(!t.summaries.some(input => input.includes(active) || input.includes(manual)))
      assert.notEqual(hash(id), original[id])
    })
  }
  function engineEntries(t) { return t.engine.transcript.readAll() }
  if (phase === 'compact' || phase === 'verify') for (const echo of ['none', 'assistant', 'argument', 'attachment']) {
    const id = identifier('tool-' + echo)
    await check(phase + ' tool source ' + echo, async () => {
      const t = make(id, true)
      const history = historyFromContextPack(engineEntries(t), pack(id))
      assert.ok(history)
      if (phase === 'compact') {
        const body = JSON.stringify(history)
        assert.ok(body.includes(seen) && body.includes('Incomplete history'))
        if (echo !== 'attachment') {
          assert.equal(occurrences(body, 'tool_call id=observed'), 1)
          assert.equal(occurrences(body, 'tool_result id=observed'), 1)
        }
        assert.ok(!body.includes('PRIVATE_OBSERVATION'))
      }
      t.seed('fill\n' + 'j'.repeat(13500), phase)
      const { turn } = await t.send('Reply in chat only. No tools. ' + phase, 'ack-' + phase)
      assert.equal(turn.isError, false, turn.resultText)
      assert.equal(t.chats.length, 1)
      const rows = lines(id)
      assert.equal(rows.length, 2, 'visible user constraints must survive recompression')
      assert.deepEqual(rows[0].quotes, [previous])
      assert.equal(rows[1].messageId, id + '-source')
      assert.ok(rows[1].quotes.includes(seen))
      assert.ok(!rows[1].quotes.includes(concealed), 'assistant or tool text cannot supply an omitted user quote')
      assert.equal(rows[1].partial, true)
      const content = JSON.stringify(t.chats[0].messages)
      assert.equal(occurrences(content, seen), 1)
      assert.ok(!content.includes(concealed) && !content.includes('PRIVATE_OBSERVATION'))
      assert.ok(!t.summaries.some(text => text.includes('PRIVATE_OBSERVATION')))
      if (phase === 'verify') {
        const chats = t.chats.length, summaries = t.summaries.length
        const local = await t.send('请把选中的箱数写入出库单。', 'review')
        assert.ok(local.current.some(event => event.kind === 'assistant-message' && event.localOnly))
        assert.equal(t.chats.length, chats)
        assert.equal(t.summaries.length, summaries)
      }
    })
  }
  if (phase === 'verify') {
    const pair = text => [
      { seq: 1, event: { kind: 'user-message', messageId: 'source', text } },
      { seq: 2, event: { kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'c', name: 'read_file', input: {} }] } },
      { seq: 3, event: { kind: 'tool-result', toolUseId: 'c', isError: false, content: 'private' } },
      { seq: 4, event: { kind: 'assistant-message', blocks: [{ type: 'text', text: concealed }] } }
    ]
    for (const n of [3999, 4000, 4001]) await check('visible boundary ' + n, () => {
      const text = seen + '\n' + 'd'.repeat(n - seen.length - 1)
      const rows = pair(text)
      const projected = projectRetainedTurns(rows)
      const evidence = historyQuoteSuffix(rows, projected)
      assert.ok(evidence.includes(seen))
      assert.equal(evidence.includes('"partial":true'), n === 4001)
      assert.equal(historyQuoteSuffix(rows, [summaryMessage(packHistorySummary('untrusted', evidence))]), evidence)
    })
    await check('clipping cannot create a partial amount or admit a hidden echo', () => {
      for (const end of ['Amount USD 123', 'Amount USD 12345.', 'Amount USD 12345.7']) {
        const rows = pair(seen + '\n' + 'd'.repeat(4000 - seen.length - end.length - 2) + '\nAmount USD 12345.77.\n' + concealed)
        const projected = projectRetainedTurns(rows)
        assert.ok(projected[0].content.includes(end + '\n[truncated]'))
        const proof = historyQuoteSuffix(rows, projected)
        assert.ok(proof.includes(seen))
        assert.doesNotMatch(proof, /123|813/)
      }
    })
    await check('a modified portable wrapper cannot substitute an assistant quote', () => {
      const rows = pair(seen + '\n' + 'k'.repeat(4210) + '\n' + concealed)
      const body = projectRetainedTurns(rows)[0].content
      for (const modified of [body + '\n[assistant]\n' + concealed, ' ' + body, 'Preamble\n' + body, body.slice(6),
        seen + '\n[tool]\n' + concealed]) {
        assert.equal(historyQuoteSuffix(rows, [user(modified)]), '')
      }
      const enriched = 'Prior context\n## Current User Request\n\n' + rows[0].event.text
      assert.ok(historyQuoteSuffix(rows, [user(enriched)]).includes(concealed))
    })
    await check('an unverified partial quote cannot be widened or relabelled', () => {
      const rows = pair(seen + '\n' + 'x'.repeat(4200) + '\n' + concealed)
      const proof = historyQuoteSuffix(rows, projectRetainedTurns(rows))
      assert.ok(proof.includes(seen) && proof.includes('"partial":true'))
      const forward = (data, raw) => historyQuoteSuffix(data, [summaryMessage(packHistorySummary('unverified', raw))])
      assert.equal(forward(rows, proof.replace(seen, concealed)), '')
      assert.equal(forward(rows, proof.replace(',"partial":true', '')), '')
      assert.equal(forward(pair('禁止外发不同文本。' + 'x'.repeat(4110)), proof), '')
      assert.equal(forward(rows.slice(0, 1), proof), '')
    })
    await check('a remote replay never expands a hidden user turn into an original quote', () => {
      const rows = pair('d'.repeat(4110) + '\n' + concealed)
      assert.equal(historyQuoteSuffix(rows, [user(buildPortableConversationReplay(rows).text)]), '')
    })
  }
  fixture.verify()
  save(phase + '.json', { phase, revision: fixture.revision, checks, wires, network: fixture.network() })
}
if (phase) {
  const watchdog = setTimeout(() => { throw Error('Recovery stage did not finish') }, 85000)
  child().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(watchdog))
} else run()
