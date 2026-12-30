// Fake handles only. No OS process listing, browser or real signals.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { closeRendererFixture } from './fixtures/desktop-renderer-lifecycle.mjs'

const shell = resolve('synthetic-shell/chrome-headless-shell.exe')
const pending = () => new Promise(() => {})
function fixture(options = {}) {
  const calls = []
  const child = Object.assign(new EventEmitter(), {
    pid: process.pid + 1, spawnfile: shell, exitCode: null, signalCode: null, killed: false,
    kill(signal) {
      calls.push(signal)
      this.killed = true
      queueMicrotask(() => { this.signalCode = signal; this.emit('exit', null, signal) })
      return true
    },
    ...options.child
  })
  const page = {
    isClosed: () => Boolean(options.closed),
    close: async ({ runBeforeUnload }) => {
      assert.equal(runBeforeUnload, false)
      calls.push('page')
      if (options.block === 'page') return pending()
    }
  }
  const browser = {
    process: () => child,
    close: async () => {
      calls.push('browser')
      if (options.block === 'browser') return pending()
      child.exitCode = options.exitCode ?? 0
    }
  }
  return { calls, close: () => closeRendererFixture(browser, page, shell, 20) }
}

test('normal shutdown closes the fixture page before the direct browser child', async () => {
  const run = fixture()
  const result = await run.close()
  assert.deepEqual(run.calls, ['page', 'browser'])
  assert.ok(result.ok && result.exited && !result.forced)
})
test('a page timeout stays failed even when the browser exits normally', async () => {
  const run = fixture({ block: 'page' })
  const result = await run.close()
  assert.deepEqual(run.calls, ['page', 'browser'])
  assert.deepEqual(result.issues, [{ phase: 'page', code: 'ETIMEDOUT' }])
  assert.ok(!result.ok && result.exited && !result.forced)
})
test('a hung approved fixture is retired but never counted as passing', async () => {
  const run = fixture({ block: 'browser', closed: true })
  const result = await run.close()
  assert.deepEqual(run.calls, ['browser', 'SIGTERM'])
  assert.deepEqual(result.issues, [{ phase: 'browser', code: 'ETIMEDOUT' }])
  assert.ok(!result.ok && result.exited && result.forced)
})
for (const [name, child] of Object.entries({
  differentExecutable: { spawnfile: resolve('other/chrome-headless-shell.exe') },
  self: { pid: process.pid },
  missingIdentity: { pid: undefined },
  alreadyExited: { exitCode: 0 },
  alreadySignalled: { killed: true }
})) {
  test('never signal ' + name, async () => {
    const run = fixture({ block: 'browser', child })
    const result = await run.close()
    assert.deepEqual(run.calls, ['page', 'browser'])
    assert.ok(!result.ok && !result.forced)
  })
}
test('abnormal browser exit invalidates successful assertions', async () => {
  const run = fixture({ exitCode: 7 })
  const result = await run.close()
  assert.deepEqual(result.issues, [{ phase: 'child', code: 'ABNORMAL_EXIT' }])
  assert.equal(result.ok, false)
})
