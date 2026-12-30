'use strict'
// node --import tsx scripts/project-git-review-required.cjs [new-report.json]
// Runs real Git and npm against generated local fixtures. Only Electron's
// app path is substituted. No installed profile, existing repository or remote.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const Module = require('node:module')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')

const report = require.main === module && process.argv[2] && resolve(process.argv[2])
if (report) assert(!fs.existsSync(report), 'Use a fresh report path')
const root = fs.mkdtempSync(join(tmpdir(), 'eg-git-review-'))
const profile = join(root, 'profile')
fs.mkdirSync(profile)
for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']) process.env[name] = profile
for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = root
for (const name of Object.keys(process.env)) if (/^GIT_/i.test(name)) delete process.env[name]
process.env.CAOGEN_USER_DATA = profile
fs.writeFileSync(join(profile, '.npmrc'), 'offline=true\naudit=false\nfund=false\nupdate-notifier=false\n')
const originalLoad = Module._load
Module._load = function (id, ...args) {
  if (id === 'electron') return { app: { getPath: () => profile, isPackaged: false } }
  return originalLoad.call(this, id, ...args)
}
const { gitCommit, gitStatus, gitDiff } = require('../src/main/git/git-helper.ts')
const { getWorkspaceDiff, currentHunk, applyHunk } = require('../src/main/gitDiff.ts')
const { buildGitIndexEffectTarget, executeGitIndexEffectTarget, reconcileGitIndexEffectTarget } = require('../src/main/git/git-index-effect.ts')
const { planDiscardWorkspaceHunk } = require('../src/main/git/worktree-hunk-effect.ts')
const { discoverProjectTests, runProjectTest } = require('../src/main/projectTestRunner.ts')
const { projectTestRevision, rememberProjectTest, projectTestCommitReadiness } = require('../src/main/projectTestReviewGate.ts')
const { executeGitTool } = require('../src/main/agent/tools/git-tools.ts')
const { buildEffectDescriptor } = require('../src/main/task/effect-reconciler.ts')
const { isolatedLocalGitEnv } = require('../src/main/git/safe-git.ts')
Module._load = originalLoad

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const text = '模块 有空格/main [1].txt'
const initial = Array.from({ length: 22 }, (_, n) => n === 1 ? '-- before' : 'line ' + n).join('\n') + '\n'
const first = initial.replace('-- before', '++ after')
const both = first.replace('line 19', 'changed 19')
const manifest = JSON.stringify({ name: 'local-test', private: true, scripts: { test: 'node check.cjs' } }) + '\n'
const message = 'Record only verified changes'
const rows = []
const executions = []
const sources = ['git/git-helper', 'agent/tools/git-tools', 'gitDiff', 'git/git-index-effect', 'git/git-index-input',
  'git/git-index-state', 'git/runtime-paths', 'projectTestReviewGate', 'projectTestRunner', 'ipc/renderer-mutation-handlers',
  'task/effect-reconciler'].map(name => 'src/main/' + name + '.ts').concat('scripts/project-git-review-required.cjs')
const fingerprints = () => Object.fromEntries(sources.map(name => [name, digest(fs.readFileSync(join(__dirname, '..', name)))]))
const before = fingerprints()
const clean = value => String(value).replaceAll(root, '<fixture>').replaceAll(process.cwd(), '<lab>').slice(0, 700)

async function check(name, fn) {
  try {
    await fn()
    rows.push({ name, ok: true })
    console.log('PASS', name)
  } catch (e) {
    rows.push({ name, ok: false, error: clean(e.message) })
    console.error('FAIL', name, clean(e.stack))
    process.exitCode = 1
  }
}

function fixture(withTests = true) {
  const cwd = fs.mkdtempSync(join(root, 'repo-'))
  const sessionId = randomUUID()
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' + join(profile, 'empty'), ...args],
    { env: isolatedLocalGitEnv(process.env), cwd, windowsHide: true, timeout: 15000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const write = (name, data) => {
    const target = join(cwd, name)
    fs.mkdirSync(dirname(target), { recursive: true })
    fs.writeFileSync(target, data)
  }
  const read = name => fs.readFileSync(join(cwd, name), 'utf8')
  git('init', '--quiet', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  git('config', 'user.name', 'Local Fixture')
  git('config', 'user.email', 'fixture@example.invalid')
  write(text, initial)
  write('side.txt', 'initial\n')
  if (withTests) {
    write('package.json', manifest)
    write('check.cjs', "if (require('node:fs').readFileSync('side.txt', 'utf8') === 'fail\\n') process.exitCode = 1\n")
  }
  git('add', '--', '.')
  git('commit', '--quiet', '-m', 'Fixture')
  const head = () => git('rev-parse', 'HEAD').trim()
  const staged = () => git('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean).sort()
  const review = (id = sessionId) => projectTestCommitReadiness(cwd, id)
  const target = async () => (await buildEffectDescriptor({ cwd, sessionId, toolName: 'git_commit', toolInput: { message } })).target
  const commit = (effectTarget, args = {}, id = sessionId) => executeGitTool('git_commit', { message, ...args }, cwd, { sessionId: id, effectTarget })
  const test = async (expected = 'passed', remember = true) => {
    const revision = await projectTestRevision(cwd)
    assert(revision, 'Missing test revision')
    const { commands } = discoverProjectTests(cwd)
    assert.equal(commands.length, 1)
    const run = await runProjectTest(cwd, sessionId, commands[0].id, undefined, revision.digest)
    executions.push({ id: run.runId, status: run.status, exit: run.exitCode, evidenceCreated: run.evidenceId === run.runId })
    assert.equal(run.status, expected, clean(run.stderr))
    assert.equal(run.evidenceId, run.runId)
    assert.equal(run.evidenceError, undefined)
    assert.equal((await projectTestRevision(cwd))?.digest, revision.digest)
    if (remember) rememberProjectTest(sessionId, run, revision)
    return { revision, run }
  }
  const index = (toolName, toolInput = {}) => {
    const input = { cwd, toolName, toolInput }
    const frozen = buildGitIndexEffectTarget(input)
    const result = executeGitIndexEffectTarget(frozen, input)
    assert(result.ok, result.error)
    assert.equal(reconcileGitIndexEffectTarget(frozen).kind, 'confirmed')
    return frozen
  }
  return { cwd, sessionId, git, write, read, head, staged, review, target, commit, test, index }
}

async function commitCases() {
  await check('agent-rejects-missing-effect-target', async () => {
    const r = fixture(false)
    r.write('side.txt', 'changed\n')
    r.git('add', '--', 'side.txt')
    const head = r.head()
    const result = await r.commit(undefined)
    assert.equal(r.head(), head, 'Agent created a commit without a frozen target')
    assert(!result.ok)
  })
  await check('agent-rejects-fake-test-id-and-untrusted-json', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const head = r.head()
    const id = randomUUID()
    const directory = join(profile, 'project-test-evidence', digest(r.cwd).slice(0, 24))
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(join(directory, id + '.json'), JSON.stringify({ sessionId: r.sessionId, status: 'passed', exitCode: 0, evidenceId: id }))
    assert(!(await r.review()).ok)
    const result = await r.commit(await r.target(), { projectTestRunId: id })
    assert.equal(r.head(), head, 'Agent created a commit without a session test')
    assert(!result.ok)
  })
  await check('forged-in-memory-passed-record-rejected', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const id = randomUUID()
    const commandId = discoverProjectTests(r.cwd).commands[0].id
    rememberProjectTest(r.sessionId, { runId: id, evidenceId: id, status: 'passed', exitCode: 0, commandId }, await projectTestRevision(r.cwd))
    assert(!(await r.review()).ok, 'Handmade passed result accepted')
  })
  await check('failed-test-cannot-be-relabelled-or-committed', async () => {
    const r = fixture()
    r.write('side.txt', 'fail\n')
    r.git('add', '--', 'side.txt')
    const head = r.head()
    const { run, revision } = await r.test('failed')
    assert(!(await r.review()).ok)
    run.status = 'passed'
    run.exitCode = 0
    rememberProjectTest(r.sessionId, run, revision)
    assert(!(await r.review()).ok, 'Failed result was relabelled as passed')
    assert(!(await r.commit(await r.target())).ok)
    assert.equal(r.head(), head)
  })
  for (const name of ['side.txt', 'untested.txt']) {
    await check('staged-file-plus-omitted-' + name, async () => {
      const r = fixture()
      r.write(text, both)
      r.write(name, 'used by tests\n')
      await r.test()
      r.git('add', '--', text)
      const partial = await r.review()
      assert(!partial.ok, 'Commit would omit tested change in ' + name)
      assert.deepEqual(r.staged(), [text])
      r.git('add', '--', name)
      assert((await r.review()).ok, 'Staging the same tested bytes should not invalidate the proof')
    })
  }
  await check('same-file-partial-index-needs-both-hunks', async () => {
    const r = fixture()
    r.write(text, both)
    await r.test()
    const file = getWorkspaceDiff(r.cwd, r.sessionId).files[0]
    r.index('workspace_apply_hunk', { filePath: text, hunkPatch: file.hunks[0].patch })
    assert.equal(r.git('show', ':' + text), first)
    assert.equal(r.read(text), both)
    assert(!(await r.review()).ok)
    r.index('git_stage', { paths: [text] })
    assert.equal(r.git('show', ':' + text), both)
    assert((await r.review()).ok)
  })
  await check('test-result-bound-to-originating-session', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const { run, revision } = await r.test('passed', false)
    const other = randomUUID()
    assert(!(await r.review(other)).ok)
    rememberProjectTest(other, run, revision)
    assert(!(await r.review(other)).ok, 'Another session reused the successful run')
    rememberProjectTest(r.sessionId, run, revision)
    assert((await r.review()).ok)
    rememberProjectTest(r.sessionId, run, revision)
    assert(!(await r.review()).ok, 'The same result object replayed twice')
  })
  await check('test-result-bound-to-its-original-revision', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const { run } = await r.test('passed', false)
    r.write('side.txt', 'fail\n')
    r.git('add', '--', 'side.txt')
    rememberProjectTest(r.sessionId, run, await projectTestRevision(r.cwd))
    assert(!(await r.review()).ok, 'Old test attached to a newer revision')
  })
  await check('post-test-worktree-change-blocks-agent-despite-unchanged-index', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const head = r.head()
    await r.test()
    const target = await r.target()
    r.write('side.txt', 'fail\n')
    const result = await r.commit(target)
    assert.equal(r.head(), head, 'Agent ignored a post-test worktree change')
    assert(!result.ok)
    assert(!(await r.review()).ok)
  })
  await check('test-disappearing-after-passing-does-not-bypass-review', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    await r.test()
    r.write('package.json', '{}\n')
    assert(!(await r.review()).ok, 'Disappearing test command bypassed the check')
    assert(!(await r.review()).ok, 'Second check lost the original session test requirement')
    assert(!(await r.commit(await r.target())).ok)
  })
  await check('branch-switch-blocks-old-test-and-effect-target', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    await r.test()
    const target = await r.target()
    r.git('switch', '--quiet', '-c', 'other')
    assert(!(await r.review()).ok)
    assert(!gitCommit(r.cwd, message, target).ok)
    assert.equal(r.head(), target.preHead)
  })
  await check('message-and-index-must-match-frozen-target', async () => {
    const r = fixture(false)
    r.write('side.txt', 'changed\n')
    r.git('add', '--', 'side.txt')
    const target = await r.target()
    assert(!(await r.commit(target, { message: 'different' })).ok)
    r.write('side.txt', 'newer\n')
    r.git('add', '--', 'side.txt')
    assert(!(await r.commit(target)).ok)
    assert.equal(r.head(), target.preHead)
  })
  for (const withTests of [false, true]) {
    await check(withTests ? 'approved-agent-commit-after-real-project-test' : 'approved-agent-commit-in-repository-with-no-tests', async () => {
      const r = fixture(withTests)
      r.write(text, both)
      if (withTests) await r.test()
      r.write('.caogen/audit.log', 'runtime\n')
      r.git('add', '--', text)
      const target = await r.target()
      const result = await r.commit(target)
      assert(result.ok, result.output)
      assert.notEqual(r.head(), target.preHead)
      assert.equal(r.git('show', 'HEAD:' + text), both)
      assert.equal(r.git('diff-tree', '--no-commit-id', '--name-only', '-r', '-z', 'HEAD'), text + '\0')
    })
  }
}

async function reviewCases() {
  await check('changed-or-missing-evidence-blocks-commit', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    const { run } = await r.test()
    assert((await r.review()).ok)
    const evidence = join(profile, 'project-test-evidence', digest(r.cwd).slice(0, 24), run.runId + '.json')
    const original = fs.readFileSync(evidence)
    fs.writeFileSync(evidence, JSON.stringify({ ...JSON.parse(original), commandId: 'different' }))
    assert(!(await r.review()).ok)
    fs.writeFileSync(evidence, original)
    assert(!(await r.review()).ok, 'Invalidated record should require a new run')
    const again = await r.test()
    const fresh = join(dirname(evidence), again.run.runId + '.json')
    fs.renameSync(fresh, fresh + '.missing')
    assert(!(await r.review()).ok)
  })
  await check('a-failed-rerun-invalidates-a-prior-pass', async () => {
    const r = fixture()
    r.write('side.txt', 'changed\n')
    r.git('add', '--', 'side.txt')
    await r.test()
    assert((await r.review()).ok)
    r.write('side.txt', 'fail\n')
    await r.test('failed')
    r.write('side.txt', 'changed\n')
    assert(!(await r.review()).ok)
  })
  await check('changed-package-command-cannot-use-a-prior-test', async () => {
    const r = fixture()
    r.write(text, both)
    r.git('add', '--', text)
    await r.test()
    r.write('package.json', manifest.replace('node check.cjs', 'node replacement.cjs'))
    r.git('add', '--', 'package.json')
    assert(!(await r.review()).ok)
  })
  await check('new-untracked-file-after-passing-invalidates-review', async () => {
    const r = fixture()
    r.write(text, first)
    r.git('add', '--', text)
    await r.test()
    r.write('unexpected.js', 'new\n')
    assert(!(await r.review()).ok)
    r.git('add', '--', 'unexpected.js')
    assert(!(await r.review()).ok)
  })
  await check('frozen-index-rejects-changed-input-or-intervening-staging', () => {
    const r = fixture(false)
    r.write('side.txt', 'changed\n')
    r.write(text, first)
    const input = { toolName: 'git_stage', cwd: r.cwd, toolInput: { paths: [text] } }
    const frozen = buildGitIndexEffectTarget(input)
    assert(!executeGitIndexEffectTarget(frozen, { ...input, toolInput: { paths: ['side.txt'] } }).ok)
    assert.deepEqual(r.staged(), [])
    r.git('add', '--', 'side.txt')
    assert(!executeGitIndexEffectTarget(frozen, input).ok)
    assert.deepEqual(r.staged(), ['side.txt'])
  })
  await check('two-hunks-cjk-spaces-and-plus-minus-body', () => {
    const r = fixture(false)
    r.write(text, both)
    const diff = getWorkspaceDiff(r.cwd, r.sessionId)
    assert(diff.ok && !diff.truncated)
    assert.equal(diff.files.length, 1)
    const [file] = diff.files
    assert.equal(file.newPath, text)
    assert.equal(file.oldPath, text)
    assert.equal(file.hunks.length, 2)
    const [left, right] = file.hunks
    assert(left.patch.includes('\n--- before\n+++ after\n'))
    assert(left.lines.some(line => line.type === 'delete' && line.text === '-- before'))
    assert(left.lines.some(line => line.type === 'add' && line.text === '++ after'))
    assert(currentHunk(r.cwd, r.sessionId, text, right.patch, file.reviewDigest))
    const frozen = planDiscardWorkspaceHunk(r.cwd, text, right.patch)
    assert(frozen.ok, frozen.error)
    assert.equal(frozen.plan.expectedContent.toString('utf8'), first)
    assert(applyHunk(r.cwd, text, right.patch, { reverse: true }).ok)
    assert.equal(r.read(text), first)
    assert.deepEqual(r.staged(), [])
    assert(!currentHunk(r.cwd, r.sessionId, text, left.patch, file.reviewDigest))
  })
  await check('cross-session-stale-patch-and-path-mismatch-blocked', () => {
    const r = fixture(false)
    r.write(text, first)
    const [file] = getWorkspaceDiff(r.cwd, r.sessionId).files
    const { patch } = file.hunks[0]
    assert(currentHunk(r.cwd, r.sessionId, text, patch, file.reviewDigest))
    assert(!currentHunk(r.cwd, randomUUID(), text, patch, file.reviewDigest))
    assert(!currentHunk(r.cwd, r.sessionId, text, patch + '\n', file.reviewDigest))
    assert(!currentHunk(r.cwd, r.sessionId, text, patch, undefined))
    assert(!currentHunk(r.cwd, r.sessionId, 'side.txt', patch, file.reviewDigest))
    assert(!planDiscardWorkspaceHunk(r.cwd, 'side.txt', patch).ok)
    r.write(text, first + 'outside\n')
    assert(!currentHunk(r.cwd, r.sessionId, text, patch, file.reviewDigest))
    assert.equal(r.read(text), first + 'outside\n')
    assert.equal(r.read('side.txt'), 'initial\n')
  })
  await check('deleted-file-restores-only-its-original-path', () => {
    const r = fixture(false)
    fs.renameSync(join(r.cwd, text), join(r.cwd, 'moved.txt'))
    const deleted = getWorkspaceDiff(r.cwd, r.sessionId).files.find(file => file.status === 'deleted')
    assert.equal(deleted?.oldPath, text)
    const patch = deleted.hunks[0].patch
    assert(currentHunk(r.cwd, r.sessionId, text, patch, deleted.reviewDigest))
    const frozen = planDiscardWorkspaceHunk(r.cwd, text, patch)
    assert(frozen.ok, frozen.error)
    assert.equal(frozen.plan.preState, 'absent')
    assert.equal(frozen.plan.expectedContent.toString(), initial)
    assert(applyHunk(r.cwd, text, patch, { reverse: true }).ok)
    assert.equal(r.read(text), initial)
    assert.equal(r.read('moved.txt'), initial)
  })
  await check('untracked-text-keeps-crlf-and-no-final-newline', () => {
    const r = fixture(false)
    const name = '中文 新文件.txt'
    const content = 'first\r\nlast'
    r.write(name, content)
    const [file] = getWorkspaceDiff(r.cwd, r.sessionId).files
    assert.equal(file.newPath, name)
    const { patch, lines } = file.hunks[0]
    assert.equal(lines[0].text, 'first')
    assert(patch.includes('\\ No newline at end of file'))
    assert(currentHunk(r.cwd, r.sessionId, name, patch, file.reviewDigest))
    r.index('workspace_apply_hunk', { filePath: name, hunkPatch: patch })
    assert.equal(r.git('show', ':' + name), content)
    assert.equal(r.read(name), content)
    r.index('git_unstage', { paths: [name] })
    assert.deepEqual(r.staged(), [])
    assert.equal(r.read(name), content)
  })
  await check('binary-invalid-utf8-large-and-empty-untracked-are-not-actionable', () => {
    const r = fixture(false)
    r.write('side.txt', Buffer.from([0, 1, 2]))
    r.write('binary', Buffer.from([2, 1, 0]))
    r.write('invalid', Buffer.from([255, 254]))
    r.write('large', Buffer.alloc(250001, 65))
    r.write('empty', '')
    const diff = getWorkspaceDiff(r.cwd, r.sessionId)
    assert(diff.ok && !diff.truncated)
    assert.equal(diff.files.length, 5)
    assert(diff.files.every(file => !file.reviewDigest && file.hunks.length === 0))
    assert.equal(diff.files.filter(file => file.binary).length, 4)
  })
  await check('truncated-diff-never-authorizes-even-complete-first-hunk', () => {
    const r = fixture(false)
    r.write('side.txt', 'changed\n')
    const [firstFile] = getWorkspaceDiff(r.cwd, r.sessionId).files
    r.write(text, 'L'.repeat(1000100))
    const diff = getWorkspaceDiff(r.cwd, r.sessionId)
    assert(diff.ok && diff.truncated)
    assert(diff.files.every(file => !file.reviewDigest))
    assert(!currentHunk(r.cwd, r.sessionId, 'side.txt', firstFile.hunks[0].patch, firstFile.reviewDigest))
  })
  await check('runtime-data-excluded-from-status-diff-stage-and-stage-all', async () => {
    const r = fixture(false)
    const revision = await projectTestRevision(r.cwd)
    const runtime = ['.caogen/audit.log', '.caogen/tmp/backup/data', '.caogen/index.db', '.caogen/index.db-wal', 'nested/.caogen/tmp/item']
    for (const name of runtime) r.write(name, 'private runtime\n')
    assert.equal((await projectTestRevision(r.cwd))?.digest, revision.digest)
    assert(gitStatus(r.cwd).clean)
    assert.deepEqual(gitDiff(r.cwd).untrackedFiles, [])
    assert.deepEqual(getWorkspaceDiff(r.cwd, r.sessionId).files, [])
    assert(!gitDiff(r.cwd, runtime[0]).ok)
    assert.throws(() => buildGitIndexEffectTarget({ toolName: 'git_stage', cwd: r.cwd, toolInput: { paths: [runtime[0]] } }), /不能暂存/)
    r.write('.caogen/rules.md', 'visible user rules\n')
    r.write('side.txt', 'changed\n')
    const expected = ['.caogen/rules.md', 'side.txt']
    const staged = r.index('git_stage_all')
    assert.deepEqual(staged.paths, expected)
    assert.deepEqual(r.staged(), expected)
    for (const name of runtime) assert.equal(r.read(name), 'private runtime\n')
  })
  await check('previously-staged-runtime-data-remains-visible-and-can-be-unstaged', async () => {
    const r = fixture(false)
    const name = '.caogen/audit.log'
    r.write(name, 'private runtime\n')
    r.git('add', '--', name)
    const status = gitStatus(r.cwd)
    assert.equal(status.staged, 1)
    assert.equal(status.files[0].path, name)
    assert.equal(gitDiff(r.cwd).stagedDiff, '')
    assert.equal(await projectTestRevision(r.cwd), undefined)
    const target = await r.target()
    assert(!gitCommit(r.cwd, message, target).ok)
    assert.equal(r.head(), target.preHead)
    r.index('git_unstage', { paths: [name] })
    assert.deepEqual(r.staged(), [])
    assert.equal(r.read(name), 'private runtime\n')
    assert(gitStatus(r.cwd).clean)
  })
}

async function main() {
  await commitCases()
  await reviewCases()
  await check('tested-sources-stable', () => assert.deepEqual(fingerprints(), before))
  const summary = { name: 'project-git-review', scope: 'Isolated Node and Electron app path stub, real local Git and npm, generated examples only.',
    passed: rows.filter(row => row.ok).length, failed: rows.filter(row => !row.ok).length, sources: before, executions, rows }
  if (report) {
    fs.mkdirSync(dirname(report), { recursive: true })
    fs.writeFileSync(report, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
  }
  console.log('Passed', summary.passed, 'Failed', summary.failed)
}
module.exports = { fixture, root, profile, digest, text, initial, first, both, manifest, clean }
if (require.main === module) main().catch(error => { console.error(clean(error.stack)); process.exitCode = 1 })
