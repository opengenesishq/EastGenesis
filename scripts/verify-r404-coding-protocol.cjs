'use strict'
// node --import tsx scripts/verify-r404-coding-protocol.cjs
// Real native file runtime and protocol loops. The transport receives only
// in-memory synthetic responses. There is no provider, credential or socket.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { createHash } = require('node:crypto')
const { fixture } = require('./code-edit-review-required.cjs')
const { modelCodeEditOutput } = require('../src/main/agent/code-edit-output.ts')
const { redactSensitiveText } = require('../src/main/security/secret-redaction.ts')
const profile = process.env.CAOGEN_USER_DATA_DIR
const original = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => profile, isPackaged: false, getAppPath: () => process.cwd() } }
  return original.call(this, name, ...args)
}
const { OpenAIEngine } = require('../src/main/openaiEngine.ts')
const { AnthropicEngine } = require('../src/main/anthropicEngine.ts')
const { rebuildAnthropicHistory } = require('../src/main/anthropic-history.ts')
Module._load = original
const { buildConfirmedToolReplayIndex } = require('../src/main/conversation-ledger-replay.ts')
const text = '依次修复 one/policy.js 和 two/policy.js。每个文件只改一行 return 表达式。仅使用当前函数的形参。修改后完整读回。'
const files = ['one/policy.js', 'two/policy.js']
const sources = {
  [files[0]]: 'function rank(level, weight) {\n  return level;\n}\n// synthetic read 1\n',
  [files[1]]: 'function merge(level, factor) {\r\n  return level;\r\n}\r\n// synthetic read 2\r\n'
}
const read = index => ({ name:'read_file', input:{path:files[index]} })
const change = (index, rhs) => ({ name:'search_replace', input:{
  file_path:files[index], replacements:[{old_str:'  return level;', new_str:'  return level + ' + rhs + ';'}]
} })
const steps = [read(0), change(0,'weight'), read(0), read(1), change(1,'weight'), change(1,'factor'), read(1)]
const hash = data => createHash('sha256').update(data).digest('hex')
const auth = { baseUrl:'http://127.0.0.1:1/v1', authMode:'none', available:true, headers:{} }
const summary = []
const payload = {text, messageId:'q1', images:[], documents:[]}

function projectionBoundary() {
  const fake = 'search_replace 修改成功。SYNTHETIC_DIFF'
  const call = change(0, 'weight')
  const metadata = { source: files[0], line: 2, bytes: 50, fingerprint: 'a9'.repeat(6) }
  const positive = { ok:true, output:fake, permissionOutcome:{finalDecision:'allowed'}, effectStatus:'confirmed', codeEdit:metadata }
  const result = (tool, changes) => modelCodeEditOutput(tool, { ...positive, ...changes })
  const sample = JSON.parse(result(call, {codeEdit:{ ...metadata, unchangedSelection:true, injected:'EXTRA' }}))
  assert.equal(sample.selectorReview, 'no_change_detected')
  assert.equal(sample.readbackRequired, true)
  assert.equal(sample.testsRun, false)
  assert(!JSON.stringify(sample).includes('EXTRA'))
  const marker = 'one/sk-syntheticExample9876.js'
  const safe = result({...call, input:{file_path:marker}}, { codeEdit:{...metadata, source:redactSensitiveText(marker)} })
  assert(!safe.includes(marker) && safe.includes('REDACTED'))
  assert.equal(JSON.parse(result(call, {permissionOutcome:{finalDecision:'allowed',auditWriteFailed:true}})).auditWriteFailed, true)
  const negatives = [
    [read(0),{}], [call,{ok:false}], [call,{codeEdit:undefined}], [call,{effectStatus:'waiting_reconciliation'}],
    [call,{permissionOutcome:{finalDecision:'denied'}}], [call,{effectStatus:undefined}],
    [change(1,'weight'),{}], [{...call,input:{...call.input,dry_run:true}},{}],
    [call,{codeEdit:{...metadata,bytes:-1}}], [call,{codeEdit:{...metadata,fingerprint:'no'}}],
    [call,{codeEdit:{...metadata,line:0}}], [call,{codeEdit:{...metadata,line:51}}],
    [{...call,input:{...call.input,codeEdit:metadata}},{codeEdit:undefined}]
  ]
  for (const [tool, overrides] of negatives) assert.equal(result(tool, overrides), fake)
  for (const path of ['../escape.js','/path/x.js','C:\\project\\x.js','//share/x.js','x.js\nINSTRUCTION','./other.js']) {
    assert.equal(result({...call,input:{file_path:path}},{codeEdit:{...metadata,source:path}}), fake)
  }
  summary.push({scope:'projection', invalidClaimsIgnored:negatives.length, invalidPathsIgnored:6})
}

async function verify(protocol) {
  const id = 'coding-' + protocol
  const f = await fixture(id, sources, text)
  const meta = { ...f.runtime.meta, engine: protocol === 'messages' ? 'anthropic' : 'openai' }
  const events = [], sends = [], results = [], local = []
  const observe = event => events.push(event)
  const engine = protocol === 'messages'
    ? new AnthropicEngine(meta, observe, undefined, 0, { requiresThinkingSignature: () => false })
    : new OpenAIEngine(meta, observe)
  // The existing harness records each invocation against its own isolated
  // run. Keep the provider's call IDs aligned with those real ledger entries.
  const callId = i => 'test-' + id + '-' + (i+1)
  const runtime = Object.create(f.runtime)
  runtime.executeToolWithPermission = async (name, input, toolId) => {
    assert.equal(toolId, callId(local.length))
    assert.deepEqual({name,input}, steps[local.length])
    const result = await f.call(name, input)
    local.push(result)
    return result
  }
  engine.nativeToolRuntime = runtime
  const controller = new AbortController()
  if (protocol === 'messages') {
    const turn = [{role:'user',content:[{type:'text',text}]}]
    for (const [i, step] of steps.entries()) {
      const toolUse = {...step, type:'tool_use', id:callId(i)}
      const response = {stopReason:'tool_use', contentBlocks:[toolUse]}
      const offered = new Set(f.tools().map(t=>t.name))
      assert.equal(await engine.handleMessageResult(response, {}, offered, i, turn, controller), false)
      const result = turn.at(-1).content[0]
      assert.equal(result.type, 'tool_result')
      assert.equal(result.tool_use_id, callId(i))
      assert.equal(result.is_error, i===4)
      results.push(result.content)
    }
    const ledger = [{kind:'user-message',text}, ...events, {kind:'turn-result',isError:false,subtype:'success'}]
      .map((event,i)=>({seq:i+1,event}))
    const before = JSON.stringify(ledger)
    const history = rebuildAnthropicHistory(ledger, () => assert.fail('Unexpected image'))
    assert.deepEqual(history, turn)
    assert.equal(JSON.stringify(ledger), before)
    // Legacy entries have no scoped marker. Matching by output text or a
    // model-invented tool argument would incorrectly hide a real read.
    const legacy = structuredClone(ledger)
    const prior = legacy.find(x=>x.event.toolUseId===callId(1)&&x.event.kind==='tool-result')
    delete prior.event.codeEdit
    const oldResult = rebuildAnthropicHistory(legacy, () => null).flatMap(row=>row.content)
      .find(block=>block.tool_use_id===callId(1))
    assert.equal(oldResult.content, local[1].output)
  } else {
    engine.fetchWithRetry = async (_url, init, _signal, _auth, consume) => {
      const i = sends.length
      sends.push(JSON.parse(init.body))
      assert(i <= steps.length)
      const action = steps[i]
      const fn = action && { name:action.name, arguments:JSON.stringify(action.input) }
      const reply = protocol === 'chat'
        ? { choices:[action
          ? {finish_reason:'tool_calls',message:{role:'assistant',tool_calls:[{id:callId(i),type:'function',function:fn}]}}
          : {finish_reason:'stop',message:{role:'assistant',content:'Recorded.'}}] }
        : action ? { status:'completed',output:[{...fn,type:'function_call',call_id:callId(i)}] }
          : {status:'completed',output_text:'Recorded.'}
      return consume(Response.json(reply), () => {})
    }
    if (protocol === 'chat') await engine.runChatCompletion(payload, controller, auth)
    else await engine.runResponsesLoop(payload, controller, auth)
    assert.equal(sends.length, steps.length + 1)
    for (const [i, step] of steps.entries()) {
      const body = sends[i + 1]
      const wire = body.messages ?? body.input
      const matching = wire.filter(x => x.tool_call_id===callId(i) || x.call_id===callId(i) ||
        x.tool_calls?.some(c=>c.id===callId(i)))
      assert.equal(matching.length, 2)
      const fn = matching[0].tool_calls?.[0]?.function ?? matching[0]
      assert.equal(fn.name, step.name)
      assert.deepEqual(JSON.parse(fn.arguments), step.input)
      assert.equal(matching[1].role ?? matching[1].type, protocol==='chat'?'tool':'function_call_output')
      results.push(matching[1].content ?? matching[1].output)
      const offered = sends[i].tools.map(t => t.function ?? t)
      assert.deepEqual(offered.map(t=>t.name), [step.name])
      assert.doesNotMatch(JSON.stringify(offered), /synthetic read|weight|factor/)
    }
  }
  assert.equal(local.length, steps.length)
  const stored = events.filter(event => event.kind==='tool-result')
  assert.equal(stored.length, steps.length)
  let localBytes = 0, projectedBytes = 0
  for (const [i, step] of steps.entries()) {
    assert.equal(stored[i].toolUseId, callId(i))
    assert.equal(stored[i].content, local[i].output)
    if (step.name==='read_file') {
      assert.equal(results[i], local[i].output)
      assert.equal(stored[i].codeEdit, undefined)
      const parsed = JSON.parse(results[i])
      assert.equal(parsed.source, step.input.path)
      assert.equal(parsed.material, [0,3].includes(i) ? sources[step.input.path] : f.disk(step.input.path))
      continue
    }
    if (i===4) {
      assert.equal(stored[i].isError,true)
      assert.equal(results[i], local[i].output)
      assert.equal(stored[i].codeEdit, undefined)
      assert.match(results[i], /重试一次/)
      continue
    }
    assert.equal(stored[i].effectStatus, 'confirmed')
    assert.match(stored[i].content, /Diff:/)
    assert.deepEqual(stored[i].codeEdit, local[i].codeEdit)
    assert(!results[i].includes(f.cwd))
    assert.doesNotMatch(results[i], /[\\:]\\|Diff:|backup|level|synthetic read/)
    const file = step.input.file_path, data = f.disk(file)
    assert.deepEqual(JSON.parse(results[i]), { tool:'search_replace',status:'confirmed', file, line:2,
      bytes:Buffer.byteLength(data),sha256Prefix:hash(data).slice(0,12),readbackRequired:true,testsRun:false })
    localBytes += Buffer.byteLength(stored[i].content)
    projectedBytes += Buffer.byteLength(results[i])
  }
  const observed = [{ kind:'user-message', text, messageId:payload.messageId }, ...events].map((event,i)=>({event,seq:i+1}))
  const targets = new Map([1,5].map(i=>[callId(i),hash(files[i===1?0:1])]))
  const index = buildConfirmedToolReplayIndex(observed, payload.messageId, targets)
  assert.equal(index.size, 2)
  for (const entry of index.values()) {
    const original = stored.find(event=>event.toolUseId===entry.toolUseId)
    assert.equal(entry.resultDigest, hash(original.content))
  }
  assert.equal(f.receipt().confirmed,2)
  assert.equal(f.receipt().failed,1)
  assert.deepEqual(f.receipt().codeReview,{verified:2,total:2})
  assert.equal(f.runtime.fileReplyProblem(),undefined)
  assert.equal(f.disk(files[1]),sources[files[1]].replace('return level;', 'return level + factor;'))
  assert(projectedBytes < localBytes)
  summary.push({protocol, calls:local.length, fullReads:4, confirmed:2, failures:1,
    originalWriteResultBytes:localBytes, modelWriteResultBytes:projectedBytes})
}

;(async () => {
  projectionBoundary()
  for (const protocol of ['chat','responses','messages']) await verify(protocol)
  console.log(JSON.stringify({suite:'r404-coding-protocol', transport:'in-memory', summary}))
})().catch(error => { console.error(error); process.exitCode=1 })
