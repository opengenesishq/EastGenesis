'use strict'
// node --import tsx scripts/verify-r404-merge-worktree-identity.cjs
// These cases use real local repositories, patch descriptors, manual resolutions and
// the DAG replay path. Only the in-memory task store and unneeded integrations are replaced.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { basename, dirname, join, resolve, relative, isAbsolute, sep } = require('node:path')
const { Module } = require('node:module')
const { execFileSync } = require('node:child_process')
const temp = resolve('tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const base = fs.realpathSync(fs.mkdtempSync(join(temp, 'merge-identity-')))
assert.equal(dirname(base), fs.realpathSync(temp))
assert.match(basename(base), /^merge-identity-[\w-]+$/)
for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'XDG_CONFIG_HOME', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA']) process.env[key] = base
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Unexpected network call') }
const hooks = join(base, 'empty')
fs.mkdirSync(hooks)
const { isolatedLocalGitEnv } = require('../src/main/git/safe-git.ts')
const env = { ...isolatedLocalGitEnv(process.env), GIT_CEILING_DIRECTORIES: base }
const original = Module._load
let record, copyObservation, duringRead
Module._load = function (name, parent, main) {
  const caller = basename(parent?.filename || '')
  if (name === 'electron') return { app: { getAppPath: () => process.cwd(), getPath: () => base, isPackaged: false } }
  if (caller === 'worktree-operation-handlers.ts') {
    if (name === '../git/worktree-pr-draft-runtime') return {}
    if (name === '../task/task-snapshot') return {
      listTaskRuns: async id => id === record.id ? [structuredClone(record)] : []
    }
  }
  if (name.endsWith('/sessionManager')) throw Error('Unexpected session dependency from ' + caller)
  const loaded = original.call(this, name, parent, main)
  if (name === '../task/effect-reconciler' && caller === 'worktree-operation-handlers.ts') return {
    ...loaded,
    async reconcileEffect(effect) {
      const result = await loaded.reconcileEffect(effect)
      return copyObservation ? structuredClone(result) : result
    }
  }
  if (name === 'node:fs/promises' && caller === 'operation-effect-reconciler.ts') return {
    ...loaded,
    async readFile(path, ...args) {
      const bytes = await loaded.readFile(path, ...args)
      if (duringRead && path.endsWith('.patch')) {
        const replace = duringRead
        duringRead = undefined
        replace()
      }
      return bytes
    }
  }
  if (name === 'node:child_process' && caller === 'worktreeMerge.ts') return {
    ...loaded,
    spawnSync(command, args, options) {
      assert.equal(command, 'git')
      assert.equal(dirname(options.cwd), base)
      return loaded.spawnSync(command, args, { ...options, windowsHide: true })
    }
  }
  return loaded
}
const { buildEffectDescriptor, reconcileEffect } = require('../src/main/task/effect-reconciler.ts')
const { createTaskRun } = require('../src/main/task/task-run.ts')
const { manuallyResolveEffect } = require('../src/main/task/effect-ledger.ts')
const {
  taskDagAutoMergePatchOperationId, replayTaskDagAutoMergePatchEffect, executeTaskDagAutoMergePatchEffect
} = require('../src/main/ipc/worktree-operation-handlers.ts')
const { createSquashPatch, applySquashPatch, reverseSquashPatch, patchSha256 } = require('../src/main/worktreeMerge.ts')

function git(cwd, ...args) {
  assert.equal(dirname(cwd), base)
  return execFileSync('git', ['-c', 'core.hooksPath=' + hooks, '-c', 'core.fsmonitor=false',
    '-c', 'core.autocrlf=false', '-c', 'commit.gpgSign=false', '-c', 'protocol.allow=never',
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, env, windowsHide: true, encoding: 'utf8' }).trim()
}
function local(path) {
  const rel = relative(base, resolve(path))
  assert(rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}
function moveOwned(source, destination, worktreeOwner) {
  local(fs.realpathSync(source))
  local(destination)
  const parent = fs.realpathSync(dirname(destination))
  if (parent !== base) local(parent)
  assert(!fs.existsSync(destination))
  if (worktreeOwner) git(worktreeOwner, 'worktree', 'move', source, destination)
  else fs.renameSync(source, destination)
}
const write = (dir, name, text) => fs.writeFileSync(join(dir, name), text + '\n')
const read = (dir, name) => fs.readFileSync(join(dir, name), 'utf8')
const inode = path => fs.statSync(path, { bigint: true }).ino
let serial = 0
async function fixture(direction, executed) {
  const suffix = String(++serial)
  const root = join(base, 'root-' + suffix), tree = join(base, 'child-' + suffix)
  fs.mkdirSync(root)
  git(root, 'init', '-q', '--template=' + hooks)
  write(root, 'change.txt', 'before')
  write(root, 'untouched.txt', 'original')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'disposable sample')
  const head = git(root, 'rev-parse', 'HEAD')
  git(root, 'worktree', 'add', '-q', '--detach', tree, head)
  write(tree, 'change.txt', 'after')
  write(root, 'untouched.txt', 'staged')
  git(root, 'add', 'untouched.txt')
  write(root, 'untouched.txt', 'unstaged')
  write(root, 'untracked.txt', 'local')
  const patch = createSquashPatch(root, tree, join(base, 'patches'), head)
  assert(patch.ok, patch.error)
  const input = {
    sourceSessionId: 'child-' + suffix, taskId: 'first', executionId: 'dag-' + suffix, direction,
    repoRoot: root, worktreePath: tree, baseSha: head, headSha: patch.headSha,
    patchText: patch.patchText, patchPath: patch.path, patchSha256: patchSha256(patch.patchText)
  }
  if (direction === 'reverse') assert(applySquashPatch(root, patch.patchText).ok)
  const operationId = taskDagAutoMergePatchOperationId(input)
  const scope = 'operation:' + operationId
  const descriptor = await buildEffectDescriptor({ cwd: root, toolName: 'worktree_patch_apply', toolInput: input })
  const run = createTaskRun({ id: scope, sessionId: scope, taskId: operationId, now: 1 })
  run.effects = [{
    ...descriptor, id: operationId, effectKey: operationId, resourceKey: operationId, sessionId: scope,
    schemaVersion: 1, toolName: 'worktree_patch_apply', runId: scope, toolUseId: scope + ':effect:0',
    generation: 1, revision: 2, status: 'waiting_reconciliation', evidence: [], createdAt: 1, updatedAt: 1
  }]
  if (executed) assert((direction === 'reverse' ? reverseSquashPatch : applySquashPatch)(root, patch.patchText).ok)
  record = manuallyResolveEffect(run, operationId, executed ? 'confirmed_applied' : 'confirmed_not_applied', 5)
  const before = await reconcileEffect(record.effects[0])
  assert.equal(before.kind, executed ? 'confirmed' : 'not_applied')
  return { root, tree, head, input, operationId, index: git(root, 'ls-files', '--stage'), text: read(root, 'change.txt') }
}

function replaceDirectory(f, variant) {
  const { root, tree, head } = f
  const common = join(root, '.git')
  const saved = join(base, 'previous-' + serial)
  const replaced = variant === 'root' ? root : variant === 'common' ? common : tree
  const originalInode = inode(replaced)
  if (variant === 'root') {
    moveOwned(root, saved)
    fs.mkdirSync(root)
    moveOwned(join(saved, '.git'), common)
    for (const name of ['change.txt', 'untouched.txt', 'untracked.txt']) fs.copyFileSync(join(saved, name), join(root, name))
  } else if (variant === 'common') {
    moveOwned(common, saved)
    local(common)
    fs.cpSync(saved, common, { recursive: true, force: false, errorOnExist: true })
  } else {
    moveOwned(tree, saved, root)
    if (variant === 'missing') return
    git(root, 'worktree', 'add', '-q', '--detach', tree, head)
    write(tree, 'change.txt', variant === 'different' ? 'changed by another owner' : 'after')
  }
  assert.notEqual(inode(replaced), originalInode)
  assert.equal(git(root, 'rev-parse', 'HEAD'), head)
  assert.equal(git(tree, 'rev-parse', 'HEAD'), head)
}
async function test(direction, variant, executed) {
  copyObservation = false
  duringRead = undefined
  const f = await fixture(direction, executed)
  const stable = variant === 'unchanged'
  if (variant === 'copy') copyObservation = true
  else if (variant === 'late') duringRead = () => replaceDirectory(f, 'child')
  else if (!stable) replaceDirectory(f, variant)
  const replay = await replayTaskDagAutoMergePatchEffect(f.input)
  assert.equal(duringRead, undefined)
  const after = await reconcileEffect(record.effects[0])
  assert.equal(after.kind, stable || copyObservation ? (executed ? 'confirmed' : 'not_applied') : 'unresolved')
  assert.deepEqual(Object.keys(after).sort(), ['evidenceDigest', 'kind', 'reason', 'verifier'])
  if (stable) {
    if (executed) assert(replay?.ok && replay.operationId === f.operationId && replay.effectStatus === 'confirmed')
    else assert.equal(replay, null, 'the original authorized retry should remain available')
  } else {
    let calls = 0
    const result = await executeTaskDagAutoMergePatchEffect(f.input, async () => {
      calls++
      return { status: 'failed', error: 'unexpected dispatch', operationId: f.operationId, effectStatus: 'failed' }
    })
    assert.equal(calls, 0, 'a different physical worktree must never be retried')
    for (const receipt of [replay, result]) {
      assert.equal(receipt?.ok, false)
      assert.equal(receipt.reconciliationRequired, true)
      assert.equal(receipt.operationId, f.operationId)
      assert.match(receipt.error, /身份|核实/)
    }
  }
  assert.equal(git(f.root, 'ls-files', '--stage'), f.index)
  assert.equal(read(f.root, 'change.txt'), f.text)
  assert.equal(read(f.root, 'untouched.txt'), 'unstaged\n')
  assert.equal(read(f.root, 'untracked.txt'), 'local\n')
}
async function main() {
  let total = 0
  const failures = []
  for (const direction of ['apply', 'reverse']) {
    for (const [variant, executed] of [
      ['unchanged', true], ['unchanged', false], ['child', true], ['child', false], ['different', false],
      ['root', false], ['common', false], ['missing', false], ['copy', true], ['late', false]
    ]) {
      total++
      const name = [direction, variant, executed ? 'confirmed' : 'retry'].join('-')
      try {
        await test(direction, variant, executed)
        console.log('PASS', name)
      } catch (error) {
        failures.push(name)
        console.error('FAIL', name, error.stack.slice(0, 400))
      }
    }
  }
  console.log(JSON.stringify({ passed: total - failures.length, total, failures }))
  if (failures.length) process.exitCode = 1
}
main().finally(() => {
  Module._load = original
  assert.equal(dirname(fs.realpathSync(base)), fs.realpathSync(temp))
  fs.rmSync(base, { recursive: true, force: true })
})
