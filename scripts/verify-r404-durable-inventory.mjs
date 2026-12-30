#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { DURABLE_WRITE_REGISTRY } from './durable-write-registry.mjs'
import { discoverDurableWriteModules, validateDurableWriteRegistry } from './lib/durable-write-inventory.mjs'

const root = resolve(import.meta.dirname, '..')
const base = '35bf3d6'
const gitRead = (...args) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
})
const main = file => 'src/main/' + file
const source = file => readFileSync(resolve(root, main(file)), 'utf8')
const discovery = discoverDurableWriteModules(root)
const writers = new Map(DURABLE_WRITE_REGISTRY.map(entry => [entry.file.slice('src/main/'.length), entry]))
const checks = []
const check = (name, run) => { run(); checks.push(name) }

// Inspect the old registry without importing or executing code from the historical checkout.
const old = new Set()
const registryAst = ts.createSourceFile('baseline.mjs', gitRead('show', base + ':scripts/durable-write-registry.mjs'),
  ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
function historicalRegistrations(node) {
  if (ts.isCallExpression(node) && node.arguments.length && ts.isStringLiteral(node.arguments[0])) {
    const file = node.arguments[0].text
    if (file.startsWith('src/main/') && file.endsWith('.ts')) old.add(file)
  }
  ts.forEachChild(node, historicalRegistrations)
}
historicalRegistrations(registryAst)
// Snapshot jobs execute in a nested export. Read from the Git tree root, not its cwd prefix.
const oldTree = new Set(gitRead('ls-tree', '--full-tree', '-r', '--name-only', base, '--', 'src/main').split(/\r?\n/))
const removed = [...old].filter(file => !oldTree.has(file)).sort()
const additions = DURABLE_WRITE_REGISTRY.filter(entry => !old.has(entry.file))
const legacy = additions.filter(entry => oldTree.has(entry.file))
const scratch = 'git/hunk-text-rules.ts'
check('all observed modules still pass the original inventory validator', () => {
  assert.deepEqual(validateDurableWriteRegistry(DURABLE_WRITE_REGISTRY, discovery), [])
})
check('five stale names were already absent in the handoff tree', () => {
  assert.equal(old.size, 112)
  assert.deepEqual(removed, ['media/media-ffmpeg.ts', 'media/media-provider-runtime.ts', 'media/media-runtime.ts',
    'remote/store.ts', 'vendorIcons.ts'].map(main).sort())
  for (const file of removed) assert.ok(!writers.has(file.slice('src/main/'.length)), file)
})
check('historical omissions and the new isolated Git rehearsal remain distinct', () => {
  assert.equal(legacy.length, 41)
  assert.ok(!oldTree.has(main(scratch)))
  assert.ok(writers.has(scratch))
})

const purgeDelegates = new Map([
  ['data-lifecycle/context-pack-files.ts', ['purgeContextPackFiles']],
  ['data-lifecycle/preparation-data-files.ts', ['purgePreparationData']],
  ['data-lifecycle/submission-receipt-files.ts', ['purgeSessionSubmissionReceipts', 'purgeProjectSubmissionReceipts']],
  ['data-lifecycle/task-execution-authority-data-files.ts', ['purgeTaskExecutionAuthorityFiles']],
  ['media/media-files.ts', ['purgeLegacyMediaProviderOutputFiles', 'purgeMediaProjectFiles']]
])
const exclusive = ['code-forge/verification-evidence.ts', 'data-lifecycle/preparation-portability.ts',
  'data-lifecycle/submission-receipt-portability.ts', 'ipc/composer-review-handlers.ts']
function assertDelegate(entry, file, delegate) {
  assert.equal(entry.strategy, 'delegated_atomic', file)
  assert.equal(entry.delegate, main(delegate), file)
  assert.ok(writers.has(delegate), delegate)
}
check('five removal helpers identify their real callers', () => {
  for (const [file, methods] of purgeDelegates) {
    const delegate = file.startsWith('media/') ? 'data-lifecycle/project-deletion-coordinator.ts' : 'data-lifecycle/project-session-purge.ts'
    assertDelegate(writers.get(file), file, delegate)
    for (const method of methods) {
      assert.ok(source(file).includes('function ' + method + '('), method)
      assert.ok(source(delegate).includes(method + '('), method)
    }
  }
})
check('exclusive receipts, imports and user saves have an actual no-replace delegate', () => {
  for (const file of exclusive) {
    assertDelegate(writers.get(file), file, 'durable-file.ts')
    assert.match(source(file), /writeDurableFile(?:Sync)?\([^\n]*replace:\s*false/)
  }
  assert.match(source('durable-file.ts'), /\blinkSync\(temporary, target\)/)
  assert.match(source('durable-file.ts'), /\bawait link\(temporary, target\)/)
})

// A syntactically valid exemption or delegate can still misdescribe the actual operation.
const ephemeral = new Set(['launcher.ts', 'sites/local-site-preview.ts', 'sites/site-deployment-snapshot.ts', scratch].map(main))
function assertScope(entry, observed = discovery.find(item => item.file === entry.file)) {
  assert.equal(entry.owner, entry.file, 'incorrect owner')
  assert.equal(entry.recovery === 'exempt', ephemeral.has(entry.file), 'incorrect exemption')
  assert.equal(entry.dataClass === 'ephemeral_runtime', ephemeral.has(entry.file), 'incorrect runtime boundary')
  if (entry.recovery === 'verified') assert.fail('recovery requires independent evidence review')
  if (entry.strategy === 'atomic_fsync_rename') {
    assert.ok(observed.sinks.some(item => /^writeDurableFile(Sync)?$/.test(item.operation)), 'missing durable writer')
  }
}
check('new entries cannot silently promote a writer or claim a bare rename flushes data', () => {
  for (const entry of [...legacy, writers.get(scratch)]) assertScope(entry)
})
check('Windows bootstrap descriptor is an IPC pipe', () => {
  assert.match(source('launcher.ts'), /writeSync\(3, sample\)/)
  assert.match(source('security/windows-storage-startup.ts'), /stdio:\s*\['ignore', 'ignore', 'ignore', 'pipe'\]/)
})
check('site preview uses exclusive copies with cleanup on failure and expiration', () => {
  const preview = source('sites/local-site-preview.ts')
  const copy = source('sites/site-deployment-snapshot.ts')
  assert.match(preview, /await freezeSiteFiles\(/)
  assert.match(preview, /await rm\(entry\.directory,/)
  assert.match(copy, /writeFile\(target, content, \{[^}]*flag: 'wx'/)
  assert.match(copy, /catch \(error\) \{ await rm\(destination,/)
})
function assertScratch(helper, caller) {
  assert.match(helper, /join\(root, 'checkout-attributes'\)/)
  assert.match(helper, /writeFileSync\(file,[^\n]*flag: 'wx', mode: 0o600/)
  assert.match(caller, /cwd: scratch, env \} = createGitScratch\('discard-hunk'\)[\s\S]*?scratchConversionArgs\(scratch, rules\)[\s\S]*?finally \{\s*rmSync\(scratch,/)
}
const caller = source('git/worktree-hunk-effect.ts')
check('Git attributes are private, exclusive and removed by the caller', () => assertScratch(source(scratch), caller))
const fakeExemption = { dataClass: 'ephemeral_runtime', strategy: 'ephemeral', version: 'not_applicable',
  schema: 'not_applicable', recovery: 'exempt', gap: undefined, exemption: 'Temporary file with no recoverable data.' }
for (const file of ['ipc/knowledge-handlers.ts', 'temporary-task/temporary-task-service.ts', 'external-browser-cdp.ts']) {
  check('reject false temporary exemption for ' + file, () => {
    assert.throws(() => assertScope({ ...writers.get(file), ...fakeExemption }), /incorrect exemption/)
  })
}
check('reject plausible but incorrect cleanup delegate', () => {
  const file = 'data-lifecycle/context-pack-files.ts'
  const fake = { ...writers.get(file), delegate: main('durable-file.ts') }
  assert.throws(() => assertDelegate(fake, file, 'data-lifecycle/project-session-purge.ts'), /context-pack-files/)
})
check('reject invented recovery evidence', () => {
  const fake = { ...writers.get('task/session-input-service.ts'), recovery: 'verified', evidence: ['unit tests'] }
  assert.throws(() => assertScope(fake), /independent evidence/)
})
check('reject unflushed rename presented as durable publication', () => {
  const fake = { ...writers.get('mcp/mcp-oauth-store.ts'), strategy: 'atomic_fsync_rename' }
  const onlyRename = { sinks: [{ operation: 'writeFileSync' }, { operation: 'renameSync' }] }
  assert.throws(() => assertScope(fake, onlyRename), /missing durable writer/)
})
check('reject Git rehearsal redirected to the repository', () => {
  const fake = caller.replace('scratchConversionArgs(scratch, rules)', 'scratchConversionArgs(repoRoot, rules)')
  assert.throws(() => assertScratch(source(scratch), fake), assert.AssertionError)
})
console.log(JSON.stringify({ base, historical: legacy.length, removed: removed.length,
  addedSinceHandoff: additions.filter(entry => !oldTree.has(entry.file)).map(entry => entry.file),
  gaps: DURABLE_WRITE_REGISTRY.filter(entry => entry.recovery === 'gap').map(entry => entry.file),
  passed: checks.length, checks }, null, 2))
