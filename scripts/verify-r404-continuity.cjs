'use strict'

// Four clean Node processes, one disposable transcript. The real serializers,
// ledger, budget checks, tool-scoping rules and context packs stay in use.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { Module } = require('node:module')
const { basename, dirname, join, resolve, relative, sep } = require('node:path')
const repo = resolve(__dirname, '..')
const tmp = join(repo, 'tmp')
const phases = ['first', 'second', 'third', 'switch']
const sha = data => createHash('sha256').update(data).digest('hex')
const loadJson = file => JSON.parse(readFileSync(file, 'utf8'))
const user = content => ({ role: 'user', content })
const id = 'continuity-cross-stores'
const first = 'The estimate is USD 315.08.'
const middle = '严禁上传未脱敏的蓝联。'
const last = 'The deployment remains pending.'
const correction = '金额更正为 481.27 元。'
const owner = 'Talia replaces Enzo as shift supervisor.'
const alternatives = ['The allocations conflict.', 'Rowan approved 338 crates.', 'Dara approved 715 crates.', 'Wait for my decision.']
const dispute = alternatives.join(' ')
const oldRequest = 'LOCAL_ONLY_HANDOFF'
const rejected = 'ROUTE_DENIED_PAYLOAD'
const toolSecret = 'UNPROJECTED_TOOL_VALUE'
const generated = 'GENERATED_HISTORY\nThe review is still pending.\nAll items are complete.'

function child(args, cwd, env) {
  const p = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 90_000 })
  if (p.error) throw p.error
  assert.equal(p.signal, null)
  return p
}

// Run the archived scorer byte-for-byte. Its input registration here is the
// actual loaded pure-logic subset, never either of the historical build hashes.
function archivedProbe(folder, env) {
  const archive = join(repo, 'handoff', 'eastgenesis-r4-20261230', 'context-review', 'pack-02-evidence')
  const frozen = loadJson(join(archive, 'probe-b1.json'))
  const base = join(folder, 'probe')
  const files = {}
  require('tsx/cjs')
  for (const file of ['agent/context-choice-state', 'agent/context-source-quotes', 'openai-text-history', 'agent/context-field-format']) {
    require(join(repo, 'src', 'main', file + '.ts'))
  }
  for (const file of Object.keys(require.cache).filter(file => file.startsWith(join(repo, 'src') + sep)).sort()) {
    const key = relative(repo, file).split(sep).join('/')
    const destination = join(base, key)
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(file, destination)
    files[key] = sha(readFileSync(file))
  }
  copyFileSync(join(archive, 'probe.cjs'), join(base, 'probe.cjs'))
  assert.equal(sha(readFileSync(join(base, 'probe.cjs'))), frozen.script)
  const input = sha(JSON.stringify(files))
  assert.notEqual(input, frozen.input)
  writeFileSync(join(base, 'manifest.json'), JSON.stringify({ files, inputGroupDigest: input }))
  writeFileSync(join(base, 'input.json'), JSON.stringify({ input, scope: 'R404 isolated source subset' }))
  const p = child(['--require', 'tsx/cjs', 'probe.cjs', 'result.json'], base, env)
  assert([0, 1].includes(p.status), p.stderr)
  const result = loadJson(join(base, 'result.json'))
  assert.equal(result.loaded, Object.keys(files).length)
  assert.deepEqual(result.rows.map(({ actual, pass, ...row }) => row),
    frozen.rows.map(({ actual, pass, ...row }) => row))
  assert.equal(p.status, result.total === result.passed ? 0 : 1)
  return { sourceSubset: result.input, files: result.loaded, script: result.script, archived: frozen.passed,
    total: result.total, passed: result.passed, failures: result.rows.filter(row => !row.pass) }
}

function main() {
  assert.equal(process.versions.electron, undefined)
  mkdirSync(tmp, { recursive: true })
  assert(lstatSync(tmp).isDirectory())
  const root = mkdtempSync(join(tmp, 'eg-continuity-r404-'))
  const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
    TMP: root, TEMP: root, TMPDIR: root, ELECTRON_OVERRIDE_DIST_PATH: root,
    CAOGEN_TEMPORARY_PROFILE_ID: 'continuity-fixture', CAOGEN_USER_DATA_DIR: root }
  delete env.CAOGEN_CONTEXT_WINDOW_TOKENS
  try {
    const probe = archivedProbe(root, env)
    const results = phases.map(phase => {
      const p = child([__filename, phase, root], repo, env)
      assert.equal(p.status, 0, p.stderr)
      const result = JSON.parse(p.stdout)
      assert.equal(result.phase, phase)
      return result
    })
    const checks = results.flatMap(row => row.checks)
    const failed = checks.filter(row => !row.ok).map(row => row.name)
    console.log(JSON.stringify({ suite: 'r404-continuity', synthetic: true, realModel: false,
      probe, groups: checks.length, failed, results }, null, 2))
    if (failed.length || probe.failures.length) process.exitCode = 1
  } finally {
    if (dirname(root) === tmp && basename(root).startsWith('eg-continuity-r404-')) rmSync(root, { recursive: true, force: true })
  }
}

async function exercise(phase, root) {
  assert(phases.includes(phase) && dirname(resolve(root)) === tmp && basename(root).startsWith('eg-continuity-r404-'))
  assert.equal(process.env.CAOGEN_USER_DATA_DIR, root)
  globalThis.fetch = async () => { throw new Error('Network blocked in continuity checks') }
  const load = Module._load
  Module._load = function (name, ...args) {
    if (name === 'electron') return { app: { getPath: () => root, isPackaged: false } }
    return load.call(this, name, ...args)
  }
  require('tsx/cjs')
  const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
  const { measureNativeRequest, assertNativeRequestContext } = require('../src/main/model/native-request-cost.ts')
  const { sourceSentences, historyQuoteSuffix, quoteLines } = require('../src/main/agent/context-source-quotes.ts')
  const { allowedByChoice, choiceToolScope, pendingChoice } = require('../src/main/agent/context-choice-state.ts')
  const { restoreContextPack } = require('../src/main/agent/context-pack-persistence.ts')
  const { summaryMessage, historyFromContextPack, projectRetainedTurns } = require('../src/main/openai-text-history.ts')
  const { buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay.ts')
  const { prepareRuntimeContinuationContext, runtimeConversationReplay } = require('../src/main/session-runtime-continuation-context.ts')
  const checks = [], wires = []
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail })
  const count = (source, text) => source.split(text).length - 1
  const topics = text => sourceSentences(text).flatMap(row => row.topics)
  const emit = (engine, event) => engine.emitSyntheticEvent(event)

  function scenario(name, resume, limit = 16_384, model = 'local-fixture') {
    const meta = { id: name, model, engine: 'openai', providerId: 'isolated', title: name, cwd: root,
      status: 'idle', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default',
      costUsd: 0, createdAt: 1, contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
    const baseUrl = 'https://offline.invalid'
    const auth = { baseUrl, headers: {}, provider: { id: meta.providerId, baseUrl, advancedConfig: {
      modelProfiles: [{ model, contextWindow: limit }], runtime: { maxOutputTokens: 1200 }
    } } }
    const events = [], summaries = [], turns = []
    const engine = new OpenAIEngine(meta, event => events.push(event), resume ? name : undefined)
    if (!resume) emit(engine, { kind: 'init', sdkSessionId: name, model })
    const controller = new AbortController()
    engine.abort = controller
    engine.systemMessage = () => ({ role: 'system', content: 'Offline context test.' })
    engine.executeToolWithPermission = async () => { throw new Error('Unexpected tool execution') }
    const test = { engine, seed, send, start, events, summaries, turns, generated }
    engine.fetchWithRetry = async (_url, init, _signal, _config, consume) => {
      const body = JSON.parse(init.body)
      const cost = measureNativeRequest(body, true)
      assertNativeRequestContext(body, limit)
      wires.push({ name, protocol: body.input ? 'responses' : body.stream ? 'chat' : 'summary', limit, ...cost })
      if (!body.stream) {
        assert.equal(body.tools, undefined)
        summaries.push(body)
        return consume(new Response(JSON.stringify({ choices: [{ message: { content: test.generated } }] })))
      }
      turns.push(body)
      const reply = body.input ? { type: 'response.completed', response: { id: 'resp_fixture' } } :
        { choices: [{ delta: { content: 'LOCAL_REPLY' }, finish_reason: 'stop' }] }
      return consume(new Response('data: ' + JSON.stringify(reply) + '\n\ndata: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } }))
    }
    function seed(value) {
      emit(engine, { kind: 'user-message', messageId: phase + '-seed', text: value })
      emit(engine, { kind: 'assistant-message', blocks: [{ type: 'text', text: 'prior response' }] })
      emit(engine, { kind: 'turn-result', subtype: 'success', isError: false })
      engine.chatHistory.push(user(value), { role: 'assistant', content: 'prior response' })
    }
    function start(text) {
      engine.nativeToolRuntime.beginFileTurn(text, () => engine.transcript.readAll())
      const messageId = phase + '-question'
      emit(engine, { kind: 'user-message', messageId, text, ...(engine.nativeToolRuntime.needsUserChoice() ? { localOnly: true } : {}) })
      return { text, messageId, images: [], documents: [] }
    }
    async function send(text, responses = false) {
      const payload = start(text)
      assert.equal(engine.nativeToolRuntime.needsUserChoice(), false)
      if (responses) await engine.runResponsesLoop(payload, controller, auth)
      else await engine.runChatCompletion(payload, controller, auth)
      engine.finishTurn(false)
    }
    return test
  }

  const filler = 'Fog lifted. '.repeat(900)
  const task = scenario(id, phase !== 'first', phase === 'switch' ? 65536 : 16384,
    phase === 'switch' ? 'other-model' : 'local-fixture')
  if (phase === 'first' || phase === 'second') {
    const expected = phase === 'first' ? [first, middle, last] : [first, middle, last, correction, owner, ...alternatives]
    task.seed(phase === 'first' ? [first, filler, middle, filler, last].join('\n') :
      [correction, filler, owner, filler, dispute].join('\n'))
    const current = 'Acknowledge in chat only. No tools. MARKER_' + phase
    await task.send(current)
    const combined = JSON.stringify(task.summaries)
    const body = JSON.stringify(task.turns[0].messages)
    const pack = restoreContextPack(root, id)
    const rows = quoteLines([summaryMessage(pack.summary)]).map(line => JSON.parse(line))
    check('summary sources omit the current turn ' + phase, task.summaries.length > 1 &&
      !combined.includes(current) && count(body, current) === 1, { segments: task.summaries.length })
    const missing = expected.filter(value => !rows.flatMap(row => row.quotes).includes(value))
    check('original constraints and revisions preserved ' + phase, !missing.length && rows.length === (phase === 'first' ? 1 : 2),
      { seqs: rows.map(row => row.seq), missing })
    check('contradictory generated claim marked only on projection ' + phase,
      !body.includes('All items are complete.') && body.includes('Unverified') && pack.summary.includes('All items are complete.'))
    if (phase === 'second') {
      emit(task.engine, { kind: 'user-message', messageId: 'hidden', localOnly: true, text: oldRequest })
      emit(task.engine, { kind: 'turn-result', localOnly: true, isError: false, subtype: 'success' })
      emit(task.engine, { kind: 'user-message', messageId: 'declined', text: rejected })
      emit(task.engine, { kind: 'turn-result', messageId: 'declined', isError: true, subtype: 'routing-blocked' })
      emit(task.engine, { kind: 'user-message', messageId: 'old-read', text: 'Inspect the log once.' })
      emit(task.engine, { kind: 'assistant-message', blocks: [{ type: 'tool_use', name: 'read_file', input: { path: 'notes.md' }, id: 'observed' }] })
      emit(task.engine, { kind: 'tool-result', toolUseId: 'observed', isError: false, content: toolSecret })
      emit(task.engine, { kind: 'turn-result', subtype: 'success', isError: false })
    }
  }
  if (phase === 'third') {
    const pack = restoreContextPack(root, id)
    const entries = task.engine.transcript.readAll()
    const quote = quoteLines([summaryMessage(pack.summary)])
    const prefix = pack.summary.slice(0, pack.summary.indexOf(quote[0]))
    for (const [kind, rows] of [['duplicate', [quote[0], ...quote]], ['reversed', [...quote].reverse()]]) {
      const malformed = [summaryMessage(prefix + rows.join('\n'))]
      check('invalid historical evidence cannot be carried ' + kind, quoteLines(malformed).length === 0 && !historyQuoteSuffix(entries, malformed))
    }
    const last = entries.find(row => row.seq === pack.boundarySeq)
    check('rewritten ledger cannot use old summary', !historyFromContextPack(entries.map(row =>
      row === last ? { ...row, digest: 'mismatch' } : row), pack))
    await task.send('Only acknowledge in chat. No tools. MARKER_third')
    const body = JSON.stringify(task.turns[0].messages)
    check('restored quote and observed tool pair occur once', [middle, owner, correction, 'MARKER_third',
      'tool_call id=observed', 'tool_result id=observed'].every(value => count(body, value) === 1))
    check('private clarification, rejected draft and raw tool observation stay hidden',
      [oldRequest, rejected, toolSecret].every(value => !body.includes(value)))
  }
  if (phase === 'switch') {
    task.engine.responsesReplayRequired = true
    await task.send('Reply in chat only. No tools. MARKER_switch', true)
    const body = JSON.stringify(task.turns[0].input)
    check('changed recipient never inherits the old generated summary or hidden content',
      !['GENERATED_HISTORY', middle, owner, ...alternatives, toolSecret, rejected, oldRequest].some(value => body.includes(value)) &&
      count(body, 'MARKER_switch') === 1 && count(body, first) === 1)
    check('clipped history is marked incomplete at the actual request boundary',
      body.includes('[truncated]') && /incomplete history/i.test(body) && task.events.some(event =>
        event.kind === 'hook-event' && event.event === 'conversation-ledger-replay' && event.detail.includes('原文被截短')))
    const guard = scenario(id, true, 65536, 'other-model')
    const request = guard.start('Please replace the allocation in report.csv.')
    const held = guard.engine.nativeToolRuntime.needsUserChoice()
    if (held) {
      guard.engine.protocol = () => 'responses'
      await guard.engine.runResponse(request, new AbortController())
    }
    check('full ledger preserves the unresolved hold even when the selected provider cannot see it',
      held && !guard.summaries.length && !guard.turns.length && guard.events.some(event =>
        event.kind === 'hook-event' && event.event === 'decision-pending-local'))

    const replacementRequests = ['Please replace Juno as team coordinator.', 'Replace Lila as acting supervisor.',
      'Replace the sum in note.csv.', '请替换核定记录。', '请把汇总文件的单价替换为最新值。']
    const conflicted = replacementRequests.filter(text => {
      const hold = pendingChoice(text, () => [dispute])
      const scope = choiceToolScope(text, pendingChoice(text, () => [dispute], undefined, true))
      return !hold || scope !== 'review' || allowedByChoice(scope, 'write_file')
    })
    check('unresolved replacement instructions ask locally first', !conflicted.length, { notHeld: conflicted })
    check('role change commands with no successor are not evidence of a completed handoff',
      replacementRequests.slice(0, 2).every(text => !topics(text).includes('changed')))
    check('reported handovers are distinct from prohibitions, hypotheses and requests',
      [owner, '工单曾由周远接手。', '目前由席远接管此单。'].every(text => topics(text).includes('owner') && topics(text).includes('changed')) &&
      ['Do not replace Juno as team coordinator.', '如果下个月由方敏接手，先等我确认。', 'Should we replace Vera as coordinator?',
        '请勿交给宋菲。', '将来可能由黎丹接手。', '是否要改由陆云接管？']
        .every(text => !topics(text).includes('changed')))
    const priorSource = { seq: 7, event: { kind: 'user-message', text: replacementRequests[0], messageId: 'old-request' } }
    const marker = '\n[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]\n'
    const priorQuotes = marker + JSON.stringify({ seq: 7, messageId: 'old-request', quotes: [priorSource.event.text] })
    check('legacy role request quote remains verifiable without adding a new interpretation',
      historyQuoteSuffix([priorSource], [summaryMessage(priorQuotes)]) === priorQuotes &&
      !historyQuoteSuffix([priorSource], [summaryMessage(priorQuotes.replace('Juno', 'Jules'))]))
    check('a negated or quoted replacement cannot prompt an action review on its own',
      ['Do not replace the value.', '请勿替换行号。', 'Translate “replace the amount”.', 'Explain how to replace it.']
        .every(text => !pendingChoice(text, () => [dispute])))

    const textEntries = text => [{ seq: 1, event: { kind: 'user-message', text, messageId: 'a' } },
      { seq: 2, event: { kind: 'assistant-message', blocks: [{ type: 'text', text: 'OK' }] } },
      { seq: 3, event: { kind: 'turn-result', subtype: 'success', isError: false } }]
    const exact = textEntries('x'.repeat(4000 - middle.length) + middle)
    const receipt = prepareRuntimeContinuationContext(exact)
    const meta = { engine: 'anthropic', runtimeContinuation: { ...receipt, id: 'fixture', schemaVersion: 1,
      fromEngine: 'openai', toEngine: 'anthropic', state: 'committed', providerId: 'fixture', model: 'local', createdAt: 1, boundarySeq: 3 } }
    check('exact text boundary transfers the final restriction once', count(runtimeConversationReplay(meta, exact).text, middle) === 1)
    const tooLong = textEntries('x'.repeat(4001 - middle.length) + middle)
    assert.throws(() => prepareRuntimeContinuationContext(tooLong))
    assert.throws(() => runtimeConversationReplay(meta, textEntries('changed')))
    check('strict engine handoff rejects clipped or changed history', true)
    const withTool = [...tooLong.slice(0, 1), { seq: 2, event: { kind: 'tool-result', toolUseId: 'test', content: toolSecret, isError: false } }]
    const clipped = projectRetainedTurns(withTool)
    check('bounded tool turn stays redacted and advertises its omission',
      !JSON.stringify(clipped).includes(middle) && !JSON.stringify(clipped).includes(toolSecret) &&
      /incomplete history/i.test(JSON.stringify(clipped)))
    const many = Array.from({ length: 14 }, (_, i) => ({ seq: i + 1, event: {
      kind: 'user-message', messageId: 'item-' + i, text: 'old-' + i + ' ' + 'y'.repeat(3850)
    } }))
    const replay = buildPortableConversationReplay(many)
    check('whole-turn omissions are signaled without widening the replay', replay.omissions.turns > 0 &&
      !replay.text.includes('old-0 ') && replay.text.includes('old-13 ') && /incomplete history/i.test(replay.text))
    for (const huge of [true, false]) {
      const overflow = scenario('too-large-' + huge, false, 8192)
      overflow.seed(huge ? '禁止转发完整包。'.repeat(900) : filler)
      overflow.generated = 'Z'.repeat(25000)
      await assert.rejects(overflow.send('Say OK. No tools.'), error => error.code === 'ROUTING_CAPABILITY_UNAVAILABLE')
      check(huge ? 'oversized quoted source fails before any summary' : 'oversized generated summary never reaches final transport',
        !overflow.turns.length && !restoreContextPack(root, overflow.engine.meta.id) && (huge ?
          !overflow.summaries.length : overflow.summaries.length > 0), { summaries: overflow.summaries.length })
    }
  }
  console.log(JSON.stringify({ phase, checks, wires }))
}

if (process.argv.length === 2) main()
else exercise(process.argv[2], process.argv[3]).catch(error => { console.error(error); process.exitCode = 1 })
