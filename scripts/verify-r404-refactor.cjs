'use strict'
// node --import tsx scripts/verify-r404-refactor.cjs
const {
  fs, join, dirname, assert, hooks, init, project, verifyUserFiles, reset, close, once, ref, journal,
  read, write, hash, contents, reissue, preview, apply, rollback, recovery, journalDir, journalFiles,
  launch, held, fail, TranscriptWriter, restoreProviderChatCheckpoint
} = require('./verify-r404-refactor-fixture.cjs')
const tests = []
function check(name, fn) { tests.push({ name, fn }) }
const persisted = async () => (await journal.scanProjectRefactorJournals()).records
const startup = () => ref.reconcileProjectRefactorsAtStartup()
function manuallyEdit(root, name) {
  const text = read(root, name) + '// latest local edit\r\n'
  write(root, name, text)
  return text
}
for (const [caseName, options] of [
  ['crlf', {}], ['bom-crlf', { bom: true }], ['lf-no-final-newline', { lf: true, noNewline: true }]
]) {
  check('apply-rollback-' + caseName, async () => {
    const { root, initial, expected } = project(options)
    const plan = await preview(root)
    for (const file of plan.files) {
      assert.equal(file.beforeDigest, hash(initial[file.path]))
      assert.equal(file.afterDigest, hash(expected[file.path]))
    }
    const operation = await apply(root, plan)
    assert(operation.ok)
    assert.deepEqual(contents(root), expected)
    assert.equal((await recovery(root)).status, 'rollback_available')
    assert.equal((await recovery(root, 'observer')).status, 'none')
    assert.equal((await startup()).rollbackAvailable, 1)
    assert.equal((await rollback(root, operation)).ok, true)
    assert.deepEqual(contents(root), initial)
    await assert.rejects(rollback(root, operation))
    assert.deepEqual(journalFiles(), {})
  })
}
check('session-and-worktree-boundary', async () => {
  const a = project(), b = project()
  const plan = await preview(a.root)
  await assert.rejects(apply(b.root, plan))
  await assert.rejects(apply(a.root, plan, 'other'))
  const op = await apply(a.root, plan)
  await assert.rejects(rollback(b.root, op))
  await assert.rejects(rollback(a.root, op, 'other'))
  assert.deepEqual(contents(a.root), a.expected)
  assert.deepEqual(contents(b.root), b.initial)
})
check('stale-preview-mixed-index', async () => {
  const { root } = project()
  const plan = await preview(root)
  manuallyEdit(root, 'use.ts')
  const edited = contents(root)
  await assert.rejects(apply(root, plan))
  assert.deepEqual(contents(root), edited)
})
check('stale-language-service-offsets', async () => {
  const { root, initial } = project()
  once('afterLocations', () => write(root, 'use.ts', '  ' + initial['use.ts']))
  await assert.rejects(preview(root))
  assert.deepEqual(contents(root), { ...initial, 'use.ts': '  ' + initial['use.ts'] })
})
check('bom-only-external-edit', async () => {
  const { root, initial } = project()
  const plan = await preview(root)
  write(root, 'use.ts', '\uFEFF' + initial['use.ts'])
  await assert.rejects(apply(root, plan))
  assert.deepEqual(contents(root), { ...initial, 'use.ts': '\uFEFF' + initial['use.ts'] })
})
check('same-bytes-new-owner-before-apply', async () => {
  const { root, initial } = project()
  const plan = await preview(root)
  reissue(root, 'source.ts', initial['source.ts'])
  await assert.rejects(apply(root, plan))
  assert.deepEqual(contents(root), initial)
})
check('same-bytes-new-owner-before-rollback', async () => {
  const { root, expected } = project()
  const op = await apply(root, await preview(root))
  reissue(root, 'use.ts', expected['use.ts'])
  await assert.rejects(rollback(root, op))
  assert.deepEqual(contents(root), expected)
  assert.equal((await recovery(root)).status, 'none')
})
check('hard-link-created-after-preview', async () => {
  const { root, initial } = project()
  const plan = await preview(root)
  fs.linkSync(join(root, 'source.ts'), join(root, 'alias.ts'))
  await assert.rejects(apply(root, plan))
  assert.deepEqual(contents(root), initial)
  assert.equal(fs.statSync(join(root, 'source.ts')).ino, fs.statSync(join(root, 'alias.ts')).ino)
})
check('mode-preserved', async () => {
  const { root } = project()
  if (process.platform !== 'win32') fs.chmodSync(join(root, 'source.ts'), 0o751)
  const mode = () => fs.statSync(join(root, 'source.ts')).mode & 0o777
  const before = mode()
  const op = await apply(root, await preview(root))
  assert.equal(mode(), before)
  await rollback(root, op)
  assert.equal(mode(), before)
})
check('flushed-source-identity-is-read-only', async () => {
  const { writeDurableFile } = require('../src/main/durable-file.ts')
  const { root } = project()
  const target = join(root, 'source.ts')
  const seen = []
  if (process.platform === 'win32') once('beforeRename', file => {
    assert.equal(file, target)
    throw Object.assign(Error('Fixture sharing error'), { code: 'EBUSY', syscall: 'rename' })
  })
  await writeDurableFile(target, '// reviewed\n', {
    requireUnchangedTarget: true,
    beforePublish(source) {
      assert(Object.isFrozen(source))
      assert.throws(() => { source.ino = 1n }, TypeError)
      assert.deepEqual(Object.keys(source).sort(), ['birthtimeNs', 'dev', 'gid', 'ino', 'mode', 'mtimeNs', 'nlink', 'size', 'uid'])
      assert(Object.values(source).every(value => typeof value === 'bigint'))
      seen.push(source)
    }
  })
  assert.equal(seen.length, process.platform === 'win32' ? 2 : 1)
  const stat = fs.statSync(target, { bigint: true })
  for (const entry of seen) for (const key of Object.keys(entry)) assert.equal(entry[key], stat[key], key)
  assert.equal(read(root, 'source.ts'), '// reviewed\n')
})
for (const phase of ['apply', 'rollback']) {
  check('recovery-is-read-only-during-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    let observed
    once('afterWrite', async () => {
      const prior = journalFiles(), bytes = contents(root)
      const view = await recovery(root, 'other')
      observed = { prior, bytes, current: journalFiles(), after: contents(root), view }
    })
    const result = op ? await rollback(root, op) : await apply(root, plan)
    assert(result.ok)
    assert.deepEqual(observed.bytes, observed.after)
    assert.deepEqual(observed.current, observed.prior)
    assert.deepEqual(observed.view.files, [])
    assert.equal(observed.view.operationId, undefined)
    assert.deepEqual(contents(root), op ? initial : expected)
  })
  check('user-edit-during-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    let external
    once('beforeWrite', (dir, name) => { external = { [name]: manuallyEdit(dir, name) } })
    await assert.rejects(op ? rollback(root, op) : apply(root, plan))
    assert.deepEqual(contents(root), { ...(op ? expected : initial), ...external })
  })
  check('user-edit-after-temp-sync-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    const last = plan.files[1].path
    let text
    hooks.tempReady = file => {
      if (dirname(file) === root && file.includes('.' + last + '.')) {
        delete hooks.tempReady
        text = manuallyEdit(root, last)
      }
    }
    await assert.rejects(op ? rollback(root, op) : apply(root, plan))
    assert(text)
    assert.deepEqual(contents(root), { ...(op ? expected : initial), [last]: text })
  })
  check('same-bytes-replaced-before-receipt-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    const first = plan.files[0].path
    let userInode
    const inode = () => fs.statSync(join(root, first), { bigint: true }).ino
    once('afterRename', destination => {
      assert.equal(destination, join(root, first))
      const original = inode()
      reissue(root, first, read(root, first))
      userInode = inode()
      assert.notEqual(userInode, original)
    })
    await assert.rejects(op ? rollback(root, op) : apply(root, plan))
    const retained = { ...(op ? expected : initial), [first]: (op ? initial : expected)[first] }
    assert.deepEqual(contents(root), retained)
    assert.equal(inode(), userInode)
    assert.equal((await recovery(root)).status, 'blocked')
    await startup()
    assert.deepEqual(contents(root), retained)
    assert.equal(inode(), userInode)
  })
  check('last-write-drift-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    const [first, last] = plan.files.map(file => file.path)
    let edited
    hooks.afterWrite = (dir, name) => {
      if (name !== last) return
      delete hooks.afterWrite
      edited = manuallyEdit(dir, first)
    }
    await assert.rejects(op ? rollback(root, op) : apply(root, plan))
    assert.deepEqual(contents(root), { ...(op ? expected : initial), [first]: edited })
    assert.equal((await recovery(root)).status, 'blocked')
    await startup()
    assert.equal(read(root, first), edited)
  })
  check('drift-during-final-readback-' + phase, async () => {
    const { root, initial, expected } = project()
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    const [first, last] = plan.files.map(file => file.path)
    let edited
    function duringReadback() {
      hooks.afterRead = file => {
        if (file !== join(root, last) || edited) return
        delete hooks.afterRead
        edited = manuallyEdit(root, first)
      }
    }
    if (op) hooks.afterWrite = (_dir, name) => { if (name === last) duringReadback() }
    else hooks.afterJournal = journal => { if (journal.stage === 'applied') duringReadback() }
    await assert.rejects(op ? rollback(root, op) : apply(root, plan))
    assert(edited)
    assert.deepEqual(contents(root), { ...(op ? expected : initial), [first]: edited })
    assert.equal((await recovery(root)).status, 'blocked')
  })
  check('second-write-failure-' + phase, async () => {
    const { root, initial, expected } = project({ bom: true })
    const plan = await preview(root)
    const op = phase === 'rollback' ? await apply(root, plan) : undefined
    hooks.beforeWrite = (_dir, name) => {
      if (name === plan.files[1].path) { delete hooks.beforeWrite; fail() }
    }
    await assert.rejects(op ? rollback(root, op) : apply(root, plan), /Injected/)
    assert.deepEqual(contents(root), op ? expected : initial)
    if (op) {
      assert.equal((await recovery(root)).status, 'rollback_available')
      await rollback(root, op)
      assert.deepEqual(contents(root), initial)
    }
    assert.deepEqual(journalFiles(), {})
  })
}
check('after-rename-no-false-rollback', async () => {
  const { root, initial, expected } = project()
  const plan = await preview(root)
  const first = plan.files[0].path
  once('afterRename', destination => {
    assert.equal(destination, join(root, first))
    fail()
  })
  await assert.rejects(apply(root, plan), error => /Injected/.test(error.message) && !/was rolled back/.test(error.message))
  assert.deepEqual(contents(root), { ...initial, [first]: expected[first] })
  assert.equal((await recovery(root)).status, 'blocked')
  assert.equal((await persisted()).length, 1)
})
check('failed-progress-publication-compensates-known-write', async () => {
  const { root, initial } = project()
  once('beforeLink', destination => { assert(destination.endsWith('.progress')); fail() })
  await assert.rejects(apply(root, await preview(root)), /Injected/)
  assert.deepEqual(contents(root), initial)
  assert.deepEqual(journalFiles(), {})
})
check('same-bytes-replaced-during-compensation', async () => {
  const { root, initial, expected } = project()
  const plan = await preview(root)
  const [first, last] = plan.files.map(file => file.path)
  let saved
  hooks.beforeWrite = (dir, name) => {
    if (name !== last) return
    delete hooks.beforeWrite
    reissue(dir, first, expected[first])
    saved = fs.statSync(join(root, first), { bigint: true }).ino
    fail()
  }
  await assert.rejects(apply(root, plan))
  assert.deepEqual(contents(root), { ...initial, [first]: expected[first] })
  assert.equal(fs.statSync(join(root, first), { bigint: true }).ino, saved)
  assert.equal((await startup()).blocked, 1)
  assert.equal(read(root, first), expected[first])
})
if (process.platform === 'win32') check('windows-journal-transient-rename', async () => {
  const { root, expected } = project()
  let rejectedOnce = false
  let filesWritten = 0
  hooks.beforeWrite = () => { filesWritten++ }
  hooks.beforeRename = destination => {
    if (!destination.endsWith('.json') || rejectedOnce || !fs.existsSync(destination)) return
    rejectedOnce = true
    throw Object.assign(new Error('Temporary journal sharing error'), { code: 'EPERM', syscall: 'rename' })
  }
  const operation = await apply(root, await preview(root))
  assert(operation.ok && rejectedOnce)
  assert.equal(filesWritten, 2)
  assert.deepEqual(contents(root), expected)
  assert.equal((await recovery(root)).status, 'rollback_available')
})
check('cannot-overwrite-newer-journal', async () => {
  const { root } = project()
  await apply(root, await preview(root))
  const [record] = await persisted()
  await journal.writeProjectRefactorJournal({ ...record, stage: 'superseded' })
  await assert.rejects(journal.writeProjectRefactorJournal({ ...record, stage: 'applying' }))
  assert.equal((await persisted())[0].stage, 'superseded')
})
check('same-process-second-preview', async () => {
  const { root, expected } = project()
  const a = await preview(root), b = await preview(root, 'second', 'counter')
  once('afterWrite', async () => {
    await assert.rejects(apply(root, b, 'second'), /already active/)
  })
  await apply(root, a)
  await assert.rejects(apply(root, b, 'second'))
  assert.deepEqual(contents(root), expected)
})
check('independent-worktrees-same-path', async () => {
  const a = project(), b = project()
  const planA = await preview(a.root)
  const planB = await preview(b.root, 'second', 'counter')
  const [opA, opB] = await Promise.all([apply(a.root, planA), apply(b.root, planB, 'second')])
  assert.deepEqual(contents(a.root), a.expected)
  assert.equal(read(b.root, 'source.ts'), b.initial['source.ts'].replace('total', 'counter'))
  await rollback(a.root, opA)
  assert.deepEqual(contents(a.root), a.initial)
  assert(read(b.root, 'use.ts').includes('counter'))
  await rollback(b.root, opB, 'second')
  assert.deepEqual(contents(b.root), b.initial)
})
check('second-process-reads-during-active-apply', async () => {
  const { root, expected } = project()
  await held(root, async () => {
    const before = contents(root), records = journalFiles()
    const view = await recovery(root, 'second')
    assert.equal(view.operationId, undefined)
    assert.deepEqual(view.files, [])
    assert.deepEqual(contents(root), before)
    assert.deepEqual(journalFiles(), records)
  })
  assert.deepEqual(contents(root), expected)
})
check('second-process-competing-preview', async () => {
  const { root, expected } = project()
  const b = await preview(root, 'second', 'counter')
  await held(root, async resume => {
    const contended = Promise.withResolvers()
    once('contention', () => contended.resolve('lock-held'))
    const result = apply(root, b, 'second').then(() => 'applied', () => 'refused')
    const boundary = await Promise.race([result, contended.promise])
    await resume()
    assert.equal(await result, 'refused')
    assert.equal(boundary, 'lock-held')
  })
  assert.deepEqual(contents(root), expected)
})
check('startup-stale-scan-rechecks-completed-journal', async () => {
  const { root, expected } = project()
  await held(root, async resume => {
    once('afterScan', async scan => {
      assert.equal(scan.records[0].stage, 'applying')
      await resume()
    })
    assert.equal((await startup()).rollbackAvailable, 1)
  })
  assert.deepEqual(contents(root), expected)
})
for (const interrupt of ['before-progress', 'after-progress', 'unwritten-user-match', 'reissued', 'damaged-progress']) {
  check('process-crash-' + interrupt, async () => {
    const { root, initial, expected } = project({ bom: true })
    const early = interrupt === 'before-progress'
    const child = launch(root, early ? interrupt : 'after-progress')
    assert.equal(await child.done, early ? 71 : 72)
    const [record] = await persisted()
    assert.equal(record.stage, 'applying')
    const [first, second] = record.snapshots.map(snapshot => snapshot.path)
    assert.equal(read(root, first), expected[first])
    assert.equal(read(root, second), initial[second])
    if (interrupt === 'unwritten-user-match') write(root, second, expected[second])
    if (interrupt === 'reissued') reissue(root, first, expected[first])
    if (interrupt === 'damaged-progress') write(journalDir(), record.operationId + '.progress', '{bad')
    const prior = contents(root)
    const summary = await startup()
    if (interrupt === 'after-progress') {
      assert.equal(summary.recovered, 1)
      assert.deepEqual(contents(root), initial)
      const view = await recovery(root)
      assert.equal(view.status, 'auto_rolled_back')
      await ref.dismissProjectRefactorRecovery(root, 'owner', view.operationId)
      assert.deepEqual(journalFiles(), {})
    } else {
      assert.equal(summary.blocked, 1)
      assert.deepEqual(contents(root), prior)
      assert.equal((await startup()).blocked, 1)
      assert.deepEqual(contents(root), prior)
    }
  })
}
check('old-applied-journal-byte-checked-manual-rollback', async () => {
  const { root, initial } = project()
  const operation = await apply(root, await preview(root))
  const [record] = await persisted()
  const snapshots = record.snapshots.map(({ beforeVersion, afterVersion, ...legacy }) => legacy)
  await journal.writeProjectRefactorJournal({ ...record, snapshots })
  await rollback(root, operation)
  assert.deepEqual(contents(root), initial)
})
check('old-pending-journal-no-owned-version', async () => {
  const { root, expected } = project()
  await apply(root, await preview(root))
  const [record] = await persisted()
  const snapshots = record.snapshots.map(({ beforeVersion, afterVersion, ...legacy }) => legacy)
  await journal.writeProjectRefactorJournal({ ...record, stage: 'applying', snapshots })
  assert.equal((await startup()).blocked, 1)
  assert.deepEqual(contents(root), expected)
})
check('old-cached-operation-does-not-override-disk-state', async () => {
  const { root, expected } = project()
  const operation = await apply(root, await preview(root))
  const [record] = await persisted()
  await journal.writeProjectRefactorJournal({ ...record, stage: 'superseded' })
  await assert.rejects(rollback(root, operation))
  assert.deepEqual(contents(root), expected)
})
check('provider-checkpoint-cannot-rewind-files-or-tools', async () => {
  const { root, expected } = project()
  await apply(root, await preview(root))
  const writer = new TranscriptWriter('refactor-checkpoint')
  writer.next({ kind: 'user-message', messageId: 'first', text: 'rename the export', attachments: [] })
  writer.next({ kind: 'checkpoint', messageId: 'chat:first', userMessageId: 'first' })
  writer.next({ kind: 'tool-start', toolUseId: 'a', name: 'search_replace', input: {} })
  writer.next({ kind: 'tool-result', toolUseId: 'a', output: 'ok', isError: false })
  const before = writer.readAll()
  for (const mode of ['chat', 'files', 'both']) {
    const result = restoreProviderChatCheckpoint(writer, 'first', mode, false, () => assert.fail('unexpected rewind'))
    assert.equal(result.applied, false)
    if (mode === 'chat') assert.match(result.error, /工具/)
    assert.deepEqual(writer.readAll(), before)
    assert.deepEqual(contents(root), expected)
  }
})
async function main() {
  init()
  const failures = []
  for (const [index, test] of tests.entries()) {
    reset(index)
    try {
      await test.fn()
      verifyUserFiles()
      console.log('PASS', test.name)
    } catch (error) {
      failures.push(test.name)
      console.error('FAIL', test.name, error.message.slice(0, 400))
    }
  }
  console.log(JSON.stringify({ passed: tests.length - failures.length, total: tests.length, failures }))
  if (failures.length) process.exitCode = 1
}
main().finally(close)
