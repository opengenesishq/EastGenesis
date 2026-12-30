'use strict'
// node --import tsx scripts/verify-r404-git-scratch.cjs
// Work only under the original generated Git fixtures. No network or CLI login.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const { join, delimiter } = require('node:path')
const { fixture, text, first, both, clean } = require('./project-git-review-required.cjs')
const { createGitScratch, isolatedLocalGitEnv, withSafeLocalGitConfig } = require('../src/main/git/safe-git.ts')
const { getWorkspaceDiff } = require('../src/main/gitDiff.ts')
const { planDiscardWorkspaceHunk } = require('../src/main/git/worktree-hunk-effect.ts')
const tests = []
function check(label, run) {
  try { run(); tests.push(label); console.log('PASS', label) }
  catch (e) { process.exitCode = 1; console.error('FAIL', label, clean(e.stack)) }
}

function temp(dir) {
  for (const key of ['TMPDIR', 'TMP', 'TEMP']) process.env[key] = dir
}
function git(cwd, env, ...args) {
  const result = spawnSync('git', withSafeLocalGitConfig(['-C', cwd, ...args]), {
    cwd, env, windowsHide: true, encoding: 'utf8', timeout: 15_000
  })
  assert.ifError(result.error)
  assert.equal(result.signal, null)
  return result
}

const outer = fixture(false)
outer.git('config', 'eastgenesis.parent', 'fixture')
const before = outer.git('ls-files', '--stage', '-z')
const source = fixture(false)
source.write(text, both)
const patch = getWorkspaceDiff(source.cwd, source.sessionId).files[0].hunks[1].patch
for (const nested of [false, true]) {
  const parent = nested ? join(outer.cwd, '临时 空间', 'cache') : outer.cwd
  fs.mkdirSync(parent, { recursive: true })
  temp(parent)
  const scope = nested ? 'ancestor' : 'parent'
  for (const kind of ['discard-hunk', 'pr-probe', 'git-probe']) {
    check(scope + ' repo cannot configure ' + kind, () => {
      const { cwd, env } = createGitScratch(kind)
      const control = git(cwd, isolatedLocalGitEnv(process.env), 'config', '--get', 'eastgenesis.parent')
      assert.equal(control.status, 0)
      assert.equal(control.stdout.trim(), 'fixture')
      const config = git(cwd, env, 'config', '--get', 'eastgenesis.parent')
      assert.equal(config.status, 1)
      assert.equal(config.stdout, '')
      assert.equal(git(cwd, env, 'rev-parse', '--show-toplevel').status, 128)
      if (kind !== 'discard-hunk') assert.equal(env.GCM_INTERACTIVE, 'Never')
    })
  }
  check(scope + ' project-local TEMP reverse preview matches exact bytes', () => {
    const listing = fs.readdirSync(parent)
    const result = planDiscardWorkspaceHunk(source.cwd, text, patch)
    assert(result.ok, result.error)
    assert.deepEqual(result.plan.preContent, Buffer.from(both))
    assert.deepEqual(result.plan.expectedContent, Buffer.from(first))
    assert.equal(source.read(text), both)
    assert.deepEqual(source.staged(), [])
    assert.deepEqual(fs.readdirSync(parent), listing)
  })
}
check('reject an ambiguous path list before creating scratch directories', () => {
  const parent = join(outer.cwd, 'temp' + delimiter + 'extra')
  fs.mkdirSync(parent)
  temp(parent)
  for (const kind of ['discard-hunk', 'pr-probe', 'git-probe']) {
    assert.throws(() => createGitScratch(kind), /分隔符/)
  }
  assert.deepEqual(fs.readdirSync(parent), [])
})
check('outer index, worktree and HEAD unchanged', () => {
  assert.equal(outer.git('ls-files', '--stage', '-z'), before)
  assert.equal(outer.git('status', '--porcelain', '--untracked-files=all'), '')
  assert.equal(outer.git('rev-list', '--count', 'HEAD').trim(), '1')
})
console.log(JSON.stringify({ passed: tests.length, failed: 10 - tests.length, network: false }))
