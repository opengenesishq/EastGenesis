'use strict'
// node --import tsx scripts/headless-review-required.cjs [new-report.json]
// Setup executes only the generated project's explicit local npm test. The
// real, separate reviewer processes must not run the project's test or hooks.
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const { join, resolve, dirname } = require('node:path')
const { fixture, root, digest, text, first, both, manifest, clean } = require('./project-git-review-required.cjs')
const { projectTestReportBytes } = require('../src/main/projectTestReport.ts')
const { artifactBlobPath } = require('../src/main/task/artifact-lifecycle-content.ts')

const report = process.argv[2] && resolve(process.argv[2])
if (report) assert(!fs.existsSync(report), 'Use a fresh report path')
const cli = join(__dirname, 'headless-review.cjs')
const inputs = ['scripts/headless-review.cjs', 'scripts/headless-review-required.cjs', 'scripts/project-git-review-required.cjs',
  'src/main/projectTestReport.ts', 'src/main/projectTestRunner.ts', 'src/main/projectTestReviewGate.ts',
  'src/main/git/git-helper.ts', 'src/main/git/safe-git.ts', 'src/main/ipc/project-test-handlers.ts']
const fingerprints = () => Object.fromEntries(inputs.map(file => [file, digest(fs.readFileSync(join(__dirname, '..', file)))]))
const before = fingerprints()
const mirror = join(root, 'trusted-reports')
const sentinel = join(root, 'execution-count.txt')
const secret = 'private-probe-' + require('node:crypto').randomUUID()
const results = []
const executed = []

function store(bytes, dir = mirror, pin = digest(bytes)) {
  const path = artifactBlobPath(dir, 'sha256:' + pin)
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, bytes, { flag: 'wx' })
  return 'sha256:' + pin
}
function tree(path) {
  const entries = fs.readdirSync(path, { recursive: true }).sort().map(name => {
    const file = join(path, name)
    const stat = fs.lstatSync(file, { bigint: true })
    return [name, String(stat.ino), String(stat.mtimeNs), stat.isFile() ? digest(fs.readFileSync(file)) : 'directory']
  })
  return digest(JSON.stringify(entries))
}

async function main() {
  const r = fixture()
  const script = 'require("node:fs").appendFileSync(' + JSON.stringify(sentinel) + ', "ran\\n")\nconsole.log(' + JSON.stringify(secret) + ')\n'
  r.write('check.cjs', script)
  r.git('add', '--', 'check.cjs')
  r.git('commit', '--quiet', '-m', 'Fixture test counter')
  const head = r.head()
  const capture = async (status = 'passed') => {
    const { run, revision } = await r.test(status)
    executed.push({ status: run.status, id: run.runId, exitCode: run.exitCode })
    const bytes = projectTestReportBytes(run, revision.digest)
    assert(!bytes.toString().includes(secret))
    return { bytes, pin: store(bytes), data: JSON.parse(bytes) }
  }
  const cleanReport = await capture()
  const fake = edits => store(Buffer.from(JSON.stringify({ ...cleanReport.data, ...edits }, null, 2) + '\n'))
  const moveTime = ms => Object.fromEntries(['startedAt', 'finishedAt'].map(key =>
    [key, new Date(Date.parse(cleanReport.data[key]) + ms).toISOString()]))
  const forgedRoot = join(root, 'altered-reports')
  store(Buffer.from('{}\n'), forgedRoot, digest(cleanReport.bytes))
  const invalid = store(Buffer.from('not-json'))
  const oversized = store(Buffer.alloc(32769, 65))
  const wrongVersion = fake({ schemaVersion: 2 })
  const incomplete = fake({ stdoutDigest: undefined })
  const extra = fake({ approval: true })
  const duplicate = store(Buffer.from(cleanReport.bytes.toString().replace('{\n', '{\n  "status": "failed",\n')))
  const old = fake(moveTime(-48 * 3600000))
  const future = fake(moveTime(3600000))
  const badExit = fake({ exitCode: 1 })
  const truncated = fake({ stdoutTruncated: true })
  const invalidDate = fake({ finishedAt: 'tomorrow' })
  const invalidStatus = fake({ status: 'approved' })
  const otherVersion = fake({ testedDigest: '1'.repeat(64) })
  const longAge = ['--max-age-seconds', '259200']

  async function run(name, expectedCode, expectedReason, options = {}) {
    const args = ['--import', 'tsx', cli, '--workspace', r.cwd, '--head', options.head ?? head,
      '--evidence-root', options.root ?? mirror, ...(options.extra ?? [])]
    const env = { ...process.env, TSX_DISABLE_CACHE: '1', GIT_DIR: join(root, 'invalid-git-dir'),
      GIT_INDEX_FILE: join(root, 'invalid-index'), GIT_TRACE: '1', EASTGENESIS_REVIEW_EVIDENCE_SHA256: options.pin ?? cleanReport.pin }
    const row = { name, ok: false }
    results.push(row)
    try {
      const { error, stdout, stderr } = await new Promise(done => {
        execFile(process.execPath, args, { env, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16384 },
          (error, stdout, stderr) => done({ error, stdout, stderr }))
      })
      assert.equal(stderr, '')
      assert(!stdout.includes(secret) && !stdout.includes('side.txt') && !stdout.includes('check.cjs'))
      assert(!stdout.includes(JSON.stringify(root).slice(1, -1)))
      assert.equal(stdout.trim().split('\n').length, 1)
      const result = JSON.parse(stdout)
      row.code = error ? error.code : 0
      row.reason = result.reason
      assert.equal(result.schemaVersion, 1)
      assert.equal(result.kind, 'eastgenesis-headless-review')
      assert.equal(result.exitCode, row.code)
      assert.deepEqual(result.approvals, [{ action: 'release', required: 'human', status: 'pending' }])
      assert.equal(result.reason, expectedReason)
      assert.equal(result.status, ['passed', 'blocked', 'invalid'][expectedCode])
      assert.equal(row.code, expectedCode)
      if (expectedCode === 0) {
        assert.equal(result.target.head, head)
        assert.equal(result.target.digest, result.evidence.testedDigest)
        assert.equal(result.evidence.digest, options.pin ?? cleanReport.pin)
        assert.equal(result.target.staged, options.staged ?? 0)
        assert.equal(result.evidence.exitCode, 0)
        row.report = result
      }
      row.ok = true
      console.log('PASS', name)
    } catch (error) {
      process.exitCode = 1
      row.error = clean(error.message)
      console.error('FAIL', name, row.error)
    }
  }
  async function batch(cases) {
    const snapshot = () => [tree(r.cwd), tree(mirror), tree(forgedRoot), digest(fs.readFileSync(sentinel))]
    const state = snapshot()
    for (let index = 0; index < cases.length; index += 3) {
      await Promise.all(cases.slice(index, index + 3).map(args => run(...args)))
    }
    assert.deepEqual(snapshot(), state, 'Reviewer modified a tested worktree, Git metadata, evidence or the execution counter')
  }
  await batch([
    ['clean-head', 0, 'VERIFIED'],
    ['explicit-command-policy', 0, 'VERIFIED', { extra: ['--command-id', cleanReport.data.commandId] }],
    ['independent-pin-required', 2, 'TRUSTED_DIGEST_REQUIRED', { pin: '' }],
    ['malformed-pin', 2, 'TRUSTED_DIGEST_REQUIRED', { pin: 'passed' }],
    ['forged-report-under-real-digest', 1, 'EVIDENCE_DIGEST_MISMATCH', { root: forgedRoot }],
    ['missing-evidence', 2, 'EVIDENCE_UNAVAILABLE', { pin: 'b'.repeat(64) }],
    ['large-evidence', 2, 'EVIDENCE_UNAVAILABLE', { pin: oversized }],
    ['invalid-json', 2, 'INVALID_EVIDENCE_FORMAT', { pin: invalid }],
    ['incomplete-json', 2, 'INVALID_EVIDENCE_FORMAT', { pin: incomplete }],
    ['invalid-time', 2, 'INVALID_EVIDENCE_FORMAT', { pin: invalidDate }],
    ['unknown-test-status', 2, 'INVALID_EVIDENCE_FORMAT', { pin: invalidStatus }],
    ['unknown-approval-field', 2, 'INVALID_EVIDENCE_FORMAT', { pin: extra }],
    ['duplicate-status', 2, 'INVALID_EVIDENCE_FORMAT', { pin: duplicate }],
    ['unsupported-version', 2, 'UNSUPPORTED_EVIDENCE_VERSION', { pin: wrongVersion }],
    ['expired', 1, 'EVIDENCE_EXPIRED', { pin: old }],
    ['explicit-age-policy', 0, 'VERIFIED', { pin: old, extra: longAge }],
    ['future-evidence', 1, 'EVIDENCE_FROM_FUTURE', { pin: future }],
    ['inconsistent-passed-exit-code', 1, 'TEST_NOT_PASSED', { pin: badExit }],
    ['truncated-test', 1, 'TEST_NOT_PASSED', { pin: truncated }],
    ['other-revision', 1, 'TESTED_REVISION_MISMATCH', { pin: otherVersion }],
    ['wrong-command-policy', 1, 'COMMAND_MISMATCH', { extra: ['--command-id', 'a'.repeat(24)] }],
    ['other-head', 1, 'HEAD_MISMATCH', { head: '0'.repeat(40) }],
    ['short-head', 2, 'INVALID_ARGUMENTS', { head: head.slice(0, 7) }],
    ['unknown-flag', 2, 'INVALID_ARGUMENTS', { extra: ['--approve', 'true'] }],
    ['duplicate-flag', 2, 'INVALID_ARGUMENTS', { extra: ['--head', head] }],
    ['invalid-age', 2, 'INVALID_ARGUMENTS', { extra: ['--max-age-seconds', '0'] }],
    ['workspace-evidence-denied', 2, 'EVIDENCE_NOT_ISOLATED', { root: r.cwd }]
  ])
  r.git('switch', '--quiet', '-c', 'different-branch')
  await batch([['same-head-different-branch', 1, 'TESTED_REVISION_MISMATCH']])
  r.git('switch', '--quiet', 'main')
  r.git('update-index', '--assume-unchanged', '--', text)
  r.write(text, first)
  await batch([['hidden-index-flag', 1, 'WORKTREE_UNVERIFIABLE']])
  r.git('update-index', '--no-assume-unchanged', '--', text)
  r.git('update-index', '--skip-worktree', '--', text)
  await batch([['sparse-entry', 1, 'WORKTREE_UNVERIFIABLE']])
  r.git('update-index', '--no-skip-worktree', '--', text)
  await batch([['unstaged-only', 1, 'STAGING_SCOPE_MISMATCH']])
  r.git('add', '--', text)
  await batch([['different-staged-bytes', 1, 'TESTED_REVISION_MISMATCH']])
  const staged = await capture()
  r.write('.caogen/audit.log', secret)
  await batch([['staged-match-ignoring-runtime-noise', 0, 'VERIFIED', { pin: staged.pin, staged: 1 }]])
  r.write(text, both)
  await batch([['same-file-partial', 1, 'STAGING_SCOPE_MISMATCH', { pin: staged.pin }]])
  r.write(text, first)
  r.write('side.txt', 'other\n')
  await batch([['cross-file-partial', 1, 'STAGING_SCOPE_MISMATCH', { pin: staged.pin }]])
  r.write('side.txt', 'initial\n')
  r.write('untracked', 'new\n')
  await batch([['untracked', 1, 'STAGING_SCOPE_MISMATCH', { pin: staged.pin }]])
  r.git('add', '--', 'untracked')
  r.git('config', 'filter.unsupported.clean', 'node check.cjs')
  await batch([['executable-git-filter-denied', 1, 'WORKTREE_UNVERIFIABLE']])
  r.git('config', '--unset', 'filter.unsupported.clean')
  r.write('package.json', '{}\n')
  r.git('add', '--', 'package.json')
  await batch([['test-command-removed', 1, 'COMMAND_MISMATCH']])
  const altered = JSON.parse(manifest)
  altered.scripts.pretest = 'node check.cjs'
  r.write('package.json', JSON.stringify(altered))
  r.git('add', '--', 'package.json')
  await batch([['pretest-changed-after-verification', 1, 'COMMAND_MISMATCH']])
  r.write('package.json', manifest)
  r.write('check.cjs', script + 'process.exitCode = 1\n')
  r.git('add', '--', 'package.json', 'check.cjs')
  const failed = await capture('failed')
  await batch([['actual-failed-npm-test', 1, 'TEST_NOT_PASSED', { pin: failed.pin }]])
  const counter = fs.readFileSync(sentinel, 'utf8')
  assert.equal(counter, 'ran\n'.repeat(executed.length))
  assert.deepEqual(before, fingerprints())
  const summary = { name: 'headless-review', scope: 'Isolated Git fixtures and real CLI subprocesses. Three explicit npm runs during setup only.',
    sources: before, setupTests: executed, unchangedWorktreeAndGitMetadata: true, unchangedEvidence: true,
    additionalProjectTestExecutions: counter.split('\n').filter(Boolean).length - executed.length,
    passed: results.filter(row => row.ok).length, failed: results.filter(row => !row.ok).length, results }
  if (report) {
    fs.mkdirSync(dirname(report), { recursive: true })
    fs.writeFileSync(report, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
  }
  console.log('Passed', summary.passed, 'Failed', summary.failed)
}
main().catch(error => { console.error(clean(error.stack)); process.exitCode = 1 })
