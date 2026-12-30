'use strict'
// Only synthetic worktrees under tmp/r404 are writable. Child processes load the same product code.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, fork } = require('node:child_process')
const { createHash } = require('node:crypto')
const { Module } = require('node:module')
const assert = require('node:assert/strict')
const { join, basename, dirname, resolve } = path
const worker = process.argv[2] === '--refactor-worker'
const temp = resolve('tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const base = worker ? resolve(process.argv[3]) : fs.mkdtempSync(join(temp, 'edit-'))
assert.equal(dirname(base), temp)
assert.match(basename(base), /^edit-[\w-]+$/)
const applications = join(base, 'profiles')
let profile = worker ? resolve(process.argv[4]) : applications
if (worker) assert.equal(dirname(profile), applications)
for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'XDG_CONFIG_HOME']) process.env[key] = base
process.env.CAOGEN_USER_DATA_DIR = profile
const { isolatedLocalGitEnv } = require('../src/main/git/safe-git.ts')
const env = { ...isolatedLocalGitEnv(process.env), GIT_CEILING_DIRECTORIES: base }
const hooksPath = join(base, 'hooks')
const repo = join(base, 'repo')
const hooks = {}
function git(cwd, ...args) {
  assert.equal(dirname(cwd), base)
  return execFileSync('git', [
    '-c', 'core.hooksPath=' + hooksPath, '-c', 'core.fsmonitor=false', '-c', 'commit.gpgSign=false',
    '-c', 'core.autocrlf=false', '-c', 'user.name=Local fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'protocol.allow=never', ...args
  ], { cwd, env, windowsHide: true, encoding: 'utf8' })
}
const files = ['source.ts', 'use.ts', 'personal.txt']
const read = (root, name) => fs.readFileSync(join(root, name), 'utf8')
const write = (root, name, text) => fs.writeFileSync(join(root, name), text)
const hash = text => createHash('sha256').update(text).digest('hex')
const status = root => git(root, 'ls-files', '--stage')
const contents = root => Object.fromEntries(files.map(name => [name, read(root, name)]))
const renamed = (text, newName = 'amount') => text.replace(/\btotal\b/g, newName)
function init() {
  fs.mkdirSync(hooksPath)
  fs.mkdirSync(repo)
  git(repo, 'init', '-q', '--template=' + hooksPath)
  write(repo, 'tsconfig.json', JSON.stringify({
    compilerOptions: { target: 'ES2022', module: 'CommonJS', noLib: true, types: [] },
    files: files.slice(0, 2)
  }))
  write(repo, 'source.ts', 'export const total = 1\r\n')
  write(repo, 'use.ts', "import { total } from './source'\r\nexport const result = total + 1\r\n")
  write(repo, 'personal.txt', 'manual\r\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'temporary fixture')
}
let serial = 0
const projects = []
function project(options = {}) {
  const root = join(base, 'project-' + ++serial)
  git(repo, 'worktree', 'add', '-q', '--detach', root, 'HEAD')
  for (const name of files) {
    const bytes = (options.bom && name !== 'personal.txt' ? '\uFEFF' : '') + read(root, name) + '// staged edit\r\n'
    write(root, name, options.lf ? bytes.replaceAll('\r\n', '\n') : bytes)
  }
  git(root, 'add', ...files)
  for (const name of files) {
    const tail = options.noNewline ? '' : options.lf ? '\n' : '\r\n'
    write(root, name, read(root, name) + '// unstaged edit' + tail)
  }
  write(root, 'untracked.md', 'untracked text')
  const initial = contents(root)
  const expected = Object.fromEntries(files.map(name => [name, renamed(initial[name])]))
  projects.push({ root, index: status(root), initial, head: git(root, 'rev-parse', 'HEAD') })
  return { root, initial, expected }
}
function verifyUserFiles() {
  for (const { root, index, initial, head } of projects) {
    assert.equal(status(root), index, 'Git index changed')
    assert.equal(git(root, 'rev-parse', 'HEAD'), head)
    assert.equal(read(root, 'personal.txt'), initial['personal.txt'])
    assert.equal(read(root, 'untracked.md'), 'untracked text')
    assert.equal(fs.readdirSync(root).some(name => name.endsWith('.tmp')), false)
  }
}
const original = Module._load
Module._load = function (name, parent, main) {
  if (name === 'electron') return { app: { getPath: () => profile, isPackaged: false, getAppPath: () => process.cwd() } }
  const loaded = original.call(this, name, parent, main)
  const caller = basename(parent?.filename ?? '')
  if (caller === 'projectRefactor.ts' && name === './fileOps') return {
    ...loaded,
    writeTextFile: async (...args) => {
      await hooks.beforeWrite?.(...args)
      const result = await loaded.writeTextFile(...args)
      if (result.ok) await hooks.afterWrite?.(...args)
      return result
    }
  }
  if (caller === 'projectRefactor.ts' && name === './typescriptRename') return {
    ...loaded,
    getTypeScriptRenameWorkspaceEdit(...args) {
      const result = loaded.getTypeScriptRenameWorkspaceEdit(...args)
      hooks.afterLocations?.(...args)
      return result
    }
  }
  if (caller === 'projectRefactor.ts' && name === './projectRefactorJournal') return {
    ...loaded,
    async writeProjectRefactorJournal(...args) {
      const result = await loaded.writeProjectRefactorJournal(...args)
      await hooks.afterJournal?.(result)
      return result
    },
    async scanProjectRefactorJournals(...args) {
      const result = await loaded.scanProjectRefactorJournals(...args)
      await hooks.afterScan?.(result)
      return result
    },
    async recordProjectRefactorProgress(...args) {
      await loaded.recordProjectRefactorProgress(...args)
      await hooks.afterProgress?.(...args)
    }
  }
  if (name === 'node:fs/promises' && caller === 'projectRefactor.ts') return {
    ...loaded,
    async readFile(file, ...args) {
      const result = await loaded.readFile(file, ...args)
      await hooks.afterRead?.(file)
      return result
    }
  }
  if (name === 'node:fs/promises' && ['fileOps.ts', 'durable-file.ts', 'ledger-shadow-lock.ts', 'projectRefactorJournal.ts'].includes(caller)) return {
    ...loaded,
    async open(file, ...args) {
      let handle
      try { handle = await loaded.open(file, ...args) } catch (error) {
        if (file.endsWith('.lock') && error.code === 'EEXIST') hooks.contention?.()
        throw error
      }
      if (caller === 'durable-file.ts' && hooks.tempReady && file.endsWith('.tmp')) {
        const sync = handle.sync.bind(handle)
        handle.sync = async () => { await sync(); await hooks.tempReady?.(file) }
      }
      return handle
    },
    async writeFile(file, ...args) {
      await loaded.writeFile(file, ...args)
      if (caller === 'fileOps.ts' && file.endsWith('.tmp')) await hooks.tempReady?.(file)
    },
    async rename(source, destination) {
      await hooks.beforeRename?.(destination)
      await loaded.rename(source, destination)
      if (destination.endsWith('.ts')) await hooks.afterRename?.(destination)
    },
    async link(source, destination) {
      if (destination.endsWith('.progress')) await hooks.beforeLink?.(destination)
      await loaded.link(source, destination)
    }
  }
  return loaded
}
const ref = require('../src/main/projectRefactor.ts')
const journal = require('../src/main/projectRefactorJournal.ts')
const { readTextFile } = require('../src/main/fileOps.ts')
const { TranscriptWriter } = require('../src/main/transcript.ts')
const { restoreProviderChatCheckpoint } = require('../src/main/provider-chat-checkpoint.ts')
function reset(id) {
  for (const name of Object.keys(hooks)) delete hooks[name]
  projects.length = 0
  profile = join(applications, 'sample-' + id)
  fs.mkdirSync(profile, { recursive: true })
  process.env.CAOGEN_USER_DATA_DIR = profile
  ref.configureProjectRefactorRecovery(profile)
}
function once(event, callback) {
  hooks[event] = (...args) => {
    delete hooks[event]
    return callback(...args)
  }
}
async function preview(root, id = 'owner', newName = 'amount') {
  const source = await readTextFile(root, 'source.ts')
  assert(source.ok)
  const result = await ref.previewTypeScriptRename(root, id, {
    path: 'source.ts', line: 1, column: 14, content: source.content, newName
  })
  assert.equal(result.files.length, 2)
  assert.equal(result.totalEdits, 3)
  return result
}
const apply = (root, plan, id = 'owner') => ref.applyProjectRefactor(root, id, plan.previewId)
const rollback = (root, operation, id = 'owner') => ref.rollbackProjectRefactor(root, id, operation.operationId)
const recovery = (root, id = 'owner') => ref.getProjectRefactorRecovery(root, id)
const journalDir = () => join(profile, 'project-refactor-journal')
const journalFiles = () => fs.existsSync(journalDir())
  ? Object.fromEntries(fs.readdirSync(journalDir()).map(file => [file, read(journalDir(), file)])) : {}
const reissue = (root, name, text) => {
  write(root, name + '.external', text)
  fs.renameSync(join(root, name + '.external'), join(root, name))
}
function fail() { throw Object.assign(new Error('Injected fixture I/O error'), { code: 'EIO' }) }

async function runWorker() {
  const root = resolve(process.argv[5])
  assert.equal(dirname(root), base)
  ref.configureProjectRefactorRecovery(profile)
  const mode = process.argv[6]
  if (mode === 'before-progress') once('afterWrite', () => process.exit(71))
  if (mode === 'after-progress') {
    const boundary = journal.recordProjectRefactorProgress ? 'afterProgress' : 'afterWrite'
    once(boundary, () => process.exit(72))
  }
  if (mode === 'hold') once('afterWrite', async () => {
    const released = new Promise(resolve => process.once('message', resolve))
    process.send({ paused: true })
    await released
  })
  const result = await apply(root, await preview(root))
  assert(result.ok)
}
function launch(root, mode) {
  const child = fork(__filename, ['--refactor-worker', base, profile, root, mode], {
    cwd: process.cwd(), env, execArgv: ['--import', 'tsx'], windowsHide: true, silent: true
  })
  let errors = ''
  child.stderr.on('data', data => { errors += data })
  child.stdout.resume()
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0 || code === 71 || code === 72) resolve(code)
      else reject(new Error('Worker exit ' + code + ': ' + errors.slice(-400)))
    })
  })
  const paused = new Promise(resolve => child.once('message', resolve))
  return {
    done, paused, resume() {
      if (child.connected) child.send({ resume: true })
    }
  }
}
async function held(root, callback) {
  const child = launch(root, 'hold')
  let sent = false
  function resume() {
    if (!sent) { child.resume(); sent = true }
    return child.done
  }
  try {
    const state = await Promise.race([child.paused, child.done])
    assert.equal(state?.paused, true)
    await callback(resume)
  } finally {
    await resume()
  }
}
function close() {
  Module._load = original
  if (!worker) fs.rmSync(base, { recursive: true, force: true })
}
if (require.main === module) {
  if (worker) runWorker().catch(error => { console.error(error); process.exitCode = 1 })
  else close()
}
module.exports = {
  fs, join, dirname, assert, hooks, init, project, verifyUserFiles, reset, close, once, ref, journal,
  read, write, hash, contents, reissue, preview, apply, rollback, recovery, journalDir, journalFiles,
  launch, held, fail, TranscriptWriter, restoreProviderChatCheckpoint
}
