'use strict'
// Windows and Linux lock-state tests using the actual TypeScript module.
// Every file operation performed by the test subject uses in-memory fixtures.
// No entry point, credentials, workspace data, elevated permissions or real timers.
const assert = require('node:assert/strict')
const { readFileSync, constants } = require('node:fs')
const { join } = require('node:path')
const { compileFunction } = require('node:vm')
const { transformSync } = require('esbuild')
const source = join(__dirname, '..', 'src', 'main', 'project-workspace')

function compile(name) {
  const text = readFileSync(join(source, name + '.ts'), 'utf8')
  const { code } = transformSync(text, { loader: 'ts', format: 'cjs', target: 'node20' })
  return compileFunction(code, ['module', 'require', 'process', 'Date', 'setTimeout'])
}
const lockModule = compile('ledger-shadow-lock')
const errors = { exports: {} }
compile('errors')(errors)
const lockPath = 'fixture/command-write.lock'
const owner = { schemaVersion: 1, pid: 18, token: 'other', createdAt: 1 }
const failure = (code, syscall) => Object.assign(new Error('fixture ' + code), { code, syscall })

function testLock(options, counters) {
  let ticks = 0
  let content = options.held ? JSON.stringify(owner) : null
  const clock = { now: () => 1000 + ticks }
  function wait(done, ms) {
    assert.equal(ms, 20)
    counters.waits++
    ticks += options.oversleep || counters.inspections ? 60001 : ms
    queueMicrotask(done)
  }
  function fault(stage) {
    if (options.fault === stage) throw failure(options.code || 'EPERM', stage)
  }
  const io = {
    async mkdir(path) { assert.equal(path, 'fixture') },
    async open(path, flags, mode) {
      assert.equal(path, lockPath)
      assert.equal(flags, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY)
      assert.equal(mode, 0o600)
      counters.opens++
      if (counters.opens <= options.deny) {
        ticks += options.spent || 0
        throw failure(options.code || 'EPERM', options.syscall || 'open')
      }
      if (content !== null) throw failure('EEXIST', 'open')
      content = ''
      return {
        async writeFile(value) {
          counters.writes++
          fault('write')
          content = value
        },
        async sync() { fault('sync') },
        async close() { fault('close') }
      }
    },
    async readFile(path) {
      assert.equal(path, lockPath)
      assert.notEqual(content, null)
      return content
    },
    async lstat(path) {
      counters.inspections++
      assert.equal(path, lockPath)
      return { isFile: () => true, isSymbolicLink: () => false, mtimeMs: clock.now() }
    },
    async unlink(path) {
      counters.removals++
      assert.equal(path, lockPath)
      assert.equal(JSON.parse(content).token, 'mine')
      assert.equal(counters.callbacks, 1)
      content = null
    }
  }
  function local(name) {
    if (name === 'node:crypto') return { randomUUID: () => 'mine' }
    if (name === 'node:fs/promises') return io
    if (name === 'node:fs') return { constants }
    if (name === 'node:path') return require(name)
    if (name === './errors') return errors.exports
    throw new Error('Unexpected module ' + name)
  }
  const mod = { exports: {} }
  const runtime = {
    pid: 17, platform: options.platform || 'win32',
    kill(pid, signal) { assert.equal(signal, 0); assert([17, 18].includes(pid)); return true }
  }
  lockModule(mod, local, runtime, clock, wait)
  return async () => {
    try {
      await mod.exports.withProjectWorkspaceLedgerShadowLock(lockPath, clock.now, async () => {
        counters.callbacks++
        assert.deepEqual(JSON.parse(content), { schemaVersion: 1, pid: 17, token: 'mine', createdAt: clock.now() })
        fault('callback')
      })
    } catch (error) {
      if (!['EPERM','EEXIST','EACCES','ENOENT','ledger_shadow_lock_timeout'].includes(error.code)) throw error
      counters.error = error.code
    }
    if (options.held) assert.equal(content, JSON.stringify(owner))
    if (counters.callbacks) assert.equal(content, null)
  }
}

const timeout = 'ledger_shadow_lock_timeout'
const cases = [
  ['clean', {}, null, 1, 1, 1, 0],
  ['one transient open', { deny: 1 }, null, 2, 1, 1, 1],
  ['two transient opens', { deny: 2 }, null, 3, 1, 1, 2],
  ['persistent denial', { deny: 5 }, 'EPERM', 3, 0, 0, 2],
  ['deadline too close', { deny: 1, spent: 59995 }, 'EPERM', 1, 0, 0, 0],
  ['deadline crossed asleep', { deny: 1, oversleep: true }, timeout, 1, 0, 0, 1],
  ['wrong syscall', { deny: 1, syscall: 'write' }, 'EPERM', 1, 0, 0, 0],
  ['Linux', { deny: 1, platform: 'linux' }, 'EPERM', 1, 0, 0, 0],
  ['access denied', { deny: 1, code: 'EACCES' }, 'EACCES', 1, 0, 0, 0],
  ['missing directory', { deny: 1, code: 'ENOENT' }, 'ENOENT', 1, 0, 0, 0],
  ['existing owner', { held: true }, timeout, 1, 0, 0, 1],
  ['existing owner after retry', { held: true, deny: 1 }, timeout, 2, 0, 0, 2]
]
for (const code of ['EEXIST', 'EPERM']) {
  for (const fault of ['write', 'sync', 'close', 'callback']) {
    cases.push([code + ' in ' + fault, { fault, code }, code, 1, 1, Number(fault === 'callback'), 0])
  }
}

async function main() {
  const rows = []
  for (const [name, options, error, opens, writes, callbacks, waits] of cases) {
    const counters = { opens: 0, writes: 0, callbacks: 0, waits: 0, inspections: 0, removals: 0, error: null }
    await testLock(options, counters)()
    const expected = { opens, writes, callbacks, waits, inspections: Number(!!options.held), removals: callbacks, error }
    const ok = Object.keys(expected).every(key => counters[key] === expected[key])
    rows.push({ name, ok, counters })
  }
  const passed = rows.filter(row => row.ok).length
  console.log(JSON.stringify({ passed, total: rows.length, rows }, null, 2))
  if (passed !== cases.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 1 })
