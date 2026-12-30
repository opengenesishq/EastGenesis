'use strict'
// Exercise the application IPC, lifecycle lock, import and record reader with
// isolated files. The Electron window/session objects and Win32 I/O faults are
// synthetic. No renderer, provider or external workspace is used.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const { basename, dirname, join, relative, resolve, sep } = require('node:path')
const { pathToFileURL } = require('node:url')
const { transformSync } = require('esbuild')
const repo = resolve(__dirname, '..'), temp = join(repo, 'tmp/r404')
fs.mkdirSync(temp, { recursive: true })
const root = fs.realpathSync(fs.mkdtempSync(join(temp, 'preparation-permission-')))
for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TMPDIR', 'TMP', 'TEMP',
  'ELECTRON_OVERRIDE_DIST_PATH', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA']) process.env[key] = root
delete process.env.ELECTRON_RENDERER_URL
require('tsx/cjs')
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network disabled') }

const base = require.main === module ? 'e35e671' : '081feb2', before = process.argv.includes('--before')
const modules = ['durable-file', 'permission/preparation-permission-store', 'permission/preparation-permission-lifecycle',
  'ipc/preparation-permission-handlers'].map(file => 'src/main/' + file + '.ts')
const loaded = new Set(), original = Module._extensions['.ts']
const fault = (code = 'EPERM', syscall = 'rename') => Object.assign(Error('Synthetic file fault'), { code, syscall })
let io, current
const physicalErrors = []
function notePhysicalFailure(to, error) {
  if (!io || io.file !== to) return
  const row = { session: current.meta.id, attempt: io.attempts, code: error.code, syscall: error.syscall }
  io.physical.push(row)
  physicalErrors.push(row)
}
function assertPublished(hook, injected) {
  assert.equal(hook.accepted, 1)
  assert.ok(hook.attempts <= 6)
  assert.deepEqual(hook.kinds, Array(injected + hook.physical.length + 1).fill('rename'))
  for (const [index, failure] of hook.physical.entries()) {
    assert.equal(failure.attempt, injected + index + 1)
    assert.equal(failure.syscall, 'rename')
    assert.ok(['EPERM', 'EBUSY'].includes(failure.code))
  }
}
function observe(from, to, kind) {
  if (!io || io.file !== to) return
  assert.equal(dirname(from), dirname(to))
  assert.ok(basename(from).startsWith('.' + basename(to) + '.') && from.endsWith('.tmp'))
  if (io.source) assert.equal(from, io.source)
  io.source = from
  io.attempts++
  io.kinds.push(kind)
  io.onPublish?.(io, from, to)
}
const sync = { ...fs,
  openSync(path, ...args) {
    const descriptor = fs.openSync(path, ...args)
    if (io && dirname(path) === dirname(io.file) && path.endsWith('.tmp')) io.fd = descriptor
    return descriptor
  },
  closeSync(fd) {
    fs.closeSync(fd)
    if (io?.fd === fd) { io.fd = undefined; io.afterClose?.() }
  },
  renameSync(a, b) {
    observe(a, b, 'rename')
    try { fs.renameSync(a, b) } catch (error) { notePhysicalFailure(b, error); throw error }
    if (io?.file === b) io.accepted++
  },
  linkSync(a, b) { observe(a, b, 'link'); return fs.linkSync(a, b) }
}
const asyncFs = { ...fs.promises,
  async open(path, ...args) {
    const handle = await fs.promises.open(path, ...args)
    if (io && dirname(path) === dirname(io.file) && path.endsWith('.tmp')) {
      const close = handle.close.bind(handle)
      handle.close = async () => { await close(); io?.afterClose?.() }
    }
    return handle
  },
  async rename(a, b) {
    observe(a, b, 'rename')
    try { await fs.promises.rename(a, b) } catch (error) { notePhysicalFailure(b, error); throw error }
    if (io?.file === b) io.accepted++
  },
  async link(a, b) { observe(a, b, 'link'); return fs.promises.link(a, b) }
}
Module._extensions['.ts'] = (mod, file) => {
  const key = relative(repo, file).split(sep).join('/')
  if (!modules.includes(key)) return original(mod, file)
  loaded.add(key)
  const source = before ? execFileSync('git', ['show', base + ':' + key], {
    cwd: repo, encoding: 'utf8', windowsHide: true
  }) : fs.readFileSync(file, 'utf8')
  if (key === modules[0]) {
    const local = mod.require.bind(mod)
    mod.require = id => id === 'node:fs' ? sync : id === 'node:fs/promises' ? asyncFs : local(id)
  }
  mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24',
    define: { 'process.platform': '"win32"' } }).code, file)
}

const channels = new Map()
const frame = { url: pathToFileURL(join(repo, 'src/main/renderer/index.html')).href }
const sender = { id: 7, mainFrame: frame, isDestroyed: () => current.destroyed }
const second = { id: 8, mainFrame: { ...frame }, isDestroyed: () => false }
const stub = (dependency, exports) => {
  const id = require.resolve(dependency)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
stub('electron', { app: { getPath: () => root }, BrowserWindow: { getAllWindows: () => [{ webContents: sender }, { webContents: second }] },
  ipcMain: { handle: (name, fn) => channels.set(name, fn) } })
stub('../src/main/sessionManager', { sessionManager: {
  whenInitialized: async () => {},
  get: id => current.live && id === current.meta.id ? { meta: current.meta } : undefined
} })
require('../src/main/ipc/preparation-permission-handlers').registerPreparationPermissionIpc()
const { PreparationPermissionStore } = require('../src/main/permission/preparation-permission-store')
const { collectProjectPreparation, importProjectPreparation, assertProjectPreparationImportable } =
  require('../src/main/data-lifecycle/preparation-portability')
const { preparationPaths, purgePreparationData } = require('../src/main/data-lifecycle/preparation-data-files')
const { withDataLifecycleMutation, lifecycleLockPath } = require('../src/main/data-lifecycle/data-lifecycle-mutation-lock')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
const { SessionDeletionJournal } = require('../src/main/data-lifecycle/session-deletion-journal')
const { acquireFileLock, releaseFileLock } = require('../src/main/digital-worker/persistence')
const { writeDurableFile } = require('../src/main/durable-file')
const origin = fs.mkdtempSync(join(root, 'origin-')), projectId = 'test-project'
const source = new PreparationPermissionStore(origin), store = new PreparationPermissionStore(root)
const results = []

function sample(imported = true) {
  const id = 'session-' + (results.length + 1)
  const cwd = fs.mkdtempSync(join(root, 'formal-'))
  const meta = { id, cwd, status: 'idle', taskStrategy: 'plan', createdAt: 101, workspaceId: projectId }
  current = { meta, live: true, destroyed: false }
  const paths = preparationPaths(root, id)
  const context = { sessionIds: [id], sessionHistory: [{ ...meta }], activeSessions: [], sessionCreationJournal: [] }
  let slice
  if (imported) {
    const grant = source.grant(meta, { expectedRevision: 0, allowedWriteTools: ['write_file', 'create_pdf'] }, 'local-user:original')
    fs.writeFileSync(join(grant.directory, 'draft.md'), 'original', { flag: 'wx' })
    slice = collectProjectPreparation(origin, projectId, context)
    importProjectPreparation(root, projectId, slice, context)
    const view = store.get(meta)
    assert.equal(view.revision, 2)
    assert.equal(view.available, false)
    assert.equal(view.status, 'revoked')
    assert.throws(() => store.assertWritable(meta, 1, view.directory), /撤销/)
  }
  const file = paths.permission
  const read = () => fs.readFileSync(file, 'utf8')
  const old = imported ? read() : undefined
  const audit = () => {
    const path = join(root, 'task-audit', id + '.jsonl')
    return fs.existsSync(path) ? fs.readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line).action) : []
  }
  const invoke = (operation, expectedRevision = imported ? 2 : 0, tools, window = sender) =>
    channels.get('preparationPermission:' + operation)({ sender: window, senderFrame: window.mainFrame }, id,
      tools === undefined ? { expectedRevision } : { expectedRevision, allowedWriteTools: tools })
  const track = onPublish => (io = { onPublish, file, attempts: 0, accepted: 0, physical: [], kinds: [], first: fault() })
  return { meta, paths, file, old, read, audit, invoke, track, slice, context }
}
async function check(name, run, imported = true) {
  io = undefined
  try {
    const fixture = sample(imported)
    await run(fixture)
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, reason: error.message.slice(0, 180), at: error.stack.split('\n').find(line => line.includes(__filename)) })
  } finally { io = undefined }
}
async function publicationChecks() {
  for (const when of [1, 2]) for (const failure of ['callback', 'source', 'target']) {
    await check('guarded publication refuses ' + failure + ' on attempt ' + when, async f => {
      let calls = 0, swapped
      const denied = fault()
      const hook = f.track(state => { if (state.attempts === 1) throw state.first })
      const publish = writeDurableFile(f.file, 'discard', {
        requireUnchangedTarget: true,
        beforePublish() {
          if (++calls !== when) return
          if (failure === 'callback') throw denied
          const files = fs.readdirSync(dirname(f.file)).filter(name => name.startsWith('.' + basename(f.file) + '.'))
          assert.equal(files.length, 1)
          swapped = failure === 'target' ? f.file : join(dirname(f.file), files[0])
          fs.renameSync(swapped, swapped + '-moved')
          fs.writeFileSync(swapped, 'foreign', { flag: 'wx' })
        }
      })
      await assert.rejects(publish, e => failure === 'callback' ? e === denied : /临时文件|已变化/.test(e.message))
      assert.equal(calls, when)
      assert.equal(hook.attempts, when - 1)
      if (swapped) assert.equal(fs.readFileSync(swapped, 'utf8'), 'foreign')
      if (failure !== 'target') assert.equal(f.read(), f.old)
    })
  }
  for (const kind of ['missing guard', 'create-only', 'async callback', 'missing target']) {
    await check('guarded publication refuses ' + kind, async f => {
      const hooks = f.track()
      let called = 0
      const options = { requireUnchangedTarget: true, beforePublish: () => { called++ } }
      if (kind === 'missing guard') delete options.requireUnchangedTarget
      if (kind === 'create-only') options.replace = false
      if (kind === 'async callback') options.beforePublish = async () => { called++ }
      if (kind === 'missing target') fs.renameSync(f.file, f.file + '-moved')
      await assert.rejects(writeDurableFile(f.file, 'discard', options), /受保护更新|同步完成|无法确认/)
      assert.equal(hooks.attempts, 0)
      assert.equal(called, kind === 'async callback' ? 1 : 0)
      if (kind === 'missing target') assert.equal(fs.existsSync(f.file), false)
      else assert.equal(f.read(), f.old)
    })
  }
}
async function lifecycleChecks() {
  await check('an accepted revocation still completes after sender closure or strategy change', async f => {
    await f.invoke('grant')
    const hook = f.track(state => {
      if (state.attempts !== 1) return
      f.meta.status = 'running'
      f.meta.taskStrategy = 'view'
      current.destroyed = true
      throw state.first
    })
    assert.equal((await f.invoke('revoke', 3)).status, 'revoked')
    assertPublished(hook, 1)
    assert.deepEqual(f.audit(), ['allow', 'deny'])
    assert.throws(() => store.assertWritable(f.meta, 3, f.paths.files), /撤销/)
  })
  for (const direct of [true, false]) {
    await check((direct ? 'synchronous' : 'IPC') + ' authorization rejects a same-content replacement after staging', async f => {
      const hook = f.track()
      hook.afterClose = () => {
        fs.renameSync(f.file, f.file + '-moved')
        fs.writeFileSync(f.file, f.old, { flag: 'wx' })
      }
      const directGrant = () => store.grant(f.meta, { expectedRevision: 2 }, 'local-user:direct')
      if (direct) assert.throws(directGrant, /已变化/)
      else await assert.rejects(f.invoke('grant'), /已变化/)
      assert.equal(hook.attempts, 0)
      assert.equal(f.read(), f.old)
      assert.deepEqual(f.audit(), [])
    })
  }
  await check('mapped permission hard links do not confer authority', async f => {
    await f.invoke('grant')
    fs.linkSync(f.file, f.file + '-alias')
    assert.throws(() => store.assertWritable(f.meta, 3, f.paths.files), /普通文件/)
    await assert.rejects(f.invoke('grant', 3, ['create_pdf']), /普通文件/)
    assert.deepEqual(f.audit(), ['allow'])
  })
  await check('a replaced session cannot inherit a queued request across the lifecycle lock', async f => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers()
    const lock = withDataLifecycleMutation(root, async () => { entered.resolve(); await release.promise })
    await entered.promise
    const request = f.invoke('grant')
    await new Promise(resolve => setImmediate(resolve))
    f.meta.createdAt++
    release.resolve()
    await lock
    await assert.rejects(request, /归属|身份/)
    assert.equal(f.read(), f.old)
    assert.deepEqual(f.audit(), [])
  })
  await check('a valid queued revocation cancels a blocked scope extension at its own revision', async f => {
    await f.invoke('grant')
    const first = Promise.withResolvers()
    const staged = []
    const hook = f.track((state, from) => {
      staged.push(JSON.parse(fs.readFileSync(from, 'utf8')).status)
      if (state.attempts === 1) { state.source = undefined; first.resolve(); throw state.first }
    })
    const expansion = f.invoke('grant', 3, ['write_file', 'create_pdf'])
    await first.promise
    const revocation = f.invoke('revoke', 3, undefined, second)
    const [expanded, revoked] = await Promise.allSettled([expansion, revocation])
    assert.equal(expanded.status, 'rejected')
    assert.match(expanded.reason.message, /撤销/)
    assert.equal(revoked.status, 'fulfilled')
    assert.equal(revoked.value.status, 'revoked')
    assert.equal(revoked.value.revision, 4)
    assertPublished(hook, 1)
    assert.deepEqual(staged, ['granted', ...Array(hook.attempts - 1).fill('revoked')])
    assert.equal(JSON.parse(f.read()).events.at(-1).actorId, 'local-user:webcontents-8')
    assert.deepEqual(f.audit(), ['allow', 'deny'])
    assert.deepEqual(JSON.parse(f.read()).events.map(e => e.status), ['granted', 'revoked', 'granted', 'revoked'])
  })
  for (const reason of ['stale', 'malformed', 'untrusted']) {
    await check(reason + ' withdrawal cannot silently cancel an explicit scope change', async f => {
      await f.invoke('grant')
      const first = Promise.withResolvers()
      f.track(state => { if (state.attempts === 1) { first.resolve(); throw state.first } })
      const expansion = f.invoke('grant', 3, ['write_file', 'create_pdf'])
      await first.promise
      const withdrawal = f.invoke('revoke', reason === 'stale' ? 2 : 3,
        reason === 'malformed' ? ['create_document'] : undefined, reason === 'untrusted' ? { ...second } : second)
      const [expanded, revoked] = await Promise.allSettled([expansion, withdrawal])
      assert.equal(expanded.status, 'fulfilled')
      assert.equal(revoked.status, 'rejected')
      assert.match(revoked.reason.message, reason === 'untrusted' ? /trusted/ : /版本/)
      assert.deepEqual(store.get(f.meta).allowedWriteTools, ['write_file', 'create_pdf'])
      assert.deepEqual(f.audit(), ['allow', 'allow'])
    })
  }
  await check('a queued purge cannot be overtaken by a delayed publication', async f => {
    const first = Promise.withResolvers()
    f.track(state => { if (state.attempts <= 2) { first.resolve(); throw state.first } })
    const request = f.invoke('grant')
    await first.promise
    const purge = withDataLifecycleMutation(root, async () => {
      assert.equal(store.get(f.meta).revision, 3)
      purgePreparationData(root, [f.meta.id])
    })
    const [granted, purged] = await Promise.allSettled([request, purge])
    assert.equal(granted.status, 'fulfilled')
    assert.equal(purged.status, 'fulfilled')
    assert.equal(fs.existsSync(f.file), false)
    assert.equal(fs.existsSync(f.paths.files), false)
    assert.equal(store.get(f.meta).available, false)
  })
  await check('a project archived during the wait cannot receive new authority', async f => {
    const workspace = await openProjectWorkspaceStore(root)
    const first = Promise.withResolvers()
    let archived = false
    f.track(state => {
      if (!archived) { first.resolve(); throw state.first }
    })
    const grant = f.invoke('grant').then(() => undefined, error => error)
    await first.promise
    try {
      const actual = await workspace.archiveWorkspace(projectId)
      assert.equal(actual.status, 'archived')
      archived = true
      const result = await grant
      assert.match(result?.message ?? '', /工作区|项目归属/)
      assert.equal(f.read(), f.old)
      assert.deepEqual(f.audit(), [])
      assert.equal(fs.readFileSync(join(f.paths.files, 'draft.md'), 'utf8'), 'original')
    } finally { await workspace.restoreWorkspace(projectId) }
  })
}
async function main() {
  assert.deepEqual([...loaded].sort(), [...modules].sort())
  await (await openProjectWorkspaceStore(root)).createWorkspace({ id: projectId, name: 'Preparation fixture', kind: 'software' })
  await check('a restored barrier only changes through explicit local authority', async f => {
    const authorized = await f.invoke('grant')
    assert.equal(authorized.available, true)
    assert.deepEqual(authorized.allowedWriteTools, ['write_file'])
    const record = JSON.parse(f.read())
    assert.equal(record.importedNeedsReauthorization, undefined)
    assert.equal(record.revision, 3)
    assert.deepEqual(record.events.map(event => event.status), ['granted', 'revoked', 'granted'])
    assert.equal(record.events[2].actorId, 'local-user:webcontents-7')
    assert.throws(() => assertProjectPreparationImportable(root, projectId, f.slice, f.context), /permission conflict/)
    assert.throws(() => store.assertWritable(f.meta, 3, f.paths.files, 'create_pdf'), /范围/)
    const revoked = await f.invoke('revoke', 3)
    assert.equal(revoked.available, false)
    assert.equal(new PreparationPermissionStore(root).get(f.meta).revision, 4)
    assert.throws(() => store.assertWritable(f.meta, 3, f.paths.files), /撤销/)
    assert.deepEqual(f.audit(), ['allow', 'deny'])
  })
  for (const code of ['EPERM', 'EBUSY']) for (const op of ['grant', 'revoke']) {
    await check(op + ' publishes one prepared record after transient ' + code, async f => {
      if (op === 'revoke') await f.invoke('grant')
      let yielded = false, bytes
      const hook = f.track((state, from) => {
        assert.equal(fs.existsSync(lifecycleLockPath(root)), true)
        const now = fs.readFileSync(from, 'utf8')
        if (!bytes) { bytes = now; setTimeout(() => { yielded = true }, 0) }
        assert.equal(bytes, now)
        if (state.attempts <= 3) throw fault(code)
        assert.ok(yielded)
      })
      const result = await f.invoke(op, op === 'grant' ? 2 : 3)
      assert.equal(result.available, op === 'grant')
      assert.equal(f.read(), bytes)
      assertPublished(hook, 3)
      assert.equal(fs.existsSync(hook.source), false)
      assert.equal(fs.existsSync(lifecycleLockPath(root)), false)
      assert.deepEqual(f.audit(), op === 'grant' ? ['allow'] : ['allow', 'deny'])
      assert.equal(JSON.parse(bytes).events.length, result.revision)
    })
  }
  for (const reason of ['denied', 'uncoded', 'wrong syscall', 'other error', 'changed error']) {
    await check('publication stops and reports the first error on ' + reason, async f => {
      const hook = f.track(state => {
        throw reason === 'changed error' && state.attempts > 1 ? fault('EACCES') : state.first
      })
      if (reason === 'uncoded') hook.first = Error('ordinary fixture error')
      if (reason === 'wrong syscall') hook.first = fault('EPERM', 'open')
      if (reason === 'other error') hook.first = fault('EACCES')
      await assert.rejects(f.invoke('grant'), err => err === hook.first)
      assert.equal(hook.attempts, reason === 'denied' ? 6 : reason === 'changed error' ? 2 : 1)
      assert.equal(f.read(), f.old)
      assert.deepEqual(f.audit(), [])
      assert.equal(fs.existsSync(hook.source), false)
      assert.equal(fs.existsSync(lifecycleLockPath(root)), false)
      assert.equal(new PreparationPermissionStore(root).get(f.meta).available, false)
    })
  }
  for (const change of ['sender', 'closed', 'gone', 'running', 'view', 'workspace', 'creation', 'cwd', 'draft directory']) {
    await check('pending grant stops if ' + change + ' changes', async f => {
      const hook = f.track(state => {
        if (state.attempts !== 1) return
        if (change === 'sender') current.destroyed = true
        if (change === 'closed') f.meta.status = 'closed'
        if (change === 'gone') current.live = false
        if (change === 'running') f.meta.status = 'running'
        if (change === 'view') f.meta.taskStrategy = 'view'
        if (change === 'workspace') f.meta.workspaceId = 'other'
        if (change === 'creation') f.meta.createdAt++
        if (change === 'cwd' || change === 'draft directory') {
          const path = change === 'cwd' ? f.meta.cwd : f.paths.files
          fs.renameSync(path, path + '-moved')
          fs.mkdirSync(path)
        }
        throw state.first
      })
      await assert.rejects(f.invoke('grant'), /trusted|已关闭|不存在|暂停|查看策略|归属|身份/)
      assert.equal(hook.attempts, 1)
      assert.equal(f.read(), f.old)
      assert.deepEqual(f.audit(), [])
      assert.equal(fs.existsSync(hook.source), false)
    })
  }
  for (const change of ['source', 'target', 'same bytes', 'removed']) {
    await check('a competing ' + change + ' is preserved', async f => {
      const hook = f.track((state, from, to) => {
        if (state.attempts !== 1) return
        const path = change === 'source' ? from : to
        fs.renameSync(path, path + '-original')
        if (change !== 'removed') fs.writeFileSync(path, change === 'same bytes' ? f.old : 'foreign', { flag: 'wx' })
        throw state.first
      })
      await assert.rejects(f.invoke('grant'), err => err === hook.first)
      assert.equal(hook.attempts, 1)
      if (change === 'removed') assert.equal(fs.existsSync(f.file), false)
      else assert.equal(f.read(), change === 'target' ? 'foreign' : f.old)
      if (change === 'source') assert.equal(fs.readFileSync(hook.source, 'utf8'), 'foreign')
      else assert.equal(fs.existsSync(hook.source), false)
      assert.deepEqual(f.audit(), [])
    })
  }
  await check('first grant cannot replace an unexpected file', async f => {
    const hook = f.track((_state, _from, to) => fs.writeFileSync(to, 'competing creation', { flag: 'wx' }))
    await assert.rejects(f.invoke('grant'), { code: 'EEXIST' })
    assert.deepEqual(hook.kinds, ['link'])
    assert.equal(f.read(), 'competing creation')
    assert.deepEqual(f.audit(), [])
  }, false)
  await check('a conflicting lifecycle lock keeps the imported record untouched', async f => {
    const path = lifecycleLockPath(root), fd = acquireFileLock(path)
    try {
      await assert.rejects(f.invoke('grant'), /lock/)
      assert.equal(f.read(), f.old)
      assert.deepEqual(f.audit(), [])
    } finally { releaseFileLock(path, fd) }
  })
  await check('pending deletion denies reauthorization', async f => {
    await new SessionDeletionJournal(root).begin(f.meta.id, 'session-sdk')
    await assert.rejects(f.invoke('grant'), /正在删除/)
    assert.equal(f.read(), f.old)
    assert.deepEqual(f.audit(), [])
  })
  await lifecycleChecks()
  await publicationChecks()
  const failures = results.filter(item => !item.ok)
  const report = { revision: before ? base : 'worktree', root, passed: results.length - failures.length, total: results.length,
    physicalErrors, failures }
  fs.writeFileSync(join(root, 'results.json'), JSON.stringify({ ...report, results }, null, 2), { flag: 'wx' })
  console.log(JSON.stringify(report, null, 2))
  if (failures.length) process.exitCode = 1
}
if (require.main === module) {
  // A missing publication must not let Node exit successfully on a pending Promise.
  const watchdog = setTimeout(() => { throw Error('Preparation permission checks did not finish') }, 90000)
  main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(watchdog))
} else {
  module.exports = { check, results, root, openProjectWorkspaceStore, projectId, sync, fault, store, PreparationPermissionStore }
}
