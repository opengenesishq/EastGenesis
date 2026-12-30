// Local R404 development checks only. No provider, installer or desktop.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { suites } from './r404/suites.mjs'
import { exportSource, fingerprint, readTree, sha256 } from './r404/source.mjs'
import { hasCompletion } from './r404/completion.mjs'
import { lockPath, runnerFiles, verifyLock } from './r404/plan-lock.mjs'

const repo = resolve(fileURLToPath(new URL('../', import.meta.url)))
const flags = ['extended', 'browser', 'benchmark', 'build', 'snapshot', 'list']
const { values } = parseArgs({ options: {
  ...Object.fromEntries(flags.map(key => [key, { type: 'boolean', default: false }])),
  group: { type: 'string', multiple: true, default: [] }
} })
const plan = suites(values)
verifyLock()
if (values.list) {
  for (const item of plan) console.log(item.group, item.id, 'node', ...item.args)
  console.log(plan.length, 'checks')
  process.exit(0)
}
assert(Number(process.versions.node.split('.')[0]) >= 24, 'Use Node.js 24 or newer')
const browser = values.browser && realpathSync(process.env.EG_CHROME || '')
if (values.browser) assert.match(basename(browser), /^chrome-headless-shell(?:\.exe)?$/i, 'Set EG_CHROME to a headless shell')
if (values.build && !values.snapshot) throw new Error('--build requires --snapshot to protect existing build output')

const ensure = path => { mkdirSync(path, { recursive: true }); return path }
const out = mkdtempSync(join(ensure(join(repo, 'test-results/r404')), 'run-'))
const lab = mkdtempSync(join(ensure(join(repo, 'tmp')), 'eg4-'))
const cwd = values.snapshot ? ensure(join(lab, 'src')) : repo
const steps = []
const report = {
  schema: 1, scope: values.snapshot ? 'snapshot' : 'working-tree', passed: false,
  started: new Date().toISOString(), platform: process.platform, arch: process.arch, node: process.version,
  options: values, plan: plan.map(test => test.id), steps
}
const save = () => writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
console.log('Logs', relative(repo, out), 'test files', relative(repo, lab))
save()

function isolated(label) {
  const root = ensure(join(lab, label))
  const home = ensure(join(root, 'home'))
  const temp = ensure(join(root, 'tmp'))
  // In particular, do not pass real app paths, provider keys, NODE_OPTIONS,
  // Git credentials, local proxies, or the user's Electron profile.
  const keep = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE', 'PROGRAMFILES',
    'PROGRAMFILES(X86)', 'COMSPEC', 'PROCESSOR_ARCHITECTURE', 'LANG', 'LC_ALL', 'TZ', 'PYTHON'])
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => keep.has(key.toUpperCase())))
  return {
    ...env, HOME: home, USERPROFILE: home, TMP: temp, TEMP: temp, TMPDIR: temp,
    APPDATA: ensure(join(root, 'roaming')), LOCALAPPDATA: ensure(join(root, 'local')),
    XDG_CONFIG_HOME: home, XDG_CACHE_HOME: temp, ELECTRON_OVERRIDE_DIST_PATH: join(temp, 'no-electron'),
    ELECTRON_SKIP_BINARY_DOWNLOAD: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
    GIT_CONFIG_GLOBAL: join(root, 'empty-gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GOMAXPROCS: '2',
    NPM_CONFIG_OFFLINE: 'true', NPM_CONFIG_UPDATE_NOTIFIER: 'false',
    NO_PROXY: '127.0.0.1,localhost,::1', PYTHONUTF8: '1', NODE_OPTIONS: '--max-old-space-size=6144'
  }
}

function execute({ id, group, timeout, args }, env = isolated('j' + steps.length)) {
  const log = join(out, id + '.log')
  const fd = openSync(log, 'wx')
  if (group === 'browser') env.EG_CHROME = browser
  const start = performance.now()
  let result
  try {
    result = spawnSync(process.execPath, args, {
      cwd, env, timeout: timeout * 1000, windowsHide: true, stdio: ['ignore', fd, fd]
    })
  } finally {
    closeSync(fd)
  }
  const bytes = readFileSync(log)
  const complete = hasCompletion(id, bytes)
  const step = { id, group, elapsedMs: Math.round(performance.now() - start),
    exit: result.status, signal: result.signal, complete,
    error: result.error?.code ?? (result.status === 0 && !complete ? 'INCOMPLETE_LOG' : undefined),
    passed: result.status === 0 && !result.error && !result.signal && complete, logSha256: sha256(bytes) }
  steps.push(step)
  console.log(step.passed ? 'PASS' : 'FAIL', id, step.elapsedMs + 'ms', step.error || '')
  save()
  return step.passed
}

function install() {
  const npm = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  assert(existsSync(npm) && basename(npm) === 'npm-cli.js', 'Run --snapshot through npm run test:r404')
  const cache = process.env.npm_config_cache || process.env.NPM_CONFIG_CACHE
  const env = { ...isolated('deps'), ...(cache ? { npm_config_cache: resolve(cache) } : {}) }
  const args = [npm, 'ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error']
  assert(execute({ id: 'install-offline', group: 'setup', args, timeout: 600 }, env),
    'Offline dependency restore failed, check install-offline.log and your local npm cache')
}

try {
  let tree
  if (values.snapshot) {
    tree = readTree(repo)
    console.log('Export', tree.commit)
    exportSource(repo, tree.commit, cwd, isolated('export'))
    for (const file of [...runnerFiles, lockPath]) {
      assert(readFileSync(join(repo, file)).equals(readFileSync(join(cwd, file))), 'Commit the changed runner first: ' + file)
    }
    report.source = fingerprint(cwd, tree)
    save()
    install()
  }
  for (const item of plan) execute(item)
  if (tree) {
    const after = fingerprint(cwd, tree)
    assert.deepEqual(after, report.source, 'Source changed during verification')
    report.sourceRechecked = true
  }
  report.passed = steps.every(step => step.passed) && steps.length === plan.length + Number(values.snapshot)
} finally {
  report.finished = new Date().toISOString()
  save()
  console.log(steps.filter(s => s.passed).length + '/' + steps.length, 'steps passed. Planned checks:', plan.length)
  if (!report.passed) process.exitCode = 1
}
