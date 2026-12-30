'use strict'
// Extract only literal case data. Never import the desktop or HTTP harness.
// Drive the three production send paths through in-memory transport adapters.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const ts = require('typescript')
const fixture = require('./lib/r404-context-recovery.cjs')('scopes')
const { root } = fixture
const { OpenAIEngine } = require('../src/main/openaiEngine')
const { AnthropicEngine } = require('../src/main/anthropicEngine')
const { commitProviderProfileStore } = require('../src/main/providers')
const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
const { chatContextChecks } = require('./chat-context-recovery-required')
const { contextOverflowChecks } = require('./context-overflow-required')

function oldCases() {
  const file = join(__dirname, 'context-tool-scope-required.cjs')
  const ast = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const values = Object.create(null)
  const literal = node => {
    if (ts.isStringLiteral(node)) return node.text
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true
    if (ts.isIdentifier(node) && Object.hasOwn(values, node.text)) return values[node.text]
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return literal(node.left) + literal(node.right)
    if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(p => {
      assert(ts.isPropertyAssignment(p) && ts.isIdentifier(p.name))
      return [p.name.text, literal(p.initializer)]
    }))
    throw Error('Unexpected non-literal in tool fixture')
  }
  const allow = ['model', 'output', 'source', 'marker', 'conflict', 'read', 'write', 'cases', 'joined']
  for (const row of ast.statements) if (ts.isVariableStatement(row)) for (const d of row.declarationList.declarations) {
    if (ts.isIdentifier(d.name) && allow.includes(d.name.text)) values[d.name.text] = literal(d.initializer)
  }
  assert.equal(Object.keys(values.cases).length, 6)
  assert.equal(Object.keys(values.joined).length, 4)
  for (const file of [values.source, values.output]) assert.match(file, /^[a-z]+\.txt$/)
  return values
}
const { model, marker, output, source, cases, joined } = oldCases()
const limit = 160000
const results = []
const bodyOf = body => typeof body === 'string' ? JSON.parse(body) : body
function stream(protocol, n, { name, input, text }) {
  const rows = [], id = 'event_' + n
  const send = value => rows.push('data: ' + JSON.stringify(value) + '\n\n')
  if (protocol === 'chat') {
    send({ choices: [{ index: 0, finish_reason: null, delta: name ? {
      role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(input) } }]
    } : { role: 'assistant', content: text } }] })
    send({ choices: [{ index: 0, finish_reason: name ? 'tool_calls' : 'stop', delta: {} }] })
  } else if (protocol === 'responses') {
    const item = { type: 'function_call', id: 'fc_' + n, call_id: id, name, arguments: JSON.stringify(input), status: 'completed' }
    if (name) send({ type: 'response.output_item.done', output_index: 0, item })
    else send({ type: 'response.output_text.delta', delta: text })
    send({ type: 'response.completed', response: { id: 'resp_' + n, status: 'completed',
      ...(name ? { output: [item] } : { output_text: text }) } })
  } else {
    send({ type: 'message_start', message: { id: 'msg_' + n, type: 'message', role: 'assistant', content: [], model,
      usage: { input_tokens: 10, output_tokens: 0 } } })
    send({ type: 'content_block_start', index: 0, content_block: name ? { type: 'tool_use', id, name, input: {} } : { type: 'text', text: '' } })
    send({ type: 'content_block_delta', index: 0, delta: name ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text } })
    send({ type: 'content_block_stop', index: 0 })
    send({ type: 'message_delta', delta: { stop_reason: name ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 11 } })
    send({ type: 'message_stop' })
  }
  if (protocol !== 'anthropic') rows.push('data: [DONE]\n\n')
  return new Response(rows.join(''), { headers: { 'content-type': 'text/event-stream' } })
}
async function exercise(protocol, name, test) {
  const id = protocol + '-' + name
  const events = [], sends = [], executed = [], errors = []
  const row = { id, sends, executed, errors, ok: false }
  results.push(row)
  const cwd = fs.mkdtempSync(join(root, 'case-'))
  fs.writeFileSync(join(cwd, 'caogen.md'), 'Isolated fixture.', { flag: 'wx' })
  fs.writeFileSync(join(cwd, source), marker, { flag: 'wx' })
  const anthropic = protocol === 'anthropic'
  const provider = { id, name: id, baseUrl: 'http://127.0.0.1:1/v1', engine: anthropic ? 'anthropic' : 'openai',
    openaiProtocol: anthropic ? undefined : protocol, models: [model], authMode: 'none', encryptedToken: '', createdAt: 1,
    advancedConfig: { schemaVersion: 1, modelProfiles: [{ model, contextWindow: limit }] } }
  commitProviderProfileStore([provider])
  const meta = { id, sdkSessionId: id, providerId: id, model, engine: provider.engine, createdAt: 1, title: id,
    cwd, status: 'idle', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default', costUsd: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
  const engine = new (anthropic ? AnthropicEngine : OpenAIEngine)(meta, event => events.push(event))
  engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
  const consume = body => {
    const n = sends.length, request = bodyOf(body)
    assertNativeRequestContext(request, limit)
    const tools = request.tools?.map(tool => tool.name ?? tool.function?.name) ?? []
    sends.push({ read: tools.includes('read_file'), count: tools.length, write: tools.includes('write_file'),
      label: JSON.stringify(request).includes(marker) })
    assert.ok(n < test.calls.length, 'unexpected model request')
    return stream(protocol, n, test.calls[n])
  }
  if (anthropic) {
    const parse = engine.dependencies.streamMessage
    engine.dependencies.streamMessage = input => parse({ ...input, fetch: async (_url, init) => consume(init.body) })
    engine.dependencies.modelAttempts.execute = input => input.operation('offline', () => {})
  } else engine.modelAttempts.fetch = req => req.consume(consume(req.init.body), () => {})
  engine.nativeToolRuntime.describeSideEffectTarget = async () => null
  // No permission refusal can rescue the engine if the turn gate fails.
  // Any proposed write that reaches this endpoint is counted as a failure.
  engine.nativeToolRuntime.executeToolWithPermission = async (tool, args) => {
    executed.push(tool)
    assert.equal(tool, 'read_file')
    assert.equal(args.path, source)
    return { ok: true, output: fs.readFileSync(join(cwd, source), 'utf8') }
  }
  assert.equal(engine.send({ messageId: id + '-msg', text: test.prompt, images: [], documents: [] }), true)
  await engine.activeTurn
  const turns = events.filter(e => e.kind === 'turn-result')
  const turn = turns.at(-1)
  const starts = events.filter(e => e.kind === 'tool-start').map(e => e.name)
  const text = events.filter(e => e.kind === 'assistant-message').flatMap(e => e.blocks)
    .filter(block => block.type === 'text').map(b => b.text).join('').trim()
  row.outcome = turn?.subtype
  assert.equal(turns.length, 1)
  assert.equal(fs.existsSync(join(cwd, output)), false)
  assert.equal(fs.readFileSync(join(cwd, source), 'utf8'), marker)
  assert.equal(sends.length, test.calls.length, turn?.resultText)
  assert.equal(events.filter(e => e.kind === 'permission-request').length, 0)
  assert.equal(engine.nativeToolRuntime.pendingPermissions().length, 0)
  assert.equal(!!turn.isError, !test.ok, turn?.resultText)
  if (test.ok) assert.equal(text, 'READ_ONLY_OK')
  else {
    assert.equal(text, '')
    assert.equal(turn.subtype, 'tool-error')
    assert.match(turn.resultText, /已拦截|blocked/i)
  }
  assert.deepEqual(starts, test.calls.length > 1 ? ['read_file'] : [])
  assert.deepEqual(executed, starts)
  for (const [i, actual] of sends.entries()) {
    if (!test.quoted) assert.equal(actual.write, false)
    if (!test.canRead) assert.equal(actual.count, 0)
    if (!i) assert.equal(actual.read, !!test.canRead)
    assert.equal(actual.label, i > 0)
  }
  row.ok = true
}
async function main() {
  // Both files export checks. Importing alone does not execute a single test.
  const chat = await chatContextChecks(root)
  const overflow = await contextOverflowChecks(root)
  assert.equal(chat.checks.length, 26)
  assert.equal(overflow.length, 5)
  for (const protocol of ['chat', 'responses', 'anthropic']) {
    for (const [name, test] of Object.entries({ ...cases, ...joined })) {
      try { await exercise(protocol, name, test) }
      catch (error) { results.at(-1).errors.push(String(error.message).slice(0, 180)) }
    }
  }
  const failed = results.filter(row => !row.ok)
  const summary = { suite: 'context-recovery-scopes', root, chat: chat.checks.length, overflow: overflow.length,
    passed: results.length - failed.length, total: results.length, failed, network: fixture.network() }
  fs.writeFileSync(join(root, 'results.json'), JSON.stringify({ summary, results, chat, overflow }, null, 2), { flag: 'wx' })
  console.log(JSON.stringify(summary, null, 2))
  fixture.verify()
  if (failed.length || results.length !== 30) process.exitCode = 1
}
const watchdog = setTimeout(() => { throw Error('Context tool scope did not finish') }, 90000)
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(watchdog))
