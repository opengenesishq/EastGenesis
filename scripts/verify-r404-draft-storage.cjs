'use strict'
// Node only. Real files and SessionInputService with injected publication
// failures. No user profile, renderer, ledger API, model or external transport.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve, dirname, sep } = require('node:path')
const { createRequire, Module } = require('node:module')
const { execFileSync, spawnSync } = require('node:child_process')
const { transformSync } = require('esbuild')
const repository = resolve(__dirname, '..')
const temp = join(repository, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const root = fs.mkdtempSync(join(temp, 'draft-storage-'))
for (const key of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = root
require('tsx/cjs')
let network = 0
global.fetch = require('node:net').Socket.prototype.connect = () => { network++; throw Error('Network disabled') }
const revision = '6280d82dcb66'
const before = process.argv.includes('--before')
const results = [], sources = new Map()
// Run the unchanged original gate in ten independent processes. A pending
// Promise alone does not keep Node alive. Require the terminal count as well.
function followUpRounds() {
  const script = 'scripts/session-follow-up-required.ts'
  const files = ['src/main/durable-file.ts', 'src/main/task/session-input-service.ts']
  if (before) files.forEach((file, i) => fs.writeFileSync(join(root, i + '.before'),
    execFileSync('git', ['show', revision + ':' + file], { cwd: repository, windowsHide: true }), { flag: 'wx' }))
  const loadBefore = `
    const fs = require('node:fs'), path = require('node:path'), read = fs.readFileSync
    const overrides = new Map(${JSON.stringify(files)}.map((file, i) =>
      [path.resolve(file), path.join(process.env.TMP, i + '.before')]))
    fs.readFileSync = (file, ...args) => {
      if (!overrides.has(file)) return read(file, ...args)
      const previous = overrides.get(file)
      overrides.delete(file)
      return read(previous, ...args)
    }
    require('./${script}')
    if (overrides.size) throw Error('Baseline not loaded')
  `
  const rounds = []
  for (let round = 1; round <= 10; round++) {
    const start = performance.now()
    const child = spawnSync(process.execPath, ['--import', 'tsx', ...(before ? ['-e', loadBefore] : [script])], {
      cwd: repository, encoding: 'utf8', windowsHide: true, timeout: 30000
    })
    const ms = Math.round(performance.now() - start)
    const output = [child.stdout, child.stderr, child.error?.message].filter(Boolean).join('\n')
    fs.writeFileSync(join(root, 'round-' + round + '.log'), output, { flag: 'wx' })
    const checks = output.match(/^PASS /gm)?.length ?? 0
    const ok = child.status === 0 && checks === 8 && /^session-follow-up: 8\/8 passed/m.test(output)
    rounds.push({ round, ms, checks, status: child.status, eperm: /EPERM/.test(output), ok })
  }
  console.log(JSON.stringify({ revision: before ? revision : 'worktree', root,
    passed: rounds.filter(row => row.ok).length, total: rounds.length, rounds }, null, 2))
  if (rounds.some(row => !row.ok)) process.exitCode = 1
}
const runtime = createRequire(join(repository, 'src/main/task/session-input-service.ts'))
const { withDataLifecycleMutation, lifecycleLockPath } = runtime('../data-lifecycle/data-lifecycle-mutation-lock')
const { acquireFileLock, releaseFileLock } = runtime('../digital-worker/persistence')
const { SessionFollowUpCoordinator } = runtime('./session-follow-up-coordinator')
const { pauseSessionFollowUps } = runtime('./session-follow-up-gate')
function load(file, mocks, platform = 'win32') {
  const path = join(repository, file), mod = new Module(path), local = createRequire(path)
  mod.require = id => mocks[id] ?? local(id)
  const key = file + platform
  if (!sources.has(key)) {
    const source = before
      ? execFileSync('git', ['show', revision + ':' + file], { cwd: repository, encoding: 'utf8', windowsHide: true })
      : fs.readFileSync(path, 'utf8')
    sources.set(key, transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24',
      define: { 'process.platform': JSON.stringify(platform) } }).code)
  }
  mod._compile(sources.get(key), path)
  return mod.exports
}
function fault(code, syscall = 'rename') {
  return Object.assign(Error('Injected file failure'), { code, syscall })
}
function fixture(platform) {
  const dir = fs.mkdtempSync(join(root, 'case-'))
  const hooks = { attempts: 0, publications: 0, temp: '', first: fault('EPERM'), events: [] }
  const intercept = (a, b) => {
    assert.ok(resolve(a).startsWith(dir + sep) && resolve(b).startsWith(dir + sep))
    assert.equal(dirname(a), dirname(b))
    if (hooks.temp && !hooks.multiple) assert.equal(a, hooks.temp)
    hooks.temp = a
    hooks.attempts++
    hooks.beforeRename?.(a, b)
    hooks.publications++
  }
  const sync = { ...fs,
    openSync(path, ...args) { hooks.openPath = path; return fs.openSync(path, ...args) },
    closeSync(fd) { fs.closeSync(fd); hooks.afterClose?.(hooks.openPath) },
    mkdirSync(...args) { const created = fs.mkdirSync(...args); hooks.afterMkdir?.(); return created },
    renameSync(a, b) { intercept(a, b); return fs.renameSync(a, b) },
    rmSync(...args) { hooks.cleanup?.(); return fs.rmSync(...args) } }
  const asyncFs = { ...fs.promises,
    async open(path, ...args) {
      const handle = await fs.promises.open(path, ...args)
      const close = handle.close.bind(handle)
      handle.close = async () => { await close(); hooks.afterClose?.(path) }
      return handle
    },
    async mkdir(...args) { const created = await fs.promises.mkdir(...args); hooks.afterMkdir?.(); return created },
    async rename(a, b) { intercept(a, b); return fs.promises.rename(a, b) },
    async rm(...args) { hooks.cleanup?.(); return fs.promises.rm(...args) } }
  const api = load('src/main/durable-file.ts', { 'node:fs': sync, 'node:fs/promises': asyncFs }, platform)
  return { dir, hooks, api }
}
async function firstPublication() {
  for (const kind of ['sync', 'async', 'guarded']) for (const change of ['replace', 'edit']) {
    await check(kind + '-source-' + change + '-after-close', async () => {
      const { dir, hooks, api } = fixture()
      const target = join(dir, 'previous.json')
      fs.writeFileSync(target, 'old')
      let foreign
      hooks.afterClose = temp => {
        assert.ok(resolve(temp).startsWith(dir + sep) && temp.endsWith('.tmp'))
        foreign = temp
        if (change === 'replace') fs.renameSync(temp, temp + '.owned')
        fs.writeFileSync(temp, change === 'replace' ? 'bad' : 'changed-in-place')
      }
      const method = kind === 'sync' ? api.writeDurableFileSync : api.writeDurableFile
      await assert.rejects(async () => method(target, 'new', { requireUnchangedTarget: kind === 'guarded' }))
      assert.equal(hooks.attempts, 0)
      assert.equal(fs.readFileSync(target, 'utf8'), 'old')
      assert.equal(fs.readFileSync(foreign, 'utf8'), change === 'replace' ? 'bad' : 'changed-in-place')
    })
  }
}
async function check(name, run) {
  try { await run(); results.push({ name, ok: true }) }
  catch (error) { results.push({ name, ok: false, reason: error.message.slice(0, 200) }) }
}
async function writers() {
  for (const kind of ['sync', 'async']) for (const scenario of [
    'EPERM', 'EBUSY', 'permanent', 'changed-error', 'no-code', 'EACCES', 'wrong-syscall', 'posix',
    'no-clobber', 'cleanup-error', 'source-replaced', 'source-edited', 'target-replaced', 'target-edited',
    'target-appears', 'target-removed'
  ]) await check(kind + '-' + scenario, async () => {
    const { dir, hooks, api } = fixture(scenario === 'posix' ? 'linux' : 'win32')
    const target = join(dir, 'receipt.json')
    if (scenario !== 'target-appears') fs.writeFileSync(target, 'old')
    if (scenario === 'no-code') hooks.first = Error('SYNTHETIC_PRIVATE_PATH')
    if (scenario === 'wrong-syscall') hooks.first = fault('EPERM', 'open')
    if (scenario === 'EBUSY' || scenario === 'EACCES') hooks.first = fault(scenario)
    if (scenario === 'cleanup-error') {
      hooks.first = Error('initial')
      hooks.cleanup = () => { throw Error('cleanup') }
    }
    hooks.beforeRename = (temp, path) => {
      assert.equal(path, target)
      if (hooks.attempts > 1) {
        if (scenario === 'permanent') throw fault('EPERM')
        if (scenario === 'changed-error') throw fault('EACCES')
        return
      }
      if (scenario === 'source-replaced') {
        fs.renameSync(temp, temp + '.ours')
        fs.writeFileSync(temp, 'new') // equal length and bytes, different file
      }
      if (scenario === 'source-edited') fs.writeFileSync(temp, 'foreign-source')
      if (scenario === 'target-replaced') {
        fs.renameSync(target, target + '.ours')
        fs.writeFileSync(target, 'old') // byte equality is not identity
      }
      if (scenario === 'target-edited' || scenario === 'target-appears') fs.writeFileSync(target, 'newer-target')
      if (scenario === 'target-removed') fs.renameSync(target, target + '.archive')
      throw hooks.first
    }
    const write = async () => {
      const method = kind === 'sync' ? api.writeDurableFileSync : api.writeDurableFile
      await method(target, 'new', { replace: scenario !== 'no-clobber' })
    }
    if (scenario === 'EPERM' || scenario === 'EBUSY') {
      await write()
      assert.equal(hooks.attempts, 2)
      assert.equal(hooks.publications, 1)
      assert.equal(fs.readFileSync(target, 'utf8'), 'new')
      assert.equal(fs.existsSync(hooks.temp), false)
      return
    }
    if (scenario === 'no-clobber') {
      await assert.rejects(write(), error => error.code === 'EEXIST')
      assert.equal(hooks.attempts, 0)
    } else {
      await assert.rejects(write(), error => error === hooks.first)
      if (scenario === 'permanent') assert.ok(hooks.attempts >= 2 && hooks.attempts <= (kind === 'sync' ? 3 : 6))
      else assert.equal(hooks.attempts, scenario === 'changed-error' ? 2 : 1)
      if (scenario === 'source-replaced') assert.equal(fs.readFileSync(hooks.temp, 'utf8'), 'new')
      else if (scenario === 'source-edited') assert.equal(fs.readFileSync(hooks.temp, 'utf8'), 'foreign-source')
      else if (scenario !== 'cleanup-error') assert.equal(fs.existsSync(hooks.temp), false)
    }
    assert.equal(hooks.publications, 0)
    if (scenario === 'target-removed') assert.equal(fs.existsSync(target), false)
    else assert.equal(fs.readFileSync(target, 'utf8'), ['target-edited', 'target-appears'].includes(scenario) ? 'newer-target' : 'old')
  })
}
async function receipts() {
  for (const scenario of ['external-before', 'external-during', 'archive-before', 'archive-during',
    'queued-cancel', 'queued-archive', 'two-updates', 'permanent']) await check('receipt-' + scenario, async () => {
    const { dir, hooks, api } = fixture()
    const { SessionInputService } = load('src/main/task/session-input-service.ts', { '../durable-file': api })
    const sid = 'fixture-task', id = 'request', trace = []
    const service = new SessionInputService(dir, { meta: () => ({ id: sid, status: 'idle', createdAt: 42 }),
      accepted: async () => false, send: async () => { throw Error('unexpected dispatch') } })
    await service.queue(sid, id, { text: '保留记录' })
    const target = service.path(sid, id), archive = target + '.archived'
    const read = (path = target) => JSON.parse(fs.readFileSync(path, 'utf8'))
    const external = () => {
      if (scenario.startsWith('archive')) fs.renameSync(target, archive)
      else fs.writeFileSync(target, JSON.stringify({ ...read(), revision: 9, phase: 'cancelled' }))
    }
    if (scenario.endsWith('-before')) hooks.afterMkdir = () => { hooks.afterMkdir = undefined; external() }
    hooks.multiple = true
    hooks.beforeRename = () => {
      if (scenario === 'permanent') throw hooks.first
      if (hooks.attempts !== 1 || scenario.endsWith('-before')) return
      if (scenario.endsWith('-during')) external()
      trace.push('refused')
      throw hooks.first
    }
    const first = service.suspendFollowUp(sid, id, 'keep queued')
    if (scenario.startsWith('queued-')) {
      const next = scenario === 'queued-cancel' ? service.cancel(sid, id)
        : withDataLifecycleMutation(dir, async () => { trace.push('archive'); fs.renameSync(target, archive) })
      const [a, b] = await Promise.allSettled([first, next])
      assert.equal(a.status, 'fulfilled'); assert.equal(b.status, 'fulfilled')
      if (scenario === 'queued-cancel') {
        assert.equal(read().revision, 3); assert.equal(read().phase, 'cancelled')
      } else {
        assert.equal(read(archive).revision, 2); assert.equal(fs.existsSync(target), false)
        assert.deepEqual(trace, ['refused', 'archive'])
      }
    } else if (scenario === 'two-updates') {
      const other = service.suspendFollowUp(sid, id, 'racing update')
      const [a, b] = await Promise.allSettled([first, other])
      assert.equal(a.status, 'fulfilled'); assert.equal(b.status, 'rejected')
      assert.equal(read().revision, 2); assert.equal(read().error, 'keep queued')
    } else {
      await assert.rejects(first, error => scenario.endsWith('-before') || error === hooks.first)
      if (scenario.startsWith('archive')) {
        assert.equal(read(archive).revision, 1); assert.equal(fs.existsSync(target), false)
      } else if (scenario === 'permanent') {
        assert.equal(read().revision, 1); assert.equal(read().phase, 'queued')
      } else {
        assert.equal(read().revision, 9); assert.equal(read().phase, 'cancelled')
      }
    }
  })
}
async function duringWait() {
  await check('stop-and-competing-lock-after-one-second', async () => {
    const { dir, hooks, api } = fixture()
    const { SessionInputService } = load('src/main/task/session-input-service.ts', { '../durable-file': api })
    const sid = 'waiting', id = 'stop', meta = () => ({ id: sid, status: 'idle', createdAt: 7 })
    let sent = 0, withdrawn = false, rejectedLock = false
    const service = new SessionInputService(dir, { meta, accepted: async () => false, send: async () => { sent++; return false } })
    const coordinator = new SessionFollowUpCoordinator(dir, service, {
      meta, assertSafe() {}, pause: async () => {}, barrier: async () => {}
    })
    await service.queue(sid, id, { text: 'pause while saving' }, { followUpBehavior: 'queue' })
    const lock = lifecycleLockPath(dir)
    hooks.multiple = true
    let timer, attempts = 0
    hooks.beforeRename = temp => {
      if (JSON.parse(fs.readFileSync(temp, 'utf8')).phase !== 'dispatching') return
      attempts++
      if (attempts === 1) timer = setTimeout(() => {
        // Test the actual lock file, independently of the JS re-entry token.
        try { releaseFileLock(lock, acquireFileLock(lock)) }
        catch (error) { rejectedLock = error.code === 'STORE_LOCKED' || /locked by another writer/.test(error.message) }
        pauseSessionFollowUps(dir, sid)
        withdrawn = true
      }, 1000)
      if (attempts < 6) throw hooks.first
    }
    try { await coordinator.drain(sid) } finally { clearTimeout(timer) }
    assert.equal(sent, 0)
    assert.ok(withdrawn && rejectedLock)
    assert.equal(attempts, 6)
    assert.equal(fs.existsSync(lock), false)
    assert.equal((await service.list(sid))[0].phase, 'needs_reconciliation')
  })
  await check('another-owner-changes-target-during-backoff', async () => {
    const { dir, hooks, api } = fixture()
    const target = join(dir, 'guarded.json')
    fs.writeFileSync(target, 'old')
    let external
    hooks.beforeRename = () => {
      if (hooks.attempts !== 1) return
      external = new Promise(resolve => setTimeout(() => {
        fs.writeFileSync(target, 'another committed revision')
        resolve()
      }, 1))
      throw hooks.first
    }
    await assert.rejects(api.writeDurableFile(target, 'candidate', { requireUnchangedTarget: true }), error => error === hooks.first)
    // The old implementation can reject before the external write finishes.
    // Always observe both producers before checking the last committed bytes.
    assert.ok(external)
    await external
    assert.equal(hooks.attempts, 1)
    assert.equal(fs.readFileSync(target, 'utf8'), 'another committed revision')
  })
}
let completed = false
process.on('beforeExit', () => {
  if (!completed) { console.error('Unfinished asynchronous persistence check'); process.exitCode = 1 }
})
;(async () => {
  if (process.argv.includes('--rounds')) {
    followUpRounds()
    completed = true
    return
  }
  await writers()
  await firstPublication()
  await receipts()
  await duringWait()
  console.log(JSON.stringify({ revision: before ? revision : 'worktree', network,
    passed: results.filter(item => item.ok).length, total: results.length, results }, null, 2))
  completed = true
  if (network || results.some(item => !item.ok)) process.exitCode = 1
})().catch(error => { console.error(error); process.exitCode = 1 })
