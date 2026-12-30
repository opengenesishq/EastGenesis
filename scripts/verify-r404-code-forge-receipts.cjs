'use strict'
// The normal executor holds the lifecycle lock. Exercise the receipt boundary
// itself with a second writer that does not participate in that lock.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { dirname, join, resolve, sep } = require('node:path')
const { Module, createRequire } = require('node:module')
const { Worker, workerData, parentPort } = require('node:worker_threads')
const { execFileSync } = require('node:child_process')
const { transformSync } = require('esbuild')
const repo = resolve(__dirname, '..')
const revision = '917f1b67f41e'
const before = process.argv.includes('--before')
const temp = join(repo, 'tmp', 'r404')
if (!workerData) fs.mkdirSync(temp, { recursive: true })
const root = workerData?.root ?? fs.realpathSync(fs.mkdtempSync(join(temp, 'code-forge-receipts-')))
for (const key of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = root
require('tsx/cjs')
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network disabled') }
const { stableValueDigest: digest } = require('../src/main/task/tool-idempotency.ts')
const receiptModule = 'src/main/code-forge/verification-evidence.ts'
const durableModule = 'src/main/durable-file.ts'
function compile(file) {
  const source = before
    ? execFileSync('git', ['show', revision + ':' + file], { cwd: repo, encoding: 'utf8', windowsHide: true })
    : fs.readFileSync(join(repo, file), 'utf8')
  return transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code
}
const compiled = workerData?.compiled ?? { [receiptModule]: compile(receiptModule), [durableModule]: compile(durableModule) }
function load(file, bindings) {
  const path = join(repo, file), mod = new Module(path), local = createRequire(path)
  mod.require = id => bindings[id] ?? local(id)
  mod._compile(compiled[file], path)
  return mod.exports
}
const gate = workerData ? new Int32Array(workerData.gate) : null
const args = { command: 'offline-fixture-command', recordVerification: true }
const failed = { ok: false, output: 'offline-failure-output', exitCode: 17, commandTermination: 'exited' }
const success = { ok: true, output: 'offline-success-output', exitCode: 0, commandTermination: 'exited' }
const id = { rootDir: root, sessionId: 'session-a', runId: 'run-a', toolUseId: 'tool-a' }
let injection, version = 1
const calls = []
function barrier(slot, required) {
  const value = Atomics.load(gate, slot)
  if (value < required) assert.notEqual(Atomics.wait(gate, slot, value, 15000), 'timed-out')
  assert.equal(Atomics.load(gate, slot), required)
}
function publish(op, from, to) {
  assert.ok(from.startsWith(root + sep) && to.startsWith(root + sep))
  assert.equal(dirname(from), dirname(to))
  assert.ok(fs.statSync(from).size > 0)
  calls.push(op)
  if (gate) {
    // Both real writers have flushed a temporary file. Publish failure first.
    Atomics.add(gate, 0, 1)
    Atomics.notify(gate, 0)
    barrier(0, 2)
    if (!workerData.first) barrier(1, 1)
  }
  injection?.(op, from, to)
  return fs[op](from, to)
}
const durable = load(durableModule, { 'node:fs': { ...fs,
  linkSync: (from, to) => publish('linkSync', from, to),
  renameSync: (from, to) => publish('renameSync', from, to),
  unlinkSync(path) { injection?.('unlinkSync', path); return fs.unlinkSync(path) }
} })
// No project reads, shell commands or repository writes. Keep the source
// observation deterministic while exercising production receipt validation.
const api = load(receiptModule, { '../durable-file': durable, './verification-source': {
  observeCodeForgeSourceVersion(cwd) {
    return { schemaVersion: 1, cwd, root, rootIdentity: digest(root), head: '0'.repeat(40),
      digest: digest(version), files: 1, scope: 'tracked-and-nonignored-untracked' }
  }
} })
const begin = binding => api.beginCodeForgeVerification(binding, root, args)
const finish = (binding, outcome) => api.finishCodeForgeVerification(begin(binding), outcome)
const directory = api.codeForgeVerificationDirectory(root, id.sessionId)
function context(binding, outcome) {
  const { sessionId, runId, toolUseId } = binding
  const execution = { id: 'exec', sessionId, runId, toolUseId, toolName: 'bash', finishedAt: Date.now(),
    status: outcome.ok ? 'succeeded' : 'failed', inputDigest: digest(args), outputDigest: digest(outcome.output),
    requestedEventId: 'request', resultEventId: 'result' }
  const request = { kind: 'assistant-message', blocks: [{ type: 'tool_use', name: 'bash', id: toolUseId, input: args }] }
  const result = { kind: 'tool-result', toolUseId, content: outcome.output, exitCode: outcome.exitCode,
    commandTermination: outcome.commandTermination, isError: !outcome.ok }
  return { rootDir: root, run: { id: runId, sessionId, toolExecutions: [execution] },
    transcript: [{ eventId: 'request', seq: 1, event: request }, { eventId: 'result', seq: 2, event: result }] }
}
function read(binding, outcome, record = context(binding, outcome)) {
  return api.collectCodeForgeVerification([binding.toolUseId], root, binding.sessionId, record).commands[0]
}
function worker() {
  try {
    let result
    try { finish(id, workerData.first ? failed : success) }
    catch (error) { result = { message: error.message, code: error.cause?.code ?? error.code } }
    const file = fs.readdirSync(directory).find(name => name.endsWith('.json'))
    parentPort.postMessage({ result, calls, file, bytes: file && fs.readFileSync(join(directory, file), 'utf8') })
  } finally {
    if (workerData.first) { Atomics.store(gate, 1, 1); Atomics.notify(gate, 1) }
  }
}
function start(gate, first) {
  return new Promise((accept, reject) => {
    const thread = new Worker(__filename, { workerData: { root, gate, first, compiled } })
    let report
    thread.once('message', message => { report = message })
    thread.once('error', reject)
    thread.once('exit', status => status || !report ? reject(Error('Receipt worker exited ' + status)) : accept(report))
  })
}
const checks = []
function check(name, run) {
  try { run(); checks.push({ name, ok: true }) }
  catch (error) { checks.push({ name, ok: false, error: error.message.slice(0, 240) }) }
}
async function main() {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const gate = new SharedArrayBuffer(8)
  const [winner, late] = await Promise.all([start(gate, true), start(gate, false)])
  const file = join(directory, winner.file)
  const original = JSON.parse(winner.bytes)
  check('first complete receipt stores the failed command', () => {
    assert.equal(winner.result, undefined)
    assert.equal(original.ok, false)
    assert.equal(original.exitCode, 17)
  })
  check('both contenders use a single exclusive publication', () => {
    assert.deepEqual(winner.calls, ['linkSync'])
    assert.deepEqual(late.calls, ['linkSync'])
  })
  check('later success cannot overwrite the first failure', () => {
    assert.equal(late.result?.code, 'EEXIST')
    assert.match(late.result.message, /已有冻结验证记录/)
  })
  check('first bytes are unchanged after the conflicting write', () => {
    assert.equal(digest(late.bytes), digest(winner.bytes))
  })
  check('only one final file survives both writers', () => assert.deepEqual(fs.readdirSync(directory), [winner.file]))
  check('original failed audit still replays', () => assert.equal(read(id, failed).status, 'failed'))
  check('later success is ineligible', () => assert.equal(read(id, success).status, 'skipped'))
  check('existing file blocks an ordinary duplicate before publication', () => {
    assert.throws(() => finish(id, success), /已有冻结验证记录/)
    assert.equal(calls.length, 0)
  })

  const good = { ...id, runId: 'run-b' }
  finish(good, success)
  const record = JSON.parse(fs.readFileSync(join(directory, fs.readdirSync(directory).find(name => name !== winner.file)), 'utf8'))
  check('different run can store and replay success', () => {
    const result = read(good, success)
    assert.equal(result.status, 'passed')
    assert.equal(result.evidenceDigest, record.digest)
  })
  check('receipt contains no command or output text', () => {
    for (const text of [args.command, failed.output, success.output]) {
      assert.ok(!winner.bytes.includes(text) && !JSON.stringify(record).includes(text))
    }
  })
  check('different session cannot reuse a receipt', () => {
    assert.equal(read({ ...good, sessionId: 'session-b' }, success).status, 'skipped')
  })
  check('changed source invalidates prior success', () => {
    version++
    try { assert.equal(read(good, success).status, 'skipped') } finally { version-- }
  })
  check('edited transcript does not pass audit', () => {
    const edited = context(good, success)
    edited.transcript[1].event.content += ' edited'
    assert.equal(read(good, success, edited).status, 'skipped')
  })
  check('missing Effect still blocks success', () => {
    const missing = context(good, success)
    missing.run.toolExecutions[0].effectId = 'missing-effect'
    assert.equal(read(good, success, missing).status, 'skipped')
  })
  check('damaged receipt fails audit and remains protected from replacement', () => {
    const damaged = { ...id, toolUseId: 'damaged' }, previous = fs.readdirSync(directory)
    finish(damaged, success)
    const path = join(directory, fs.readdirSync(directory).find(name => !previous.includes(name)))
    const changed = { ...JSON.parse(fs.readFileSync(path, 'utf8')), digest: 'damaged' }
    fs.writeFileSync(path, JSON.stringify(changed))
    assert.equal(read(damaged, success).status, 'skipped')
    assert.throws(() => finish(damaged, failed), /已有冻结验证记录/)
    assert.equal(fs.readFileSync(path, 'utf8'), JSON.stringify(changed))
  })
  check('a preexisting foreign file is never overwritten or deleted', () => {
    const foreign = { ...id, toolUseId: 'foreign' }
    let target
    injection = (op, from, to) => {
      if (op === 'unlinkSync') return
      target = to
      fs.writeFileSync(to, 'unrelated-content', { flag: 'wx' })
    }
    try { assert.throws(() => finish(foreign, success), /已有冻结验证记录/) } finally { injection = undefined }
    assert.equal(fs.readFileSync(target, 'utf8'), 'unrelated-content')
    assert.equal(read(foreign, success).status, 'skipped')
  })
  check('unsupported links fail without a rename fallback or leaked temporary file', () => {
    const unsupported = { ...id, toolUseId: 'unsupported' }
    const previous = fs.readdirSync(directory), count = calls.length
    const fault = Object.assign(Error('link unavailable'), { code: 'ENOTSUP', syscall: 'link' })
    injection = op => { if (op === 'linkSync') throw fault }
    try { assert.throws(() => finish(unsupported, success), error => error === fault) } finally { injection = undefined }
    assert.deepEqual(calls.slice(count), ['linkSync'])
    assert.deepEqual(fs.readdirSync(directory), previous)
    assert.equal(read(unsupported, success).status, 'skipped')
  })
  check('unknown errors and unrelated EEXIST faults are preserved as-is', () => {
    const unknown = { ...id, toolUseId: 'unknown' }, previous = fs.readdirSync(directory)
    for (const fault of [Error('no code'), Object.assign(Error('unexpected EEXIST'), { code: 'EEXIST', syscall: 'open' })]) {
      injection = () => { throw fault }
      try { assert.throws(() => finish(unknown, success), error => error === fault) } finally { injection = undefined }
      assert.deepEqual(fs.readdirSync(directory), previous)
      assert.equal(read(unknown, success).status, 'skipped')
    }
  })
  check('cleanup failure cannot undo the first link or allow replacement', () => {
    const cleanup = { ...id, toolUseId: 'cleanup' }
    const fault = Object.assign(Error('unlink interrupted'), { code: 'EPERM', syscall: 'unlink' })
    injection = op => { if (op === 'unlinkSync') throw fault }
    try { assert.throws(() => finish(cleanup, failed), error => error === fault) } finally { injection = undefined }
    assert.throws(() => finish(cleanup, success), /已有冻结验证记录/)
    assert.equal(read(cleanup, failed).status, 'failed')
    assert.equal(read(cleanup, success).status, 'skipped')
  })
  check('all temporary files are gone', () => assert.deepEqual(fs.readdirSync(directory).filter(n => n.endsWith('.tmp')), []))
  const failures = checks.filter(check => !check.ok)
  console.log(JSON.stringify({ revision: before ? revision : 'worktree', root, total: checks.length,
    passed: checks.length - failures.length, checks }, null, 2))
  if (failures.length) process.exitCode = 1
}
if (workerData) worker()
else main().catch(error => { console.error(error); process.exitCode = 1 })
