'use strict'
// Invoke from a trusted checkout. The target is data only. See docs/headless-review.md.
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { dirname, isAbsolute, relative, resolve, sep } = require('node:path')

const report = {
  schemaVersion: 1,
  kind: 'eastgenesis-headless-review',
  status: 'invalid',
  reason: 'REVIEW_UNAVAILABLE',
  exitCode: 2,
  target: null,
  evidence: null,
  approvals: [{ action: 'release', status: 'pending', required: 'human' }]
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const gitId = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value)
const commandId = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value)
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value
const finish = (exitCode, reason) => {
  report.status = ['passed', 'blocked', 'invalid'][exitCode]
  report.reason = reason
  report.exitCode = exitCode
}

function parseArgs(argv) {
  const values = new Map()
  const allowed = ['--workspace', '--head', '--evidence-root', '--command-id', '--max-age-seconds']
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index]
    const value = argv[index + 1]
    if (!allowed.includes(name) || values.has(name) || !value || value.startsWith('--')) return
    values.set(name, value)
  }
  const cwd = values.get('--workspace')
  const evidenceRoot = values.get('--evidence-root')
  const head = values.get('--head')
  const selected = values.get('--command-id')
  const age = values.get('--max-age-seconds') ?? '86400'
  if (!gitId(head) || (selected && !commandId(selected)) ||
      !/^[1-9]\d*$/.test(age) || !Number.isSafeInteger(Number(age) * 1000)) return
  if ([cwd, evidenceRoot].some(path => !path || !isAbsolute(path) || /^[\\/]{2}/.test(path))) return
  return { cwd, evidenceRoot, head, selected, maxAgeSeconds: Number(age) }
}

function inside(root, child) {
  const path = relative(root, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

function localDirectory(path) {
  const stat = fs.lstatSync(path)
  const canonical = fs.realpathSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink() || canonical !== resolve(path)) throw Error()
  return canonical
}

// A protected runner supplies the artifact digest independently. Never infer
// the expected digest from an untrusted file, a branch or a model response.
function readPinnedBlob(root, pin) {
  const { artifactBlobPath } = require('../src/main/task/artifact-lifecycle-content.ts')
  const path = artifactBlobPath(root, 'sha256:' + pin)
  localDirectory(dirname(dirname(path)))
  localDirectory(dirname(path))
  const before = fs.lstatSync(path, { bigint: true })
  if (!before.isFile() || before.isSymbolicLink() || before.size > 32768n || fs.realpathSync(path) !== path) throw Error()
  const fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  try {
    const same = stat => ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => stat[key] === before[key])
    if (!same(fs.fstatSync(fd, { bigint: true }))) throw Error()
    const bytes = Buffer.alloc(Number(before.size))
    if (fs.readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length ||
        !same(fs.fstatSync(fd, { bigint: true })) || !same(fs.lstatSync(path, { bigint: true }))) throw Error()
    return bytes
  } finally { fs.closeSync(fd) }
}

function isCanonicalReport(bytes, data) {
  const fields = ['schemaVersion', 'kind', 'testRunId', 'testedDigest', 'commandId', 'label', 'source',
    'status', 'startedAt', 'finishedAt', 'durationMs', 'exitCode', 'signal', 'stdoutDigest', 'stderrDigest',
    'stdoutTruncated', 'stderrTruncated']
  return data.kind === 'caogen-project-test-report' &&
    Object.keys(data).length === fields.length && fields.every(field => Object.hasOwn(data, field)) &&
    Buffer.from(JSON.stringify(data, null, 2) + '\n').equals(bytes) &&
    typeof data.testRunId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.testRunId) &&
    sha256(data.testedDigest) && commandId(data.commandId) && typeof data.label === 'string' &&
    ['package-script', 'pytest', 'cargo', 'go', 'gradle'].includes(data.source) &&
    ['passed', 'failed', 'cancelled', 'timed_out', 'output_limit', 'launch_failed'].includes(data.status) &&
    date(data.startedAt) && date(data.finishedAt) && data.durationMs >= 0 &&
    data.durationMs === Date.parse(data.finishedAt) - Date.parse(data.startedAt) &&
    (data.exitCode === null || Number.isSafeInteger(data.exitCode)) &&
    (data.signal === null || typeof data.signal === 'string') && sha256(data.stdoutDigest) && sha256(data.stderrDigest) &&
    typeof data.stdoutTruncated === 'boolean' && typeof data.stderrTruncated === 'boolean'
}

// An index with hidden changes or a submodule cannot be covered by a status
// inventory. Refuse those cases without checking out or refreshing any files.
function indexDigest(cwd) {
  const { isolatedLocalGitEnv, withSafeLocalGitConfig } = require('../src/main/git/safe-git.ts')
  const bytes = execFileSync('git', withSafeLocalGitConfig(['-C', cwd, 'ls-files', '-v', '--stage', '-z']), {
    env: isolatedLocalGitEnv(process.env), timeout: 10000, maxBuffer: 16 * 1024 * 1024,
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  })
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes) || text.split('\0').some(record =>
    record && !/^H 100(?:644|755) (?:[a-f0-9]{40}|[a-f0-9]{64}) 0\t[^\0]+$/.test(record))) return
  return sha(bytes)
}

async function snapshot(cwd) {
  const { projectTestRevision } = require('../src/main/projectTestReviewGate.ts')
  const index = indexDigest(cwd)
  if (!index) return
  const revision = await projectTestRevision(cwd)
  if (!revision || revision.repoRoot !== cwd || index !== indexDigest(cwd)) return
  const { head, digest, staged, unstaged, untracked, mixedIndex, omittedChanges } = revision
  return { head, digest, indexDigest: index, staged, unstaged, untracked, mixedIndex, omittedChanges }
}

async function review() {
  const args = parseArgs(process.argv.slice(2))
  if (!args) return finish(2, 'INVALID_ARGUMENTS')
  const pin = (process.env.EASTGENESIS_REVIEW_EVIDENCE_SHA256 || '').replace(/^sha256:/, '')
  if (!sha256(pin)) return finish(2, 'TRUSTED_DIGEST_REQUIRED')
  report.maxAgeSeconds = args.maxAgeSeconds
  let cwd, root
  try {
    cwd = localDirectory(args.cwd)
    root = localDirectory(args.evidenceRoot)
    if (inside(cwd, root) || inside(root, cwd)) return finish(2, 'EVIDENCE_NOT_ISOLATED')
  } catch { return finish(2, 'INVALID_LOCAL_DIRECTORY') }
  // Keep the CLI independent of ambient home and Git settings. No writes to
  // the reviewed checkout or evidence tree, including Git's optional locks.
  for (const key of Object.keys(process.env)) {
    if (/^(?:GIT_|HOME$|USERPROFILE$|APPDATA$|LOCALAPPDATA$|XDG_|CAOGEN_)/i.test(key)) delete process.env[key]
  }
  let bytes, evidence
  try { bytes = readPinnedBlob(root, pin) }
  catch { return finish(2, 'EVIDENCE_UNAVAILABLE') }
  if (sha(bytes) !== pin) return finish(1, 'EVIDENCE_DIGEST_MISMATCH')
  try { evidence = JSON.parse(bytes.toString('utf8')) }
  catch { return finish(2, 'INVALID_EVIDENCE_FORMAT') }
  if (evidence?.schemaVersion !== 1) return finish(2, 'UNSUPPORTED_EVIDENCE_VERSION')
  if (!isCanonicalReport(bytes, evidence)) return finish(2, 'INVALID_EVIDENCE_FORMAT')
  report.evidence = { digest: 'sha256:' + pin, testRunId: evidence.testRunId, commandId: evidence.commandId,
    testedDigest: evidence.testedDigest, status: evidence.status, finishedAt: evidence.finishedAt, exitCode: evidence.exitCode }
  if (evidence.status !== 'passed' || evidence.exitCode !== 0 || evidence.signal !== null ||
      evidence.stdoutTruncated || evidence.stderrTruncated) return finish(1, 'TEST_NOT_PASSED')
  let current
  try { current = await snapshot(cwd) }
  catch { return finish(1, 'WORKTREE_UNVERIFIABLE') }
  if (!current) return finish(1, 'WORKTREE_UNVERIFIABLE')
  report.target = current
  if (current.head !== args.head) return finish(1, 'HEAD_MISMATCH')
  if (current.mixedIndex || current.omittedChanges || current.unstaged || current.untracked) return finish(1, 'STAGING_SCOPE_MISMATCH')
  const { discoverProjectTests } = require('../src/main/projectTestRunner.ts')
  const tests = discoverProjectTests(cwd)
  if (!tests.ok) return finish(1, 'TEST_DISCOVERY_FAILED')
  const selected = tests.commands.find(command => args.selected ? command.id === args.selected : command.default)
  if (!selected || selected.id !== evidence.commandId || selected.source !== evidence.source ||
      selected.label !== evidence.label) return finish(1, 'COMMAND_MISMATCH')
  if (current.digest !== evidence.testedDigest) return finish(1, 'TESTED_REVISION_MISMATCH')
  try {
    if (JSON.stringify(await snapshot(cwd)) !== JSON.stringify(current)) return finish(1, 'WORKTREE_CHANGED')
    if (sha(readPinnedBlob(root, pin)) !== pin) return finish(1, 'EVIDENCE_DIGEST_MISMATCH')
  } catch { return finish(1, 'RECHECK_FAILED') }
  const age = Date.now() - Date.parse(evidence.finishedAt)
  if (age < 0) return finish(1, 'EVIDENCE_FROM_FUTURE')
  if (age > args.maxAgeSeconds * 1000) return finish(1, 'EVIDENCE_EXPIRED')
  finish(0, 'VERIFIED')
}

review().catch(() => finish(2, 'REVIEW_UNAVAILABLE')).finally(() => {
  report.checkedAt = new Date().toISOString()
  process.stdout.write(JSON.stringify(report) + '\n')
  process.exitCode = report.exitCode
})
