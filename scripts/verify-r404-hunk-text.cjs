'use strict'
// node --import tsx scripts/verify-r404-hunk-text.cjs
// Use actual Git with isolated config as the oracle, including the original
// diagnostics where --check succeeded but the simulated bytes were wrong.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { fixture, clean } = require('./project-git-review-required.cjs')
const { getWorkspaceDiff, applyHunk, currentHunk } = require('../src/main/gitDiff.ts')
const { planDiscardWorkspaceHunk } = require('../src/main/git/worktree-hunk-effect.ts')
const name = 'src/中文 脚本.txt'
let passed = 0, failed = 0
function check(label, body) {
  try { body(); passed++; console.log('PASS', label) }
  catch (e) { failed++; console.error('FAIL', label, clean(e.stack)); process.exitCode = 1 }
}
function prepare({ autocrlf = 'false', attr = '', eol = 'crlf', deleted, nested, noFinal, dirAttr, coreEol, legacy }) {
  const repo = fixture(false)
  const path = join(repo.cwd, name)
  const lines = ['first', 'before', 'last']
  if (!noFinal) lines.push('')
  const base = lines.join(eol === 'crlf' ? '\r\n' : '\n')
  if (!legacy) repo.git('config', 'core.autocrlf', autocrlf)
  if (coreEol) repo.git('config', 'core.eol', coreEol)
  if (attr) repo.write(dirAttr ? 'src/.gitattributes' : '.gitattributes', '*.txt ' + attr + '\n')
  repo.write(name, base)
  repo.git('add', '--', '.')
  repo.git('commit', '--quiet', '-m', 'Hunk fixture')
  if (legacy) repo.git('config', 'core.autocrlf', autocrlf)
  if (deleted) fs.unlinkSync(path)
  else repo.write(name, base.replace('before', 'after'))
  const cwd = nested ? join(repo.cwd, 'src') : repo.cwd
  const diff = getWorkspaceDiff(cwd, repo.sessionId)
  const file = diff.files.find(f => f.newPath === name || f.oldPath === name)
  assert(file?.reviewDigest && file.hunks.length === 1)
  return { repo, cwd, path, patch: file.hunks[0].patch, digest: file.reviewDigest }
}

const auto = { autocrlf: 'true' }
const crlf = { attr: 'text eol=crlf' }
const lf = { eol: 'lf' }
const input = { autocrlf: 'input' }
const rows = [{}, auto, { ...auto, deleted: true }, crlf, { ...crlf, deleted: true },
  { ...auto, attr: 'text eol=lf', ...lf }, { attr: 'text' }, { attr: '-text' },
  { ...input, ...lf }, { ...lf, nested: true }, { ...auto, nested: true }, { ...auto, ...lf },
  { attr: 'text eol=lf' }, { ...crlf, dirAttr: true, noFinal: true }, { ...auto, attr: '-text' },
  { ...auto, attr: 'text=auto eol=lf' }, { attr: 'text', coreEol: 'crlf', ...lf },
  { ...auto, legacy: true }, { ...input, noFinal: true }, { ...auto, noFinal: true, deleted: true }]
for (const [i, options] of rows.entries()) {
  check('Git bytes ' + (i + 1) + ' ' + JSON.stringify(options), () => {
    const { repo, cwd, path, patch } = prepare(options)
    const index = repo.git('ls-files', '--stage', '-z')
    const before = options.deleted ? undefined : fs.readFileSync(path)
    const plan = planDiscardWorkspaceHunk(cwd, name, patch)
    if (before) assert.deepEqual(fs.readFileSync(path), before)
    else assert(!fs.existsSync(path))
    // The oracle only touches this disposable generated repository.
    const result = applyHunk(cwd, name, patch, { reverse: true })
    assert(result.ok, result.error)
    const actual = fs.readFileSync(path)
    assert.equal(actual.toString().replaceAll('\r\n', '\n'), 'first\nbefore\nlast' + (options.noFinal ? '' : '\n'))
    assert.equal(repo.git('ls-files', '--stage', '-z'), index)
    assert(plan.ok, plan.error)
    assert.deepEqual(plan.plan.preContent, before)
    assert.deepEqual(plan.plan.expectedContent, actual)
  })
}

for (const [label, mutate] of [
  ['configuration', repo => repo.git('config', 'core.autocrlf', 'true')],
  ['untracked local attributes', repo => repo.write('src/.gitattributes', '*.txt text eol=crlf\n')],
  ['private attributes', repo => repo.write('.git/info/attributes', '*.txt text eol=crlf\n')]
]) {
  check('stale preview rejected after ' + label, () => {
    const { cwd, repo, patch, digest } = prepare(lf)
    assert(currentHunk(cwd, repo.sessionId, name, patch, digest))
    mutate(repo)
    assert(!currentHunk(cwd, repo.sessionId, name, patch, digest))
    const latest = getWorkspaceDiff(cwd, repo.sessionId).files.find(f => f.newPath === name)
    assert(latest.reviewDigest && latest.reviewDigest !== digest)
    assert(currentHunk(cwd, repo.sessionId, name, latest.hunks[0].patch, latest.reviewDigest))
    assert.equal(repo.read(name), 'first\nafter\nlast\n')
    assert.deepEqual(repo.staged(), [])
  })
}
check('unrelated path attributes preserve a valid preview', () => {
  const { cwd, repo, patch, digest } = prepare(lf)
  repo.write('.git/info/attributes', '*.md text eol=lf\n')
  assert(currentHunk(cwd, repo.sessionId, name, patch, digest))
})
check('do not inject a repository filter or unexpected attribute into a scratch policy', () => {
  const { cwd, repo, patch } = prepare(lf)
  repo.write('.git/info/attributes', '*.txt filter=missing\n')
  const result = planDiscardWorkspaceHunk(cwd, name, patch)
  assert(!result.ok)
  assert.match(result.error, /filter/)
  assert.equal(repo.read(name), 'first\nafter\nlast\n')
})
console.log(JSON.stringify({ passed, failed }))
