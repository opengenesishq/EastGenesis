'use strict'

// Exercise the real lock across Node processes. Only the parent owns the temp folder.
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const fs = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

async function worker(directory, id) {
  require('tsx/cjs')
  const { withProjectWorkspaceLedgerShadowLock: locked } =
    require('../src/main/project-workspace/ledger-shadow-lock.ts')
  const lock = join(directory, 'command-write.lock')
  const events = join(directory, 'events')
  for (let i = 0; i < 4; i++) {
    const key = id + '-' + i
    const shouldFail = i === 1
    let calls = 0
    const result = locked(lock, Date.now, async () => {
      assert.equal(++calls, 1)
      const before = JSON.parse(await fs.readFile(lock, 'utf8'))
      assert.equal(before.pid, process.pid)
      await fs.appendFile(events, 'enter ' + key + '\n')
      await delay(8)
      assert.deepEqual(JSON.parse(await fs.readFile(lock, 'utf8')), before)
      await fs.appendFile(events, 'exit ' + key + '\n')
      if (shouldFail) throw Object.assign(new Error('callback denied'), { code: 'EPERM' })
      return key
    })
    if (shouldFail) await assert.rejects(result, { message: 'callback denied', code: 'EPERM' })
    else assert.equal(await result, key)
    assert.equal(calls, 1)
  }
}

async function contention() {
  const dir = await fs.mkdtemp(join(tmpdir(), 'eastgenesis-lock-'))
  try {
    const children = [0, 1, 2, 3].map(id => new Promise((resolve, reject) => {
      const child = fork(__filename, [dir, String(id)], { windowsHide: true, timeout: 90000 })
      child.on('error', reject)
      child.on('exit', (code, signal) => code === 0 ? resolve() :
        reject(new Error('Lock worker ' + id + ' exited ' + (signal || code))))
    }))
    for (const child of await Promise.allSettled(children)) {
      if (child.status === 'rejected') throw child.reason
    }
    const rows = (await fs.readFile(join(dir, 'events'), 'utf8')).trim().split('\n')
    const seen = new Set()
    assert.equal(rows.length, 32)
    for (let i = 0; i < rows.length; i += 2) {
      assert.match(rows[i], /^enter [0-3]-[0-3]$/)
      const key = rows[i].slice(6)
      assert.equal(rows[i + 1], 'exit ' + key)
      assert(!seen.has(key))
      seen.add(key)
    }
    assert.deepEqual(await fs.readdir(dir), ['events'])
    console.log('PASS 4 processes, 16 serialized callbacks including 4 failures, no replay or leftover lock')
  } finally {
    await fs.rm(dir, { force: true, recursive: true })
  }
}

const run = process.send ? worker(process.argv[2], process.argv[3]) : contention()
run.catch(error => { console.error(error); process.exitCode = 1 })
