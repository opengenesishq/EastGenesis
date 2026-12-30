'use strict'
// node --import tsx scripts/verify-r404-multifile.cjs
// Real file-tool permissions, test runner, evidence files, renderer mutation
// handlers, operation gateway, local Git and npm. No app window or provider.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { join, resolve } = require('node:path')
const { Module } = require('node:module')
const { fixture } = require('./code-edit-review-required.cjs')
const profile = process.env.CAOGEN_USER_DATA_DIR
const sessionId = 'review-two-files'
const meta = { id: sessionId }
const original = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => profile, getAppPath: () => process.cwd(), isPackaged: false } }
  if (name === '../sessionManager') return { sessionManager: { get: id => id === sessionId ? { meta } : undefined } }
  return original.call(this, name, ...args)
}
const { executeInteractiveOperationEffectDiscardHunk: discard,
  executeInteractiveOperationEffectGitIndex: index } = require('../src/main/ipc/renderer-mutation-handlers.ts')
const { executeInteractiveOperationEffect: gateway } = require('../src/main/task/operation-effect-gateway.ts')
const { isolatedLocalGitEnv } = require('../src/main/git/safe-git.ts')
const { getWorkspaceDiff } = require('../src/main/gitDiff.ts')
const { discoverProjectTests, runProjectTest } = require('../src/main/projectTestRunner.ts')
const { projectTestRevision, rememberProjectTest, projectTestCommitReadiness } = require('../src/main/projectTestReviewGate.ts')
Module._load = original

const files = {
  'a.js': 'function subtotal(units, price) {\n  return units + price;\n}\nmodule.exports = subtotal\n',
  'b.js': 'function exceeds(value, limit) {\n  return value >= limit;\n}\nmodule.exports = exceeds\n'
}
const check = [
  "const subtotal = require('./a.js'), exceeds = require('./b.js')",
  'const a = subtotal(3, 4) === 12 && subtotal(0, 9) === 0',
  'const b = !exceeds(10, 10) && exceeds(11, 10) && !exceeds(9, 10)',
  "console.log('RESULT a=' + Number(a) + ' b=' + Number(b))",
  'if (!a || !b) process.exitCode = 1', ''
].join('\n')
const digest = data => createHash('sha256').update(data).digest('hex')
const checks = []
const evidence = new Map()
const operations = new Set()
function pass(label) { checks.push(label); console.log('PASS', label) }
function confirmed(outcome) {
  assert.equal(outcome.ok, true, outcome.error)
  assert.equal(outcome.effectStatus, 'confirmed')
  assert(outcome.operationId && !operations.has(outcome.operationId))
  operations.add(outcome.operationId)
}

async function main() {
  const f = await fixture(sessionId, files, '依次修复 a.js 和 b.js。每个文件只改 return 后的一行表达式。仅使用当前函数的形参。改后读回。')
  const { cwd } = f
  meta.cwd = cwd
  fs.writeFileSync(join(process.env.USERPROFILE, '.npmrc'), 'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n', { flag: 'wx' })
  fs.writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, scripts: { test: 'node check.cjs' } }) + '\n', { flag: 'wx' })
  fs.writeFileSync(join(cwd, 'check.cjs'), check, { flag: 'wx' })
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' + join(profile, 'empty'), ...args],
    { env: isolatedLocalGitEnv(process.env), cwd, windowsHide: true, timeout: 15000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '--quiet', '-b', 'fixture')
  git('config', 'core.autocrlf', 'false')
  git('config', 'user.name', 'Review Fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  git('add', '--', '.')
  git('commit', '--quiet', '-m', 'Initial failing fixture')
  const head = git('rev-parse', 'HEAD')
  const workspaceDigest = digest(resolve(cwd))
  const review = () => projectTestCommitReadiness(cwd, sessionId)
  const test = async (a, b) => {
    const before = await projectTestRevision(cwd)
    assert(before)
    const { commands } = discoverProjectTests(cwd)
    assert.equal(commands.length, 1)
    const result = await runProjectTest(cwd, sessionId, commands[0].id, undefined, before.digest)
    const expected = a && b ? 'passed' : 'failed'
    assert.equal(result.status, expected, result.stderr)
    assert.equal(result.exitCode, a && b ? 0 : 1)
    const marker = 'RESULT a=' + a + ' b=' + b
    assert(result.stdout.split(/\r?\n/).includes(marker), result.stdout)
    assert.equal(result.evidenceError, undefined)
    assert.equal(result.evidenceId, result.runId)
    const file = join(profile, 'project-test-evidence', workspaceDigest.slice(0, 24), result.runId + '.json')
    assert(!evidence.has(file))
    const bytes = fs.readFileSync(file)
    const record = JSON.parse(bytes)
    assert.equal(record.sessionId, sessionId)
    assert.equal(record.workspaceDigest, workspaceDigest)
    assert.equal(record.commandId, commands[0].id)
    assert.equal(record.evidenceId, result.runId)
    assert.equal(record.status, expected)
    assert.equal(record.exitCode, result.exitCode)
    assert.equal(record.outputDigest, digest(result.stdout + '\n' + result.stderr))
    assert.equal((await projectTestRevision(cwd)).digest, before.digest)
    evidence.set(file, digest(bytes))
    rememberProjectTest(sessionId, result, before)
    if (expected === 'failed') assert.equal((await review()).ok, false)
    pass('npm test ' + evidence.size + ' ' + expected + ' ' + marker)
    return result.runId
  }
  const edit = async (name, from, to, verified) => {
    assert.equal((await f.read(name)).ok, true)
    const response = await f.write(name, { replacements: [{ old_str: '  return ' + from + ';', new_str: '  return ' + to + ';' }] })
    assert.equal(response.ok, true, response.output)
    assert.equal(response.effectStatus, 'confirmed')
    assert.equal(f.receipt().codeReview.verified, verified - 1)
    assert.equal((await f.read(name)).ok, true)
    assert.deepEqual(f.receipt().codeReview, { verified, total: 2 })
    const expected = files[name].replace(from, to)
    assert.equal(f.disk(name), expected)
    pass('read, edit, read back and confirm ' + name)
    return expected
  }
  const preview = name => {
    const diff = getWorkspaceDiff(cwd, sessionId)
    assert(diff.ok && !diff.truncated)
    const file = diff.files.find(item => item.newPath === name)
    assert(file?.reviewDigest && file.hunks.length === 1)
    return { filePath: name, hunkPatch: file.hunks[0].patch, reviewDigest: file.reviewDigest }
  }
  const stage = h => index(sessionId, 'workspace:applyHunk', h, gateway, profile)
  const rollback = h => discard(sessionId, h.filePath, h.hunkPatch, gateway, profile, h.reviewDigest)
  await test(0, 0)
  const fixedA = await edit('a.js', 'units + price', 'units * price', 1)
  assert.equal(f.disk('b.js'), files['b.js'])
  await test(1, 0)
  const fixedB = await edit('b.js', 'value >= limit', 'value > limit', 2)
  const green = await test(1, 1)
  const a = preview('a.js'), b = preview('b.js')
  assert.deepEqual(await review(), { ok: true, runId: green })
  assert.equal((await projectTestCommitReadiness(cwd, 'unrelated-session')).ok, false)
  assert.equal((await rollback({ ...b, reviewDigest: a.reviewDigest })).ok, false)
  assert.equal((await stage({ ...a, reviewDigest: b.reviewDigest })).ok, false)
  assert.equal(git('diff', '--cached', '--name-only'), '')
  assert.equal(f.disk('b.js'), fixedB)
  pass('another session or a swapped review cannot claim the successful test or alter files')
  confirmed(await stage(a))
  assert.equal(git('show', ':a.js'), fixedA)
  assert.equal(git('show', ':b.js'), files['b.js'])
  assert.equal((await review()).ok, false)
  confirmed(await stage(b))
  assert.equal(git('show', ':b.js'), fixedB)
  assert.deepEqual(await review(), { ok: true, runId: green })
  pass('a partial stage blocks the tested commit, staging both recovers its exact receipt')
  confirmed(await index(sessionId, 'git:unstage', { paths: ['b.js'] }, gateway, profile))
  assert.equal((await review()).ok, false)
  const selected = preview('b.js')
  confirmed(await rollback(selected))
  assert.equal((await rollback(selected)).ok, false)
  assert.equal((await review()).ok, false)
  const directory = '.caogen/tmp/backup/'
  const backups = fs.readdirSync(join(cwd, directory))
  assert.equal(backups.length, 2)
  for (const name of Object.keys(files)) {
    const backup = backups.find(file => file.endsWith('_' + name))
    assert(backup)
    assert.equal(f.disk(directory + backup), files[name])
  }
  assert(f.disk('.caogen/audit.log').length > 0)
  const rawStatus = git('status', '--porcelain', '-z', '--untracked-files=all').split('\0').filter(Boolean)
  assert.deepEqual(rawStatus.sort(), ['M  a.js', '?? .caogen/audit.log', ...backups.map(file => '?? ' + directory + file)].sort())
  assert.deepEqual(getWorkspaceDiff(cwd, sessionId).files, [])
  pass('exact pre-edit backups and audit remain local and unstaged')
  assert.equal(f.disk('a.js'), fixedA)
  assert.equal(f.disk('b.js'), files['b.js'])
  assert.equal(git('show', ':a.js'), fixedA)
  assert.equal(git('show', ':b.js'), files['b.js'])
  assert.equal(git('rev-parse', 'HEAD'), head)
  pass('keep a.js, discard b.js exactly once and invalidate the green test')
  await test(1, 0)
  for (const [file, hash] of evidence) assert.equal(digest(fs.readFileSync(file)), hash)
  assert.equal(evidence.size, 4)
  assert.equal(operations.size, 4)
  pass('four distinct evidence records survived unchanged')
  console.log(JSON.stringify({ passed: checks.length, tests: evidence.size, operations: operations.size }))
}
main().catch(error => { console.error(error.stack); process.exitCode = 1 })
