import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OpenAIEngine } from '../src/main/openaiEngine'
import { OPENAI_CODING_TOOLS } from '../src/main/openaiTools'
import { contextLimit, evaluateContextUsage, summarySegments } from '../src/main/agent/context-compressor'
import { contextPackPath, restoreContextPack } from '../src/main/agent/context-pack-persistence'
import { historyFromContextPack, projectRetainedTurns, summaryMessage } from '../src/main/openai-text-history'
import { historyQuoteSuffix } from '../src/main/agent/context-source-quotes'
import { buildPortableConversationReplay } from '../src/main/conversation-ledger-replay'
import { assertNativeRequestContext, measureNativeRequest } from '../src/main/model/native-request-cost'
import { ModelRouteError } from '../src/main/model/model-route-error'
import type { AgentEvent, SessionMeta, TranscriptEntry } from '../src/shared/types'

// Runs only under the isolated Electron fixture. Use actual tool definitions,
// request adaptation and disk operations. Intercept transport before HTTP.
export async function chatContextChecks(root: string) {
  delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
  // Pin the project root. Never inherit a developer's ancestor README or rules.
  writeFileSync(join(root, 'caogen.md'), 'Synthetic project. Read before changing files. Never publish.')
  globalThis.fetch = async () => { throw new Error('fixture cannot use the network') }
  const checks: string[] = []
  const sizes: Record<string, unknown> = {}
  const baseUrl = 'https://offline.invalid'
  const auth = (window: number, maxOutputTokens?: number) => ({
    baseUrl, headers: {}, provider: {
      baseUrl, id: 'offline', advancedConfig: {
        modelProfiles: [{ model: 'real-name', aliases: ['fixture'], contextWindow: window }],
        runtime: maxOutputTokens ? { maxOutputTokens } : undefined
      }
    }
  })
  const make = (id: string, resume = false, model = 'fixture') => {
    const events: AgentEvent[] = []
    const meta = { id, model, engine: 'openai', providerId: 'offline', title: id, cwd: root,
      status: 'idle', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default',
      costUsd: 0, createdAt: 1, contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
    } as SessionMeta
    const engine: any = new OpenAIEngine(meta, event => events.push(event), resume ? id : undefined)
    if (!resume) engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
    const chat: any[] = [], sources: string[] = [], summaryLimits: number[] = []
    const controller = new AbortController()
    engine.abort = controller
    const scenario = { engine, events, chat, sources, summaryLimits, controller, fail: '', send, seed }
    function seed(text: string, messageId = 'old') {
      engine.emitSyntheticEvent({ kind: 'user-message', messageId, text })
      engine.emitSyntheticEvent({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'OLD_ANSWER' }] })
      engine.chatHistory.push({ role: 'user', content: text }, { role: 'assistant', content: 'OLD_ANSWER' })
    }
    async function send(text: string, window = 8000, maxOutput?: number, target: Record<string, unknown> = {}) {
      const messageId = 'msg-' + events.length
      engine.emitSyntheticEvent({ kind: 'user-message', messageId, text })
      await engine.runChatCompletion({ text, messageId, images: [], documents: [] }, controller, { ...auth(window, maxOutput), ...target })
    }
    engine.fetchWithRetry = async (_url: string, init: any, _signal: AbortSignal, config: any, consume: any) => {
      const body = JSON.parse(init.body)
      const capacity = config.provider.advancedConfig.modelProfiles[0].contextWindow
      assertNativeRequestContext(body, capacity)
      if (body.stream) {
        chat.push(body)
        const stream = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'SYNTHETIC_REPLY' } }] }) + '\n\ndata: [DONE]\n\n'
        return consume(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
      }
      sources.push(body.messages[1].content)
      summaryLimits.push(body.max_tokens)
      if (scenario.fail === 'failed') throw new Error('simulated offline failure')
      if (scenario.fail === 'cancelled') controller.abort()
      if (scenario.fail === 'denied') throw new ModelRouteError('ROUTING_BUDGET_EXHAUSTED', 'budget refusal')
      const labels = body.messages[1].content.match(/GOAL_START|OLD_END|BAN_DELETE|PENDING_NEXT/g) ?? []
      const content = scenario.fail === 'no-saving' ? '超'.repeat(4000)
        : scenario.fail === 'merge' && !body.messages[1].content.includes('PART-')
          ? 'PART-' + sources.length + ' ' + labels.join(' ') + ' '.repeat(2) + '片'.repeat(210)
          : 'SYNTHETIC_SUMMARY ' + labels.join(' ')
      return consume(new Response(JSON.stringify({ choices: [{ message: { content } }] })))
    }
    return scenario
  }

  const profile = auth(32768).provider.advancedConfig.modelProfiles
  assert.deepEqual(contextLimit('FIXTURE', profile), { windowTokens: 32768, declared: true })
  assert.equal(evaluateContextUsage({ model: 'fixture', usedTokens: 30000, contextWindowTokens: 32768 }).shouldCompress, true)
  for (const [usedTokens, pressure] of [[7999, 'normal'], [8000, 'warning'], [8999, 'warning'], [9000, 'critical']] as const) {
    assert.equal(evaluateContextUsage({ model: 'fixture', usedTokens, contextWindowTokens: 10000 }).pressure, pressure)
  }
  process.env.CAOGEN_CONTEXT_WINDOW_TOKENS = '99999'
  assert.equal(contextLimit('fixture', profile).windowTokens, 32768)
  process.env.CAOGEN_CONTEXT_WINDOW_TOKENS = '16000'
  assert.equal(contextLimit('fixture', profile).windowTokens, 16000)
  delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
  checks.push('profile alias, window override and both pressure boundaries')

  const text = '𝄞\\"中文\n🎵'.repeat(300)
  const segments = [...summarySegments([{ role: 'user', content: text }], 101)]
  assert.equal(segments.join(''), '[user] ' + text + '\n')
  assert(segments.every(chunk => Buffer.byteLength(JSON.stringify(chunk)) - 2 <= 101 && !/[\uD800-\uDBFF]$/.test(chunk)))
  const data = 'data:image/png;base64,' + 'A'.repeat(100000)
  const imageRequest = { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: data } }] }] }
  assert(measureNativeRequest(imageRequest, false).input < 2000)
  assert.throws(() => assertNativeRequestContext(imageRequest, 8000), ModelRouteError)
  assert(![...summarySegments(imageRequest.messages as any, 1024)].join('').includes('base64'))
  checks.push('lossless escaped Unicode, image placeholder, declared byte guard')

  for (const capacity of [8000, 32768, 128000]) {
    const one = make('window-' + capacity)
    await one.send('请读文件并搜索相关代码', capacity)
    assert.equal(one.chat.length, 1)
    const request = one.chat[0]
    const names = request.tools.map((tool: any) => tool.function.name)
    assert(names.includes('read_file') && names.includes('search_code'))
    if (capacity === 128000) assert.deepEqual(request.tools, OPENAI_CODING_TOOLS)
    else assert(names.length < OPENAI_CODING_TOOLS.length)
    sizes[capacity] = { tools: names.length, ...measureNativeRequest(request, true) }
    assert.equal(one.engine.meta.contextWindowTokens, capacity)
    assert.equal(one.engine.meta.contextTokens, measureNativeRequest(request, true).input)
    assert.equal(one.sources.length, 0)
    checks.push('system prompt and real schemas within ' + capacity)
  }
  const view = make('view')
  view.engine.meta.taskStrategy = 'view'
  await view.send('写入文件 write_file 并运行命令 bash')
  assert(!view.chat[0].tools.some((tool: any) => ['bash','write_file','search_replace'].includes(tool.function.name)))
  const office = make('office')
  await office.send('创建 Excel 表格')
  assert(office.chat[0].tools.some((tool: any) => tool.function.name === 'create_spreadsheet'))
  office.engine.recordTurnUsage({ input: 500, cacheRead: 420, output: 10, cacheCreation: 0 })
  assert.equal(office.engine.meta.contextTokens, 500)
  checks.push('small-window task tools, view restrictions, cached input counted once')

  for (const configured of [128, 3276]) {
    const scenario = make('summary-output-limit-' + configured)
    const summary = await scenario.engine.summarize([{ role: 'user', content: 'x'.repeat(16000) }], auth(16384, configured))
    assert(summary)
    assert.deepEqual(scenario.summaryLimits, [Math.min(800, configured), Math.min(800, configured)])
  }
  checks.push('summary respects a lower reply limit and retains its own ceiling for larger reply limits')

  const long = make('long')
  long.seed('GOAL_START ' + 'x'.repeat(5000) + ' BAN_DELETE ' + '早'.repeat(15000) + ' OLD_END')
  long.seed('PENDING_NEXT ' + 'z'.repeat(6000), 'old2')
  await long.send('CURRENT_ONLY')
  assert(long.sources.length > 1 && long.chat.length === 1)
  assert(!long.sources.join('').includes('CURRENT_ONLY'))
  for (const token of ['GOAL_START','BAN_DELETE','OLD_END','PENDING_NEXT','CURRENT_ONLY']) {
    assert.equal(JSON.stringify(long.chat[0].messages).split(token).length, 2, token)
  }
  assert.equal(long.engine.meta.contextTokens, measureNativeRequest(long.chat[0], true).input)
  const saved = restoreContextPack(root, 'long')!
  assert(saved.boundaryDigest && saved.recentFromSeq)
  assert(!JSON.stringify(saved).includes('base64'))
  const entries = long.engine.transcript.readAll()
  assert.equal(historyFromContextPack(entries, { ...saved, boundaryDigest: 'different' }), undefined)
  const legacy = { ...saved, boundaryDigest: undefined, recentFromSeq: undefined }
  assert(historyFromContextPack(entries, legacy))
  assert.equal(historyFromContextPack([...entries,{ seq: 9999, event: { kind: 'checkpoint-restore' } }], legacy), undefined)
  assert.equal(historyFromContextPack(entries.filter((e: any) => e.seq < saved.boundarySeq), saved), undefined)
  assert.equal(historyFromContextPack(entries, { ...saved, recentFromSeq: saved.boundarySeq + 1 }), undefined)
  checks.push('short history with long turns, all segments, no duplicate current turn, branch and legacy checks')

  long.engine.finishTurn(false)
  const handoff = make('long', true, 'other-model')
  assert(!JSON.stringify(handoff.engine.chatHistory).includes('SYNTHETIC_SUMMARY'))
  const restarted = make('long', true)
  await restarted.send('RESTART_FIRST')
  const packed = JSON.stringify(restarted.chat[0].messages)
  for (const token of ['SYNTHETIC_REPLY','CURRENT_ONLY','GOAL_START','RESTART_FIRST']) {
    assert.equal(packed.split(token).length, 2, token)
  }
  writeFileSync(contextPackPath(root, 'long'), '{"broken":true}')
  const corrupt = make('long', true)
  assert(corrupt.events.some(e => e.kind === 'hook-event' && e.event === 'context-pack-ignored'))
  assert(!JSON.stringify(corrupt.engine.chatHistory).includes('SYNTHETIC_SUMMARY'))
  assert(JSON.stringify(corrupt.engine.chatHistory).includes('CURRENT_ONLY'))
  checks.push('post-reply restoration, target switch, corrupted cache fallback')

  const multi = make('merged')
  multi.seed('GOAL_START ' + 'x'.repeat(11000) + ' BAN_DELETE ' + 'y'.repeat(11000) + ' PENDING_NEXT')
  multi.fail = 'merge'
  await multi.send('REQUEST_ONE')
  assert(multi.sources.some(part => part.includes('PART-')), 'separate summaries must be merged when too large')
  assert(!multi.sources.some(part => part.includes('REQUEST_ONE')))
  assert.equal(multi.chat.length, 1)
  multi.engine.finishTurn(false)
  const again = make('merged', true)
  again.seed('OLD_END ' + 'x'.repeat(14500), 'old-end')
  await again.send('REQUEST_TWO')
  assert(again.sources.length > 1 && !again.sources.some(part => part.includes('REQUEST_TWO')))
  again.engine.finishTurn(false)
  const twice = make('merged', true)
  await twice.send('REQUEST_THREE')
  const last = JSON.stringify(twice.chat[0].messages)
  for (const label of ['GOAL_START','BAN_DELETE','PENDING_NEXT','OLD_END','REQUEST_TWO','REQUEST_THREE']) {
    assert.equal(last.split(label).length, 2, 'missing or duplicate after two compactions and restarts: ' + label)
  }
  assert(!last.includes('PART-'))
  checks.push('bounded summary merge, second compaction and two consecutive restores')

  const reinstated = make('reinstated')
  const decisions = ['A', 'B', 'A']
  reinstated.engine.summarizeChunk = async () => decisions.shift()
  const sequence = await reinstated.engine.summarize([{ role: 'user', content: 'x'.repeat(15000) }], auth(8000))
  assert.equal(sequence, 'A\n\nB\n\nA')
  checks.push('a later user decision can reinstate a prior goal')

  const textA = '请核实金额 1,953.10 元。\n' + '冗余内容。'.repeat(500) +
    '交付日期 2027-03-18，负责人赵主管。\n' + '背景。'.repeat(600) + '禁止上传。未办事项为凭证收集。'
  const textB = '更正金额为 1,844.40 元。已完成凭证收集。还需核对回执。'
  const source = (seq: number, text: string, messageId?: string) =>
    ({ seq, event: { kind: 'user-message', text, messageId } }) as TranscriptEntry
  const a = source(1, textA, 'initial')
  const b = source(5, textB, 'revision')
  const hidden = source(2, '禁止透露 NEVER_REPLAY。', 'denied')
  const denied = { seq: 3, event: { kind: 'turn-result', isError: true, subtype: 'routing-blocked', messageId: 'denied' } } as TranscriptEntry
  const unselected = source(0, '金额 SHOULD_NOT_BE_EXPANDED')
  const first = historyQuoteSuffix([unselected, a, hidden, denied], [
    { role: 'user', content: [{ text: textA + '\n金额 EXTRA_PROMPT' }, { image_url: { url: data } }] },
    { role: 'tool', content: '截止 TOOL_OUTPUT' }, { role: 'assistant', content: '待办 ASSISTANT_INFERENCE' }
  ])
  assert(first.includes('"messageId":"initial"') && first.includes('1,953.10') && first.includes('赵主管') &&
    first.includes('2027-03-18') && first.includes('禁止上传') && first.includes('凭证收集'))
  assert(!/NEVER_REPLAY|EXTRA_PROMPT|TOOL_OUTPUT|ASSISTANT_INFERENCE|base64|冗余内容|SHOULD_NOT_BE_EXPANDED/.test(first))
  const second = historyQuoteSuffix([a, hidden, denied, b], [summaryMessage('stale' + first), { role: 'user', content: textB }])
  assert(second.includes('initial') && second.includes('revision') && second.indexOf('1,953.10') < second.indexOf('1,844.40'))
  assert(second.includes('已完成凭证收集') && second.includes('还需核对回执'))
  assert.equal(historyQuoteSuffix([source(1, '已撤回。', 'initial')], [summaryMessage('stale' + first)]), '')
  const protectedLine = '截止 2027-03-04 token=synthetic-fixture。禁止上传密码。'
  assert.equal(historyQuoteSuffix([source(1, protectedLine)], [{ role: 'user', content: protectedLine }]), '')
  const en = 'Amount $2,500.25. Owner: J. Pending invoice 73. Do not email the archive.'
  const bySeq = historyQuoteSuffix([source(4, en)], [{ role: 'user', content: en }])
  assert(bySeq.includes('"seq":4') && bySeq.includes('$2,500.25') && bySeq.includes('Pending invoice') && bySeq.includes('Do not email'))
  checks.push('source quotes preserve facts and later corrections, omit rejected drafts, secrets and generated content')

  const bounded = make('quotes-too-large')
  bounded.seed('禁止丢弃这些核对项。'.repeat(800))
  await assert.rejects(bounded.send('NEXT'), (error: any) => error.code === 'ROUTING_CAPABILITY_UNAVAILABLE')
  assert.equal(bounded.sources.length + bounded.chat.length, 0)
  assert.equal(restoreContextPack(root, 'quotes-too-large'), undefined)
  checks.push('no summary request when the verified source quotes alone exceed the available room')

  for (const changed of ['same', 'endpoint', 'key', 'account', 'revision']) {
    const id = 'recipient-' + changed
    const sender = make(id)
    sender.seed('经办人赵主管。禁止外发。\n' + 'z'.repeat(12000), 'source-q1')
    await sender.send('LATEST_USER_TEXT', 8000, undefined, { keyId: 'fixture-1' })
    assert.match(restoreContextPack(root, id)?.targetDigest ?? '', /^sha256:[a-f0-9]{64}$/)
    assert(!JSON.stringify(restoreContextPack(root, id)).includes('fixture-1'))
    assert(sender.chat[0].messages.some((m: any) => m.role === 'assistant' && m.content.includes('赵主管')))
    assert(!sender.chat[0].messages.some((m: any) => m.role === 'system' && m.content.includes('赵主管')))
    sender.engine.finishTurn(false)
    const receiver = make(id, true)
    await receiver.send('ONLY_NEW', 128000, undefined, { keyId: changed === 'key' ? 'fixture-2' : 'fixture-1',
      ...(changed === 'account' ? { authorizationAccountId: 'fixture-2' } : {}),
      ...(changed === 'endpoint' ? { baseUrl: 'https://other.invalid' } : {}),
      ...(changed === 'revision' ? { provider: { ...auth(128000).provider, connectionIdentity: { generationId: 'fixture', revision: 2 } } } : {}) })
    const wire = JSON.stringify(receiver.chat[0].messages)
    assert.equal(wire.includes('SYNTHETIC_SUMMARY'), changed === 'same')
    assert.equal(wire.includes('source-q1'), changed === 'same')
    for (const key of ['ONLY_NEW', '赵主管', 'LATEST_USER_TEXT']) assert.equal(wire.split(key).length, 2)
  }
  checks.push('same recipient restores once, endpoint, account, key and connection changes retire derived summaries')

  // Keep recipient, key, model, source and reply constant. Change exactly
  // the pack integrity or the declared capacity on each independent restore.
  for (const invalid of [false, true]) for (const capacity of [8000, 128000]) {
    const id = 'replay-matrix-' + invalid + '-' + capacity
    const origin = make(id)
    origin.seed('经办人改了。换成陆遥。签收页核完了。别把清单发到群里。交期改了。下周五交。\n' +
      'a'.repeat(14000), 'owner-correction')
    await origin.send('KEPT-TAIL', 8000)
    origin.engine.finishTurn(false)
    const savedPack = restoreContextPack(root, id)!
    assert(savedPack.summary.includes('SYNTHETIC_SUMMARY'))
    if (invalid) writeFileSync(contextPackPath(root, id), JSON.stringify({ ...savedPack, summary: 'UNTRUSTED-POISON' }))
    const reopened = make(id, true)
    let blocked = false
    try { await reopened.send('FOLLOW-UP', capacity) }
    catch (error) {
      if (!invalid || capacity !== 8000 || !(error instanceof ModelRouteError) ||
        error.code !== 'ROUTING_CAPABILITY_UNAVAILABLE') throw error
      blocked = true
    }
    assert.equal(reopened.events.some(e => e.kind === 'hook-event' && e.event === 'context-pack-ignored'), invalid)
    assert.equal(reopened.events.some(e => e.kind === 'hook-event' && e.event === 'conversation-ledger-replay'), invalid)
    assert.equal(reopened.sources.length, 0)
    assert.equal(reopened.chat.length, Number(!blocked))
    if (!blocked) {
      const wire = JSON.stringify(reopened.chat[0].messages)
      assert(!wire.includes('UNTRUSTED-POISON'))
      assert.equal(wire.includes('SYNTHETIC_SUMMARY'), !invalid)
      for (const key of ['陆遥', '签收页核完了', '别把清单发到群里', '下周五交', 'KEPT-TAIL', 'FOLLOW-UP']) {
        assert.equal(wire.split(key).length, 2, key)
      }
    }
    checks.push('independent restore, pack ' + (invalid ? 'invalid' : 'valid') +
      ', window ' + capacity + ', ' + (blocked ? 'stopped before transport' : 'sent once with all four corrections'))
  }

  for (const failure of ['failed','cancelled','denied','no-saving','active-too-large','no-boundary','output-too-large']) {
    const one = make('blocked-' + failure)
    if (failure !== 'no-boundary') one.seed('OLD_GOAL ' + 'x'.repeat(16000))
    one.fail = failure
    const tooLong = failure === 'active-too-large' || failure === 'no-boundary'
    await assert.rejects(one.send(tooLong ? 'current'.repeat(4000) : 'short', 8000, failure === 'output-too-large' ? 9000 : undefined),
      (error: any) => failure === 'cancelled' ? /中断/.test(error.message)
        : error instanceof ModelRouteError && error.code === (failure === 'denied' ? 'ROUTING_BUDGET_EXHAUSTED' : 'ROUTING_CAPABILITY_UNAVAILABLE'))
    assert.equal(one.chat.length, 0, failure)
    assert.equal(one.sources.length, tooLong || failure === 'output-too-large' ? 0 : failure === 'no-saving' ? 3 : 1, failure)
    assert.equal(restoreContextPack(root, one.engine.meta.id), undefined)
    assert.equal(one.engine.chatHistory.length, failure === 'no-boundary' ? 0 : 2)
    checks.push('no conversational request on ' + failure)
  }
  const refused: TranscriptEntry[] = [
    { seq: 1, event: { kind: 'user-message', messageId: 'a', text: 'NEVER_REPLAY' } },
    { seq: 2, event: { kind: 'turn-result', messageId: 'a', subtype: 'routing-blocked', isError: true } },
    { seq: 3, event: { kind: 'user-message', messageId: 'a', text: 'SUBMITTED_AGAIN' } },
    { seq: 4, event: { kind: 'assistant-message', blocks: [{type:'tool_use',id:'one',name:'read_file',input:{path:'fixture'}}] } },
    { seq: 5, event: { kind: 'tool-result', toolUseId: 'one', isError: false, content: 'OBSERVED' } }
  ]
  for (const replay of [JSON.stringify(projectRetainedTurns(refused)), buildPortableConversationReplay(refused)?.text ?? '']) {
    assert(!replay.includes('NEVER_REPLAY'))
    assert(replay.includes('SUBMITTED_AGAIN') && replay.includes('tool_call id=one') && replay.includes('tool_result'))
  }
  checks.push('refused draft excluded, matching retry and tool pair retained')
  return { checks, sizes, segments: long.sources.length }
}
