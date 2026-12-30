import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process'
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import type { Readable } from 'node:stream'
import type {
  ProjectTestCommand,
  ProjectTestCommandSource,
  ProjectTestDiscoveryResult,
  ProjectTestRunResult,
  ProjectTestRunStatus
} from '../shared/types'
import { buildMinimalSubprocessEnv } from './security/subprocess-environment'
import { cancelAllPendingProjectTests } from './task/project-test-lifetime'

const MAX_MANIFEST_BYTES = 2 * 1024 * 1024
const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024
const DEFAULT_MAX_RUN_MS = 10 * 60 * 1_000
const TEST_SCRIPT_NAME = /^(?:test|check|lint|typecheck)(?::[a-zA-Z0-9._-]+)?$/

interface RunnableCommand extends ProjectTestCommand {
  executable: string
  args: string[]
  shell: boolean
}

interface ActiveRun {
  child: TestChild
  cancel(reason: ProjectTestRunStatus): void
}

type TestChild = ChildProcessByStdio<null, Readable, Readable>

const activeRuns = new Map<string, ActiveRun>()
let runnerLimits = { maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES, maxRunMs: DEFAULT_MAX_RUN_MS }

// Only the original object returned by this process can enter a review.
// A JSON record, an IPC round trip or a second use cannot mint a new proof.
interface PassedProjectTest {
  cwd: string
  sessionId: string
  testedDigest?: string
  runId: string
  commandId: string
  evidencePath: string
  evidenceDigest: string
}
const pendingReviews = new WeakMap<ProjectTestRunResult, PassedProjectTest>()

export function takePassedProjectTest(sessionId: string, result: ProjectTestRunResult): PassedProjectTest | undefined {
  const passed = pendingReviews.get(result)
  if (!passed || passed.sessionId !== sessionId) return
  pendingReviews.delete(result)
  if (result.status !== 'passed' || result.exitCode !== 0 || result.evidenceError ||
      result.runId !== passed.runId || result.evidenceId !== passed.runId || result.commandId !== passed.commandId) return
  return passed
}

export function projectTestEvidenceMatches(passed: PassedProjectTest): boolean {
  try {
    const evidence = readBoundedFile(passed.evidencePath, 'Project test evidence')
    return createHash('sha256').update(evidence).digest('hex') === passed.evidenceDigest
  } catch { return false }
}

export function configureProjectTestRuntimeForSmoke(input?: {
  maxOutputBytes?: number
  maxRunMs?: number
}): void {
  if (process.env.CAOGEN_PROJECT_TEST_SMOKE !== '1') {
    throw new Error('Project test runtime overrides are restricted to the smoke harness')
  }
  runnerLimits = {
    maxOutputBytes: positiveLimit(input?.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES),
    maxRunMs: positiveLimit(input?.maxRunMs, DEFAULT_MAX_RUN_MS)
  }
}

export function discoverProjectTests(cwd: string): ProjectTestDiscoveryResult {
  try {
    return { ok: true, commands: discoverRunnableCommands(cwd).map(publicCommand) }
  } catch (error) {
    return { ok: false, commands: [], error: errorMessage(error) }
  }
}

export async function runProjectTest(
  cwd: string,
  sessionId: string,
  commandId: string,
  projectId?: string,
  testedDigest?: string
): Promise<ProjectTestRunResult> {
  if (activeRuns.has(sessionId)) throw new Error('A test command is already running for this session')
  const command = discoverRunnableCommands(cwd).find((candidate) => candidate.id === commandId)
  if (!command) throw new Error('Test command changed after discovery; refresh the test list')
  const result = await executeCommand(cwd, sessionId, command, projectId)
  const passed = pendingReviews.get(result)
  if (passed && testedDigest) passed.testedDigest = testedDigest
  return result
}

export function cancelProjectTest(sessionId: string): boolean {
  const active = activeRuns.get(sessionId)
  if (!active) return false
  active.cancel('cancelled')
  return true
}

export function disposeProjectTestRuns(): void {
  cancelAllPendingProjectTests()
  for (const active of activeRuns.values()) active.cancel('cancelled')
}

function discoverRunnableCommands(cwd: string): RunnableCommand[] {
  const root = resolve(cwd)
  const commands = [
    ...packageCommands(root),
    ...conventionCommands(root)
  ]
  const seen = new Set<string>()
  const unique = commands.filter((command) => !seen.has(command.id) && Boolean(seen.add(command.id))).slice(0, 40)
  const preferred = Math.max(0, unique.findIndex((command) => command.default))
  return unique.map((command, index) => ({ ...command, default: index === preferred }))
}

function packageCommands(cwd: string): RunnableCommand[] {
  const manifestPath = join(cwd, 'package.json')
  if (!existsSync(manifestPath)) return []
  const manifestText = readBoundedFile(manifestPath, 'package.json')
  let manifest: unknown
  try { manifest = JSON.parse(manifestText) } catch { throw new Error('package.json is invalid JSON') }
  const scripts = isRecord(manifest) && isRecord(manifest.scripts) ? manifest.scripts : {}
  const manager = packageManager(cwd, isRecord(manifest) && typeof manifest.packageManager === 'string' ? manifest.packageManager : '')
  // npm and other managers may invoke pre/post scripts implicitly. Bind the
  // discovered choice to the full manifest, including those lifecycle hooks.
  const manifestDigest = createHash('sha256').update(manifestText).digest('hex')
  return Object.entries(scripts)
    .filter((entry): entry is [string, string] => TEST_SCRIPT_NAME.test(entry[0]) && typeof entry[1] === 'string')
    .sort(([left], [right]) => Number(left !== 'test') - Number(right !== 'test') || left.localeCompare(right))
    .map(([name, body]) => runnable(
      'package-script',
      `${manager} run ${name}`,
      process.platform === 'win32' ? `${managerExecutable(manager)} run ${name}` : managerExecutable(manager),
      process.platform === 'win32' ? [] : ['run', name],
      process.platform === 'win32',
      `${manager}:${name}:${body}:${manifestDigest}`,
      name === 'test'
    ))
}

function conventionCommands(cwd: string): RunnableCommand[] {
  const commands: RunnableCommand[] = []
  if (hasAny(cwd, ['pyproject.toml', 'pytest.ini', 'tox.ini']) || isDirectory(join(cwd, 'tests'))) {
    commands.push(runnable('pytest', 'Python: pytest', pythonExecutable(), ['-m', 'pytest'], false, 'pytest', commands.length === 0))
  }
  if (isRegularFile(join(cwd, 'Cargo.toml'))) {
    commands.push(runnable('cargo', 'Rust: cargo test', 'cargo', ['test'], false, readBoundedFile(join(cwd, 'Cargo.toml'), 'Cargo.toml'), commands.length === 0))
  }
  if (isRegularFile(join(cwd, 'go.mod'))) {
    commands.push(runnable('go', 'Go: go test ./...', 'go', ['test', './...'], false, readBoundedFile(join(cwd, 'go.mod'), 'go.mod'), commands.length === 0))
  }
  const wrapper = process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'
  if (isRegularFile(join(cwd, wrapper))) {
    commands.push(runnable('gradle', 'Gradle: test', process.platform === 'win32' ? `${wrapper} test` : `./${wrapper}`, process.platform === 'win32' ? [] : ['test'], process.platform === 'win32', fileIdentity(join(cwd, wrapper)), commands.length === 0))
  }
  return commands
}

function runnable(
  source: ProjectTestCommandSource,
  label: string,
  executable: string,
  args: string[],
  shell: boolean,
  identity: string,
  isDefault: boolean
): RunnableCommand {
  const id = createHash('sha256').update(`${source}\0${label}\0${identity}`).digest('hex').slice(0, 24)
  return { id, label, source, default: isDefault, executable, args, shell }
}

function executeCommand(
  cwd: string,
  sessionId: string,
  command: RunnableCommand,
  projectId?: string
): Promise<ProjectTestRunResult> {
  const runId = randomUUID()
  const startedAt = new Date()
  let forcedStatus: ProjectTestRunStatus | undefined
  let stdout: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  let stderr: Buffer<ArrayBufferLike> = Buffer.alloc(0)
  let stdoutTruncated = false
  let stderrTruncated = false
  return new Promise((resolvePromise) => {
    let settled = false
    let child: TestChild
    try {
      child = spawn(command.executable, command.args, {
        cwd,
        env: testEnvironment(),
        shell: command.shell,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (error) {
      resolvePromise(finalResult(
        command, runId, startedAt, 'launch_failed', null, null, '', errorMessage(error), false, false,
        cwd, sessionId, projectId
      ))
      return
    }
    const cancel = (reason: ProjectTestRunStatus): void => {
      if (settled || forcedStatus) return
      forcedStatus = reason
      terminateChild(child)
    }
    activeRuns.set(sessionId, { child, cancel })
    const timeout = setTimeout(() => cancel('timed_out'), runnerLimits.maxRunMs)
    child.stdout.on('data', (chunk: Buffer) => {
      const captured = appendBounded(stdout, chunk, runnerLimits.maxOutputBytes)
      stdout = captured.value; stdoutTruncated ||= captured.truncated
      if (captured.truncated) cancel('output_limit')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const captured = appendBounded(stderr, chunk, runnerLimits.maxOutputBytes)
      stderr = captured.value; stderrTruncated ||= captured.truncated
      if (captured.truncated) cancel('output_limit')
    })
    child.on('error', (error) => finish('launch_failed', null, null, errorMessage(error)))
    child.on('close', (code, signal) => finish(forcedStatus ?? (code === 0 ? 'passed' : 'failed'), code, signal, ''))

    function finish(status: ProjectTestRunStatus, exitCode: number | null, signal: NodeJS.Signals | null, launchError: string): void {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      activeRuns.delete(sessionId)
      const normalizedStdout = normalizeOutput(stdout.toString('utf8'), cwd)
      const normalizedStderr = normalizeOutput(`${stderr.toString('utf8')}${launchError ? `\n${launchError}` : ''}`, cwd)
      resolvePromise(finalResult(
        command, runId, startedAt, status, exitCode, signal,
        normalizedStdout, normalizedStderr, stdoutTruncated, stderrTruncated, cwd, sessionId, projectId
      ))
    }
  })
}

function finalResult(
  command: RunnableCommand,
  runId: string,
  startedAt: Date,
  status: ProjectTestRunStatus,
  exitCode: number | null,
  signal: string | null,
  stdout: string,
  stderr: string,
  stdoutTruncated: boolean,
  stderrTruncated: boolean,
  cwd: string,
  sessionId: string,
  projectId?: string
): ProjectTestRunResult {
  const finishedAt = new Date()
  const result: ProjectTestRunResult = {
    runId,
    commandId: command.id,
    label: command.label,
    source: command.source,
    status,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
    exitCode,
    signal,
    stdout,
    stderr,
    stdoutTruncated,
    stderrTruncated,
    evidenceId: runId
  }
  try {
    const evidence = writeEvidence(cwd, sessionId, projectId, result)
    if (status === 'passed' && exitCode === 0) {
      pendingReviews.set(result, { cwd: resolve(cwd), sessionId, runId, commandId: command.id, ...evidence })
    }
  } catch (error) {
    result.evidenceId = ''
    result.evidenceError = `Failed to persist test evidence: ${errorMessage(error)}`
  }
  return result
}

function writeEvidence(
  cwd: string,
  sessionId: string,
  projectId: string | undefined,
  result: ProjectTestRunResult
): Pick<PassedProjectTest, 'evidencePath' | 'evidenceDigest'> {
  const ownerSessionId = evidenceOwnerId(sessionId, 'session')
  const ownerProjectId = projectId === undefined ? undefined : evidenceOwnerId(projectId, 'project')
  const workspaceDigest = createHash('sha256').update(resolve(cwd)).digest('hex')
  const directory = join(app.getPath('userData'), 'project-test-evidence', workspaceDigest.slice(0, 24))
  const filePath = join(directory, `${result.runId}.json`)
  const temporary = `${filePath}.tmp-${process.pid}-${randomUUID()}`
  const output = `${result.stdout}\n${result.stderr}`
  const record = {
    kind: 'caogen-project-test-evidence',
    schemaVersion: 2,
    evidenceId: result.evidenceId,
    workspaceDigest,
    sessionId: ownerSessionId,
    ...(ownerProjectId ? { projectId: ownerProjectId } : {}),
    commandId: result.commandId,
    label: result.label,
    source: result.source,
    status: result.status,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    durationMs: result.durationMs,
    exitCode: result.exitCode,
    signal: result.signal,
    outputDigest: createHash('sha256').update(output).digest('hex'),
    stdoutLines: lineCount(result.stdout),
    stderrLines: lineCount(result.stderr),
    failureSummary: result.status === 'passed' ? undefined : failureSummary(result.stderr || result.stdout)
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const content = JSON.stringify(record, null, 2) + '\n'
  let descriptor: number | undefined
  try {
    descriptor = openSync(temporary, 'wx', 0o600)
    writeFileSync(descriptor, content, 'utf8')
    fsyncSync(descriptor)
    closeSync(descriptor); descriptor = undefined
    renameSync(temporary, filePath)
    syncDirectory(directory)
    return { evidencePath: filePath, evidenceDigest: createHash('sha256').update(content).digest('hex') }
  } catch (error) {
    if (descriptor !== undefined) try { closeSync(descriptor) } catch { /* best effort */ }
    try { unlinkSync(temporary) } catch { /* best effort */ }
    throw error
  }
}

function evidenceOwnerId(value: string, label: string): string {
  const normalized = value.trim()
  if (!normalized || normalized.length > 512 || /[\0-\x1f\x7f]/.test(normalized)) {
    throw new Error(`Project test evidence ${label} identity is invalid`)
  }
  return normalized
}

function appendBounded(
  current: Buffer<ArrayBufferLike>,
  chunk: Buffer<ArrayBufferLike>,
  maxBytes: number
): { value: Buffer<ArrayBufferLike>; truncated: boolean } {
  if (current.length >= maxBytes) return { value: current, truncated: true }
  const remaining = maxBytes - current.length
  return {
    value: Buffer.concat([current, chunk.subarray(0, remaining)]),
    truncated: chunk.length > remaining
  }
}

function terminateChild(child: TestChild): void {
  if (!child.pid || child.killed) return
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
      env: buildMinimalSubprocessEnv(),
      windowsHide: true,
      stdio: 'ignore'
    })
  } else {
    child.kill('SIGTERM')
  }
}

function publicCommand(command: RunnableCommand): ProjectTestCommand {
  return { id: command.id, label: command.label, source: command.source, default: command.default }
}

function packageManager(cwd: string, declared: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  const name = declared.split('@')[0]
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(name)) return name as 'npm' | 'pnpm' | 'yarn' | 'bun'
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(cwd, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(cwd, 'bun.lock')) || existsSync(join(cwd, 'bun.lockb'))) return 'bun'
  return 'npm'
}

function managerExecutable(manager: string): string {
  return process.platform === 'win32' ? `${manager}.cmd` : manager
}

function pythonExecutable(): string {
  return process.platform === 'win32' ? 'python.exe' : 'python3'
}

function readBoundedFile(path: string, label: string): string {
  const info = lstatSync(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MANIFEST_BYTES) throw new Error(`${label} is invalid or too large`)
  return readFileSync(path, 'utf8')
}

function isRegularFile(path: string): boolean {
  try { const info = lstatSync(path); return info.isFile() && !info.isSymbolicLink() } catch { return false }
}

function isDirectory(path: string): boolean {
  try { const info = lstatSync(path); return info.isDirectory() && !info.isSymbolicLink() } catch { return false }
}

function hasAny(cwd: string, names: string[]): boolean {
  return names.some((name) => isRegularFile(join(cwd, name)))
}

function fileIdentity(path: string): string {
  const info = lstatSync(path)
  return `${basename(path)}:${info.size}:${info.mtimeMs}`
}

function testEnvironment(): NodeJS.ProcessEnv {
  return buildMinimalSubprocessEnv({ CI: process.env.CI ?? '1', NO_COLOR: '1', FORCE_COLOR: '0' })
}

function normalizeOutput(value: string, cwd: string): string {
  const candidates = [resolve(cwd), resolve(cwd).replace(/\\/g, '/')]
  let normalized = value.replace(/\u0000/g, '').replace(/\r\n/g, '\n')
  for (const candidate of candidates) normalized = normalized.split(candidate).join('<workspace>')
  return normalized
}

function failureSummary(value: string): string {
  const line = value.split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? 'Test command failed'
  return redactSecrets(line).slice(0, 500)
}

function redactSecrets(value: string): string {
  return value
    .replace(/\bsk-[a-zA-Z0-9_-]{12,}\b/g, '<redacted>')
    .replace(/\b(?:api[_-]?key|token|authorization|password)\s*[:=]\s*\S+/gi, '$1=<redacted>')
}

function lineCount(value: string): number {
  return value ? value.split(/\r?\n/).length : 0
}

function syncDirectory(directory: string): void {
  let descriptor: number | undefined
  try { descriptor = openSync(directory, 'r'); fsyncSync(descriptor) } catch { /* unsupported on some platforms */ }
  finally { if (descriptor !== undefined) closeSync(descriptor) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function positiveLimit(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : fallback
}
