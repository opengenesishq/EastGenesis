import { execFileSyncInExecutionEnvironment as execFileSync } from './wsl/process'
import { lstatSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolveExistingProjectPathSync, resolveWritableProjectPathSync, ensureInsideRoot } from './utils/safe-project-path'
import { isRuntimePath, runtimeExclusions } from './git/runtime-paths'
import path from 'node:path'
import { inspectSingleFilePatch } from './git/git-patch-inspection'
import { hunkTextRules, type HunkTextRules } from './git/hunk-text-rules'
import { isolatedLocalGitEnv, unsafeMergeConfigKeys, withSafeLocalGitConfig } from './git/safe-git'
import type {
  WorkspaceHunkResult,
  WorkspaceDiff,
  WorkspaceDiffFile,
  WorkspaceDiffHunk,
  WorkspaceDiffLine
} from '../shared/types'

const MAX_DIFF_CHARS = 1_000_000
const MAX_EXEC_BUFFER = MAX_DIFF_CHARS * 20
const MAX_UNTRACKED_FILE_BYTES = 250_000

type ParsedWorkspaceDiffFile = WorkspaceDiffFile & { patchHeader: string[] }
type ParsedWorkspaceDiffHunk = WorkspaceDiffHunk & { patchLines: string[] }

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function applyHunk(
  cwd: string,
  filePath: string,
  hunkPatch: string,
  options: { reverse?: boolean } = {}
): WorkspaceHunkResult {
  if (typeof hunkPatch !== 'string' || hunkPatch.trim().length === 0) {
    return { ok: false, error: 'hunk patch 不能为空' }
  }
  if (hunkPatch.length > MAX_DIFF_CHARS) return { ok: false, error: 'hunk patch 过大' }

  const patch = hunkPatch.endsWith('\n') ? hunkPatch : `${hunkPatch}\n`
  const pathCheck = inspectSingleFilePatch(cwd, filePath, patch)
  if (!pathCheck.ok) return pathCheck
  const args = options.reverse ? ['apply', '-R', '--whitespace=nowarn'] : ['apply', '--cached', '--whitespace=nowarn']
  try {
    execFileSync('git', withSafeLocalGitConfig(['-C', cwd, ...args]), {
      input: patch,
      encoding: 'utf8',
      env: isolatedLocalGitEnv(process.env),
      timeout: 30_000,
      maxBuffer: MAX_EXEC_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

export function getWorkspaceDiff(cwd: string, sessionId = ''): WorkspaceDiff {
  let output: Buffer
  let repoRoot: string
  let config: string
  try {
    repoRoot = execFileSync('git', withSafeLocalGitConfig(['-C', cwd, 'rev-parse', '--show-toplevel']), {
      encoding: 'utf8',
      env: isolatedLocalGitEnv(process.env),
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
    config = execFileSync('git', withSafeLocalGitConfig(['-C', cwd, 'config', '--includes', '-z', '--list']), {
      encoding: 'utf8', env: isolatedLocalGitEnv(process.env), timeout: 10000, stdio: ['ignore', 'pipe', 'pipe']
    })
    if (unsafeMergeConfigKeys(config).some(key => /^filter\..+\.(?:clean|smudge|process)$/i.test(key))) {
      throw new Error('仓库配置了可执行的 Git 过滤器，已停止读取差异。')
    }
    output = execFileSync(
      'git',
      withSafeLocalGitConfig(['-C', cwd, '-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-textconv',
        '--no-color', '--full-index', '--binary', '--', '.', ...runtimeExclusions]),
      {
        encoding: 'buffer',
        env: isolatedLocalGitEnv(process.env),
        maxBuffer: MAX_EXEC_BUFFER,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
  } catch (error) {
    return {
      ok: false,
      cwd,
      files: [],
      rawBytes: 0,
      error: errorMessage(error)
    }
  }

  const rawBytes = output.length
  const text = output.toString('utf8')
  const truncated = text.length > MAX_DIFF_CHARS
  const parseText = truncated ? text.slice(0, MAX_DIFF_CHARS) : text
  const untracked = truncated ? { files: [], rawBytes: 0 } : getUntrackedFilesDiff(cwd, repoRoot)

  const files = [...parseUnifiedDiff(parseText), ...untracked.files].filter(file => !isRuntimePath(diffPath(file)))
  if (!truncated) {
    const paths = files.filter(file => !file.binary && file.hunks.length && file.status !== 'renamed').map(diffPath)
    try {
      const rules = hunkTextRules(repoRoot, paths, config)
      for (const file of files) {
        const policy = rules.get(diffPath(file))
        if (policy) file.reviewDigest = reviewFile(cwd, repoRoot, sessionId, file, policy)
      }
    } catch (error) {
      return { ok: false, cwd, files: [], rawBytes, error: errorMessage(error) }
    }
  }
  return {
    ok: true,
    cwd,
    files,
    rawBytes: rawBytes + untracked.rawBytes,
    ...(truncated ? { truncated: true } : {})
  }
}

function diffPath(file: WorkspaceDiffFile): string {
  return file.newPath && file.newPath !== '/dev/null' ? file.newPath : file.oldPath
}

// A hunk can still apply after an unrelated line in the same file changes.
// Bind the displayed version to the whole file as well as the actual patch.
function reviewFile(cwd: string, root: string, session: string, file: WorkspaceDiffFile, rules: HunkTextRules): string | undefined {
  if (file.binary || !file.hunks.length || file.status === 'renamed') return
  const name = diffPath(file)
  try {
    const { fullPath } = resolveWritableProjectPathSync(root, name)
    ensureInsideRoot(path.resolve(cwd), fullPath)
    const hash = createHash('sha256').update(JSON.stringify([session, cwd, root, name, file.status, rules, file.hunks.map(h => h.patch)]))
    if (file.status === 'deleted') {
      if (lstatSync(fullPath, { throwIfNoEntry: false })) return
      return hash.update('absent').digest('hex')
    }
    const stat = lstatSync(fullPath, { bigint: true })
    if (!stat.isFile() || stat.size > 64n * 1024n * 1024n) return
    hash.update([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/'))
    return hash.update(readFileSync(fullPath)).digest('hex')
  } catch {
    return
  }
}

export function currentHunk(cwd: string, session: string, filePath: unknown, patch: unknown, digest: unknown): boolean {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) || typeof patch !== 'string' ||
      typeof filePath !== 'string' || !patch || patch.length > MAX_DIFF_CHARS || isRuntimePath(filePath)) return false
  const diff = getWorkspaceDiff(cwd, session)
  return diff.ok && !diff.truncated && diff.files.some(file => file.reviewDigest === digest &&
    diffPath(file) === filePath && file.hunks.some(hunk => hunk.patch === patch))
}

function getUntrackedFilesDiff(cwd: string, repoRoot: string): { files: WorkspaceDiffFile[]; rawBytes: number } {
  let output: Buffer
  try {
    output = execFileSync(
      'git',
      withSafeLocalGitConfig(['-C', cwd, 'ls-files', '--others', '--exclude-standard', '-z', '--full-name', '--', '.', ...runtimeExclusions]),
      {
        encoding: 'buffer',
        env: isolatedLocalGitEnv(process.env),
        maxBuffer: MAX_EXEC_BUFFER,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    )
  } catch {
    return { files: [], rawBytes: 0 }
  }

  const paths = output.toString('utf8').split('\0').filter(Boolean)
  let rawBytes = 0
  const files: WorkspaceDiffFile[] = []
  for (const relPath of paths) {
    if (isRuntimePath(relPath)) continue
    let buffer: Buffer
    try {
      const { fullPath } = resolveExistingProjectPathSync(repoRoot, relPath)
      ensureInsideRoot(path.resolve(cwd), fullPath)
      const info = lstatSync(fullPath)
      if (!info.isFile()) continue
      if (info.size > MAX_UNTRACKED_FILE_BYTES || rawBytes + info.size > MAX_EXEC_BUFFER) {
        files.push({ oldPath: relPath, newPath: relPath, status: 'binary', hunks: [], binary: true })
        continue
      }
      buffer = readFileSync(fullPath)
    } catch {
      continue
    }
    rawBytes += buffer.length
    files.push(untrackedFileDiff(relPath, buffer))
  }

  return { files, rawBytes }
}

function parseUnifiedDiff(text: string): WorkspaceDiffFile[] {
  const files: ParsedWorkspaceDiffFile[] = []
  let currentFile: ParsedWorkspaceDiffFile | null = null
  let currentHunk: ParsedWorkspaceDiffHunk | null = null
  let oldLine = 0
  let newLine = 0

  const finalizeHunk = (): void => {
    if (!currentFile || !currentHunk) return
    currentHunk.patch = `${currentFile.patchHeader.join('\n')}\n${currentHunk.patchLines.join('\n')}\n`
  }

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      finalizeHunk()
      currentFile = createFileFromHeader(line)
      files.push(currentFile)
      currentHunk = null
      oldLine = 0
      newLine = 0
      continue
    }

    if (!currentFile) continue

    if (line.startsWith('new file mode ')) {
      currentFile.patchHeader.push(line)
      currentFile.status = 'added'
      continue
    }

    if (line.startsWith('deleted file mode ')) {
      currentFile.patchHeader.push(line)
      currentFile.status = 'deleted'
      continue
    }

    if (line.startsWith('rename from ')) {
      currentFile.patchHeader.push(line)
      currentFile.status = 'renamed'
      currentFile.oldPath = unquoteGitPath(line.slice('rename from '.length))
      continue
    }

    if (line.startsWith('rename to ')) {
      currentFile.patchHeader.push(line)
      currentFile.status = 'renamed'
      currentFile.newPath = unquoteGitPath(line.slice('rename to '.length))
      continue
    }

    if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
      currentFile.status = 'binary'
      currentFile.binary = true
      currentHunk = null
      continue
    }

    if (line === 'GIT binary patch') {
      currentFile.status = 'binary'
      currentFile.binary = true
      currentHunk = null
      continue
    }

    if (!currentHunk && line.startsWith('index ')) {
      currentFile.patchHeader.push(line)
      continue
    }

    if (!currentHunk && line.startsWith('--- ')) {
      currentFile.patchHeader.push(line)
      currentFile.oldPath = parseFilePathLine(line.slice(4))
      continue
    }

    if (!currentHunk && line.startsWith('+++ ')) {
      currentFile.patchHeader.push(line)
      currentFile.newPath = parseFilePathLine(line.slice(4))
      continue
    }

    const hunkMatch = line.match(HUNK_RE)
    if (hunkMatch) {
      finalizeHunk()
      const hunk: ParsedWorkspaceDiffHunk = {
        header: line,
        oldStart: Number(hunkMatch[1]),
        oldLines: hunkMatch[2] === undefined ? 1 : Number(hunkMatch[2]),
        newStart: Number(hunkMatch[3]),
        newLines: hunkMatch[4] === undefined ? 1 : Number(hunkMatch[4]),
        patchLines: [line],
        lines: []
      }
      currentFile.hunks.push(hunk)
      currentHunk = hunk
      oldLine = hunk.oldStart
      newLine = hunk.newStart
      continue
    }

    if (!currentHunk) continue
    if (line === '') continue

    currentHunk.patchLines.push(line)

    if (line.startsWith('\\ ')) continue

    if (line.startsWith(' ')) {
      currentHunk.lines.push({
        type: 'context',
        text: displayDiffLine(line),
        oldLine,
        newLine
      })
      oldLine += 1
      newLine += 1
      continue
    }

    if (line.startsWith('+')) {
      currentHunk.lines.push({
        type: 'add',
        text: displayDiffLine(line),
        newLine
      })
      newLine += 1
      continue
    }

    if (line.startsWith('-')) {
      currentHunk.lines.push({
        type: 'delete',
        text: displayDiffLine(line),
        oldLine
      })
      oldLine += 1
    }
  }

  finalizeHunk()

  return files.map(({ patchHeader, ...file }) => ({
    ...file,
    hunks: file.hunks.map((hunk) => {
      const { patchLines, ...cleanHunk } = hunk as ParsedWorkspaceDiffHunk
      return cleanHunk
    })
  }))
}

function untrackedFileDiff(relPath: string, buffer: Buffer): WorkspaceDiffFile {
  const text = buffer.toString('utf8')
  if (
    buffer.includes(0) ||
    buffer.length > MAX_UNTRACKED_FILE_BYTES ||
    !Buffer.from(text, 'utf8').equals(buffer)
  ) {
    return { oldPath: relPath, newPath: relPath, status: 'binary', hunks: [], binary: true }
  }
  if (buffer.length === 0) return { oldPath: relPath, newPath: relPath, status: 'added', hunks: [] }
  const hasFinalNewline = text.endsWith('\n')
  const lines = text.split('\n')
  if (hasFinalNewline) lines.pop()
  const header = `@@ -0,0 +1,${lines.length} @@`
  const patchHeader = [
    `diff --git a/${relPath} b/${relPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${relPath}`
  ]
  const patchLines = [header, ...lines.map((line) => `+${line}`)]
  if (!hasFinalNewline) patchLines.push('\\ No newline at end of file')
  return {
    oldPath: relPath,
    newPath: relPath,
    status: 'added',
    hunks: [{
      header,
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: lines.length,
      patch: `${patchHeader.join('\n')}\n${patchLines.join('\n')}\n`,
      lines: lines.map<WorkspaceDiffLine>((line, index) => ({
        type: 'add',
        text: line.endsWith('\r') ? line.slice(0, -1) : line,
        newLine: index + 1
      }))
    }]
  }
}

function displayDiffLine(line: string): string {
  const text = line.slice(1)
  return text.endsWith('\r') ? text.slice(0, -1) : text
}

function createFileFromHeader(line: string): ParsedWorkspaceDiffFile {
  const paths = parseDiffGitPaths(line)
  return {
    oldPath: paths.oldPath,
    newPath: paths.newPath,
    status: 'modified',
    patchHeader: [line],
    hunks: []
  }
}

function parseDiffGitPaths(line: string): { oldPath: string; newPath: string } {
  const body = line.slice('diff --git '.length)
  const splitAt = body.lastIndexOf(' b/')
  if (splitAt === -1) {
    return { oldPath: '', newPath: '' }
  }

  const oldPath = stripPathPrefix(body.slice(0, splitAt), 'a/')
  const newPath = stripPathPrefix(body.slice(splitAt + 1), 'b/')
  return { oldPath, newPath }
}

function parseFilePathLine(path: string): string {
  const clean = unquoteGitPath(path.split('\t')[0])
  if (clean === '/dev/null') return clean
  if (clean.startsWith('a/') || clean.startsWith('b/')) return clean.slice(2)
  return clean
}

function stripPathPrefix(path: string, prefix: 'a/' | 'b/'): string {
  const clean = unquoteGitPath(path)
  return clean.startsWith(prefix) ? clean.slice(prefix.length) : clean
}

function unquoteGitPath(path: string): string {
  const trimmed = path.trim()
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) {
    return trimmed
  }

  try {
    return JSON.parse(trimmed) as string
  } catch {
    return trimmed.slice(1, -1)
  }
}

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const maybeError = error as {
      message?: unknown
      stderr?: unknown
      code?: unknown
    }
    const stderr =
      Buffer.isBuffer(maybeError.stderr) || typeof maybeError.stderr === 'string'
        ? String(maybeError.stderr).trim()
        : ''
    if (stderr) return stderr
    if (typeof maybeError.message === 'string' && maybeError.message.trim()) {
      return maybeError.message
    }
    if (maybeError.code !== undefined) return String(maybeError.code)
  }
  return String(error)
}
