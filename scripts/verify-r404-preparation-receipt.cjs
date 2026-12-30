'use strict'
// Additional IPC outcomes. The original 47 tests remain independent.
// Only the private test store's linked temporary name is faulted.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { check, results, root, openProjectWorkspaceStore, projectId, sync, fault, store,
  PreparationPermissionStore } = require('./verify-r404-preparation-permission.cjs')
const original = { unlinkSync: sync.unlinkSync, rmSync: sync.rmSync }
const auditPath = f => join(root, 'task-audit', f.meta.id + '.jsonl')
const readAudit = f => fs.readFileSync(auditPath(f), 'utf8').trim().split('\n').map(line => JSON.parse(line))
const reopened = f => new PreparationPermissionStore(root).get(f.meta)
function scenario(name, run) {
  return check(name, async f => {
    const hook = f.track()
    const state = { hook, unlinks: 0, cleanups: 0, error: fault('EPERM', 'unlink') }
    sync.unlinkSync = file => {
      if (file !== hook.source) return fs.unlinkSync(file)
      state.unlinks++
      if (state.unlink) return state.unlink(file)
      throw state.error
    }
    sync.rmSync = (file, options) => {
      if (file !== hook.source) return fs.rmSync(file, options)
      state.cleanups++
      if (state.cleanup) return state.cleanup(file)
      return fs.rmSync(file, options)
    }
    try { await run(f, state) }
    finally { Object.assign(sync, original) }
  }, false)
}
function granted(f, result) {
  assert.equal(result.status, 'granted')
  assert.equal(result.sessionId, f.meta.id)
  assert.equal(result.revision, 1)
  assert.equal(result.available, true)
  assert.equal(fs.statSync(f.file).nlink, 1)
  assert.equal(reopened(f).status, 'granted')
  assert.equal(reopened(f).revision, 1)
  assert.equal(JSON.parse(f.read()).events.length, 1)
  store.assertWritable(f.meta, 1, result.directory)
  assert.throws(() => store.assertWritable(f.meta, 1, result.directory, 'create_pdf'), /范围/)
}
async function main() {
  await (await openProjectWorkspaceStore(root)).createWorkspace({ id: projectId, name: 'Temporary permission project', kind: 'software' })
  await scenario('normal link stays unannotated', async (f, s) => {
    s.unlink = fs.unlinkSync
    const view = await f.invoke('grant')
    granted(f, view)
    assert(!view.recoveredCleanup && !view.auditWriteFailed)
    assert.deepEqual(f.audit(), ['allow'])
    assert.equal(s.cleanups, 0)
  })
  for (const [code, reported] of [['EPERM', 'EPERM'], ['EBUSY', 'EBUSY'], ['EACCES', 'EACCES'], ['unknown-private-value', 'UNKNOWN']]) {
    await scenario('confirmed link cleanup ' + code, async (f, s) => {
      s.error = fault(code, 'unlink')
      const view = await f.invoke('grant')
      granted(f, view)
      assert.equal(view.recoveredCleanup, reported)
      assert.equal(view.auditWriteFailed, undefined)
      assert.equal(reopened(f).recoveredCleanup, undefined)
      assert(!f.read().includes('recoveredCleanup'))
      assert.deepEqual(s.hook.kinds, ['link'])
      assert.equal(s.unlinks, 1)
      assert.equal(s.cleanups, 1)
      assert(!fs.existsSync(s.hook.source))
      assert.deepEqual(f.audit(), ['allow'])
      const audit = readAudit(f)[0]
      assert(audit.message.includes(reported))
      assert(!JSON.stringify([view, audit]).includes('unknown-private-value'))
      assert(!JSON.stringify(audit).includes(s.hook.source))
      await assert.rejects(f.invoke('grant', 0), /版本/)
      assert.equal(f.read(), JSON.stringify(JSON.parse(f.read())))
      assert.deepEqual(f.audit(), ['allow'])
    })
  }
  await scenario('withdraw after an acknowledged cleanup uses the actual version', async (f, s) => {
    const view = await f.invoke('grant')
    granted(f, view)
    const revoke = f.track()
    const revoked = await f.invoke('revoke', view.revision)
    assert.notEqual(revoke.source, s.hook.source)
    assert.equal(revoke.accepted, 1)
    assert.equal(revoked.status, 'revoked')
    assert.equal(revoked.revision, 2)
    assert(!revoked.recoveredCleanup)
    assert.equal(reopened(f).available, false)
    assert.deepEqual(f.audit(), ['allow', 'deny'])
    assert.throws(() => store.assertWritable(f.meta, 1, view.directory))
  })
  await scenario('unlink completed before returning its error', async (f, s) => {
    s.unlink = file => { fs.unlinkSync(file); throw s.error }
    const view = await f.invoke('grant')
    granted(f, view)
    assert.equal(view.recoveredCleanup, 'EPERM')
    assert.equal(s.cleanups, 0)
    assert.deepEqual(f.audit(), ['allow'])
  })
  await scenario('both cleanups rejected, reopening two links refuses use', async (f, s) => {
    s.cleanup = () => { throw fault('EBUSY', 'unlink') }
    await assert.rejects(f.invoke('grant'), error => error === s.error)
    assert.equal(s.unlinks, 1)
    assert.equal(s.cleanups, 1)
    assert.equal(fs.statSync(f.file).nlink, 2)
    assert(fs.existsSync(s.hook.source))
    assert.throws(() => reopened(f), /独立/)
    assert.throws(() => store.assertWritable(f.meta, 1, f.paths.files))
    assert.deepEqual(f.audit(), [])
  })
  for (const replace of ['target', 'temporary']) await scenario('do not clean or credit replacement ' + replace, async (f, s) => {
    let changed
    s.unlink = temp => {
      changed = replace === 'target' ? f.file : temp
      fs.renameSync(changed, changed + '.owned')
      fs.writeFileSync(changed, 'other', { flag: 'wx' })
      throw s.error
    }
    await assert.rejects(f.invoke('grant'))
    assert.equal(fs.readFileSync(changed, 'utf8'), 'other')
    assert.equal(s.cleanups, 0)
    assert.deepEqual(f.audit(), [])
    assert.throws(() => reopened(f))
  })
  for (const how of ['unlinked', 'replaced', 'copied', 'edited', 'relinked', 'temporary-reused']) {
    await scenario('reject different publication after fallback ' + how, async (f, s) => {
      s.cleanup = temp => {
        fs.rmSync(temp)
        if (how === 'unlinked') return fs.unlinkSync(f.file)
        if (how === 'relinked') return fs.linkSync(f.file, f.file + '.alias')
        if (how === 'edited') return fs.writeFileSync(f.file, 'changed')
        if (how === 'temporary-reused') return fs.writeFileSync(temp, 'foreign', { flag: 'wx' })
        const old = f.read()
        fs.renameSync(f.file, f.file + '.saved')
        fs.writeFileSync(f.file, how === 'copied' ? old : 'foreign', { flag: 'wx' })
      }
      await assert.rejects(f.invoke('grant'), error => error === s.error)
      assert.equal(s.cleanups, 1)
      assert.deepEqual(f.audit(), [])
      if (how === 'unlinked') assert(!fs.existsSync(f.file))
      if (how === 'replaced') assert.equal(f.read(), 'foreign')
      if (how === 'temporary-reused') assert.equal(fs.readFileSync(s.hook.source, 'utf8'), 'foreign')
    })
  }
  for (const cleanup of [true, false]) await scenario('private audit unavailable, grant ' + cleanup, async (f, s) => {
    if (!cleanup) s.unlink = fs.unlinkSync
    fs.mkdirSync(auditPath(f), { recursive: true })
    const view = await f.invoke('grant')
    granted(f, view)
    assert.equal(view.auditWriteFailed, true)
    assert.equal(view.recoveredCleanup, cleanup ? 'EPERM' : undefined)
    const revoke = f.track()
    const revocation = await f.invoke('revoke', view.revision)
    assert.notEqual(revoke.source, s.hook.source)
    assert.equal(revoke.accepted, 1)
    assert.equal(revocation.revision, 2)
    assert.equal(revocation.status, 'revoked')
    assert.equal(revocation.auditWriteFailed, true)
    assert.equal(reopened(f).available, false)
  })
  await scenario('synchronous non-IPC API continues reporting the original error', async (f, s) => {
    assert.throws(() => store.grant(f.meta, { expectedRevision: 0 }, 'local-user:fixture'), error => error === s.error)
    assert.equal(reopened(f).status, 'granted')
    assert.deepEqual(f.audit(), [])
  })
  const failures = results.filter(r => !r.ok)
  console.log(JSON.stringify({ passed: results.length - failures.length, total: results.length, failures }))
  if (failures.length) process.exitCode = 1
}
const watchdog = setTimeout(() => { throw Error('Preparation receipt tests did not finish') }, 90000)
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => clearTimeout(watchdog))
