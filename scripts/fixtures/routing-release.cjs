'use strict'
// Called only in the offline per-process routing suite. Inject exactly one
// failed rename at the disposable ledger, after the reservation has succeeded.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { startPersistedModelAttempt, completePersistedModelAttempt } = require('../../src/main/task/model-attempt-api.ts')
const { isModelAttemptPersistenceError } = require('../../src/main/task/model-attempt-runtime.ts')

const modes = ['release-ok', 'release-storage', 'release-double', 'release-start']
function inject(engine, messages, root, mode) {
  assert(modes.includes(mode))
  const tracker = messages ? engine.dependencies.modelAttempts : engine.modelAttempts
  const method = messages ? 'execute' : 'fetch'
  const filename = join(root, 'request-budget-reservations.json')
  const rename = fs.renameSync
  const send = tracker[method].bind(tracker)
  const startFailed = mode === 'release-start'
  const double = mode === 'release-double'
  const injected = mode !== 'release-ok'
  let id, observed, faults = 0, completions = 0, starts = 0
  tracker[method] = async (...args) => {
    try { return await send(...args) }
    catch (error) { observed = error; throw error }
  }
  tracker.dependencies = {
    start: async (...args) => {
      starts++
      id = args[0].id
      const row = startFailed ? undefined : await startPersistedModelAttempt(...args)
      void engine.interrupt()
      if (injected) {
        fs.renameSync = (...names) => {
          if (names[1] !== filename) return rename(...names)
          fs.renameSync = rename
          faults++
          throw Error('SYNTHETIC_PRIVATE_PATH')
        }
      }
      if (startFailed) throw Error('start failed')
      return row
    },
    complete: async (...args) => {
      completions++
      if (double) throw Error('completion failed')
      return completePersistedModelAttempt(...args)
    }
  }
  return {
    restore() { fs.renameSync = rename },
    check({ final, attempts, events, calls }) {
      assert.equal(starts, 1)
      assert.equal(completions, startFailed ? 0 : 1)
      assert.equal(faults, Number(injected))
      assert.equal(calls.length, 0)
      assert.equal(final.isError, true)
      assert(!events.some(e => ['failover', 'text-delta', 'assistant-message'].includes(e.kind)))
      assert.equal(attempts.length, startFailed ? 0 : 1)
      if (!startFailed) {
        assert.equal(attempts[0].id, id)
        assert.equal(attempts[0].status, double ? 'started' : 'cancelled')
        assert.equal(attempts[0].costUsd, double ? undefined : 0)
      }
      const entries = JSON.parse(fs.readFileSync(filename, 'utf8')).reservations.filter(r => r.id === 'model:' + id)
      assert.equal(entries.length, 1)
      assert.equal(entries[0].status, injected ? 'reserved' : 'released')
      assert.equal(entries[0].actualUsd, injected ? undefined : 0)
      assert.equal(final.subtype, injected ? 'ledger-error' : 'interrupted')
      if (!injected) return
      assert.match(final.resultText, /账本.*失败/)
      assert.match(final.resultText, /请求未发送.*预算预留.*核对/)
      assert.doesNotMatch(final.resultText, /已释放|未计费|released|no charge|SYNTHETIC_PRIVATE_PATH/i)
      assert(isModelAttemptPersistenceError(observed))
      assert.equal(observed.operationStarted, false)
      assert.equal(observed.attemptId, id)
      assert.equal(observed.phase, startFailed ? 'start' : 'complete')
      if (startFailed || double) {
        assert(observed.cause instanceof AggregateError)
        assert.equal(observed.cause.errors.length, 2)
        assert(isModelAttemptPersistenceError(observed.cause.errors[0]))
        assert.equal(observed.cause.errors[1].message, 'SYNTHETIC_PRIVATE_PATH')
      }
    }
  }
}
module.exports = { modes, inject }
