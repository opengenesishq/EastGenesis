'use strict'

// Reproduce a second restriction when replacing the first denial fails.
// The same three durable stores are reopened in another offline Node process.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { Module } = require('node:module')
const { join, resolve, relative, sep } = require('node:path')
const { execFileSync } = require('node:child_process')
const { isDeepStrictEqual: same } = require('node:util')
const replaceFixtureMarker = require('./lib/r404-memory-swap.cjs')
const before = process.argv.includes('--before')
const base = '77e9d92c'
const repo = resolve(__dirname, '..')
const restart = process.env.R404_ROLLBACK_ROOT
const offline = require('./lib/r404-context-recovery.cjs')('memory-rollback', restart ? { root: restart } : {})
const { root } = offline
Object.assign(process.env, {
  CAOGEN_HOME: root, CAOGEN_MEMORY_DIR: join(root, 'memory'), CAOGEN_LEARNING_DIR: join(root, 'learning')
})
delete process.env.CAOGEN_TEMPORARY_PROFILE_ID
require('tsx/esm/api').register()
const loaded = new Set()
const modules = ['transaction', 'pending'].map(x => 'src/main/memory/memory-preference-' + x + '.ts')
if (before) {
  const { transformSync } = require('esbuild')
  const old = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = relative(repo, file).split(sep).join('/')
    if (!modules.includes(key)) return old(mod, file)
    const input = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    loaded.add(key)
    mod._compile(transformSync(input, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const { preparationSessionKey } = require('../src/main/data-lifecycle/preparation-data-files')
const { persistMemoryPreferences } = require('../src/main/memory/memory-preference-transaction')
const { currentTaskMemoryPreferences } = require('../src/main/memory/memory-preferences')
const { writeActiveSessionRegistry } = require('../src/main/session-active-registry')
const { activeSessionRecordsFromDocument } = require('../src/main/active-session-registry-format')
const { sessionHistoryEntry } = require('../src/main/session-history-entry')
const { listHistory, upsertHistory } = require('../src/main/history')
const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
const granted = { useSharedMemory: true, contributeSharedMemory: true }
const denied = { useSharedMemory: false, contributeSharedMemory: false }
const readOnly = { ...granted, useSharedMemory: false }
const writeOnly = { ...granted, contributeSharedMemory: false }
const all = ['active', 'history', 'snapshot']
const samples = [
  ['read-to-both', readOnly, all],
  ['write-to-both', writeOnly, all],
  ['partial-active', readOnly, ['active']],
  ['partial-history', readOnly, ['history']],
  ['partial-snapshot', readOnly, ['snapshot']],
  ['stored-by-all', readOnly, []],
  ['already-covered', denied, all],
  ['identity-changed', denied, all, true]
]
const rows = []
const record = (label, pass, detail) => rows.push({ label, pass: Boolean(pass), detail })
const active = () => activeSessionRecordsFromDocument(JSON.parse(fs.readFileSync(join(root, 'active-sessions.json'), 'utf8')))
const marker = id => join(root, 'private', 'memory-preference-pending', preparationSessionKey(id) + '.json')
const content = id => fs.readFileSync(marker(id), 'utf8')
const effective = meta => currentTaskMemoryPreferences(meta).effective
const failure = async fn => {
  try { await fn() } catch (error) { return error.message }
  assert.fail('injected failure did not run')
}

async function seed() {
  const registered = new Map()
  for (const [id, old, failed, replace] of samples) {
    const meta = { id, sdkSessionId: id, createdAt: Date.now(), workspaceId: id + '-project', cwd: root,
      status: 'idle', title: 'same', providerId: 'offline', model: 'sample', engine: 'openai', routingScope: 'fixed',
      taskStrategy: 'execute', permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
      usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0, memoryOverrides: granted }
    let block = []
    const fault = name => { if (block.includes(name)) throw Error('fault at ' + name) }
    const stores = {
      current: () => true,
      active() {
        fault('active')
        registered.set(id, structuredClone(meta))
        writeActiveSessionRegistry([...registered.values()], true)
      },
      history() { fault('history'); upsertHistory(sessionHistoryEntry(meta)) },
      async snapshot() {
        fault('snapshot')
        await saveTaskSnapshot(buildTaskSnapshot({ meta, transcript: [], lastSeq: 0, eventCount: 0, reason: 'important-event' }), root)
      }
    }
    stores.active()
    stores.history()
    await stores.snapshot()
    block = all
    await failure(() => persistMemoryPreferences(root, meta, old, stores))
    const previous = content(id)
    const initial = JSON.parse(previous)
    assert.equal(initial.denied, (!old.useSharedMemory ? 1 : 0) | (!old.contributeSharedMemory ? 2 : 0))
    const rename = fs.promises.rename
    let attempts = 0, swapped = false
    fs.promises.rename = async (from, to) => {
      if (to !== marker(id)) return rename(from, to)
      attempts++
      if (replace) {
        await replaceFixtureMarker(root, to, previous, rename)
        swapped = true
      }
      throw Object.assign(Error('failed replacing denial'), { syscall: 'rename', code: 'EIO' })
    }
    Module.syncBuiltinESMExports()
    block = failed
    let message
    try { message = await failure(() => persistMemoryPreferences(root, meta, denied, stores)) }
    finally { fs.promises.rename = rename; Module.syncBuiltinESMExports() }
    if (replace) assert.ok(swapped, 'outside writer did not publish the replacement')
    record(id + ' first file preserved', attempts === 1 && content(id) === previous && same(effective(meta), denied))
    const uncertain = replace || (failed.length > 0 && initial.denied !== 3)
    record(id + ' restart warning', message.includes('勿依赖重启') === uncertain, { uncertain, message })
  }
}

async function checkReopen() {
  for (const [id, old, failed] of samples) {
    const records = [active().find(m => m.id === id), listHistory().find(m => m.id === id), (await getTaskSnapshot(id, root)).meta]
    const restored = records.map(effective)
    record(id + ' actual reopen', restored.every((value, index) => same(value, failed.includes(all[index]) ? old : denied)), restored)
  }
}
;(async () => {
  if (restart) await checkReopen()
  else {
    await seed()
    execFileSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], {
      cwd: repo, windowsHide: true, encoding: 'utf8', timeout: 120000, env: { ...process.env, R404_ROLLBACK_ROOT: root }
    })
    const report = JSON.parse(fs.readFileSync(join(root, 'reopen.json'), 'utf8'))
    assert.equal(report.network, 0)
    rows.push(...report.rows)
  }
  offline.verify()
  if (before) assert.deepEqual([...loaded].sort(), [...modules].sort())
  const report = { revision: before ? base : 'worktree', network: offline.network(), rows }
  fs.writeFileSync(join(root, restart ? 'reopen.json' : 'result.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  if (restart) return
  assert.equal(rows.length, 24)
  const misses = rows.filter(r => !r.pass)
  console.log('Evidence ' + root)
  for (const row of misses) console.log('FAIL ' + row.label, row.detail)
  console.log('memory-rollback ' + (rows.length - misses.length) + '/' + rows.length + ' passed; network ' + offline.network())
  if (misses.length) process.exitCode = 1
})().catch(error => { console.error(root, error); process.exitCode = 1 })
