'use strict'
// node replay.cjs <frozen build root containing ready-run.json and out/>
// Launch only a temporary copy. Never modify or invoke the evidence input in place.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const hashFile = file => sha(fs.readFileSync(file))

function listFiles(dir) {
  return fs.readdirSync(dir, { recursive: true }).map(p => p.split(path.sep).join('/'))
    .filter(p => fs.statSync(path.join(dir, p)).isFile()).sort()
}
function fingerprint(base) {
  const files = ['package.json', 'scripts/session-restart-loopback-required.cjs',
    'src/renderer/src/components/experience/TaskPlanReview.tsx',
    'src/renderer/src/components/experience/TaskPlanWorkbench.tsx',
    'src/renderer/src/components/experience/task-plan-egress.ts',
    'src/renderer/src/i18n/taskPlanTranslations.ts',
    'scripts/local-plan-egress-required.cjs',
    ...listFiles(path.join(base, 'resources')).map(p => 'resources/' + p),
    ...listFiles(path.join(base, 'out')).map(p => 'out/' + p)]
  return Object.fromEntries(files.map(name => [name, hashFile(path.join(base, name))]))
}

function run() {
  assert(process.argv.length === 3, 'Supply the isolated build directory')
  const source = fs.realpathSync(process.argv[2])
  const build = JSON.parse(fs.readFileSync(path.join(source, 'ready-run.json'), 'utf8'))
    .find(item => item.id === 'npm_build')
  assert(build && build.code === 0 && build.command === 'npm run build', 'A successful npm_build is required')
  const original = fingerprint(source)
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-local-plan-ui-'))
  const evidence = path.join(base, 'evidence')
  fs.mkdirSync(evidence)
  for (const name of Object.keys(original)) {
    fs.mkdirSync(path.dirname(path.join(base, name)), { recursive: true })
    fs.copyFileSync(path.join(source, name), path.join(base, name), fs.constants.COPYFILE_EXCL)
  }
  fs.writeFileSync(path.join(base, 'ready-run.json'), JSON.stringify([build]), { flag: 'wx' })
  assert.deepEqual(fingerprint(base), original)
  fs.symlinkSync(fs.realpathSync(path.join(source, 'node_modules')), path.join(base, 'node_modules'), 'junction')
  fs.copyFileSync(path.join(__dirname, 'desktop.cjs'), path.join(base, 'desktop.cjs'), fs.constants.COPYFILE_EXCL)
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(systemroot|windir|comspec|processor_architecture|number_of_processors|systemdrive|os|lang|pathext)$/i.test(key)))
  for (const name of ['TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA']) {
    env[name] = path.join(base, 'harness', name)
    fs.mkdirSync(env[name], { recursive: true })
  }
  env.PATH = path.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32')
  const components = spawnSync(process.execPath, [path.join(base, 'scripts/local-plan-egress-required.cjs')], {
    cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true
  })
  const count = Number(components.stdout?.match(/PASS (\d+) plan egress scenarios/)?.[1])
  assert(components.status === 0 && count === 27, 'Display checks failed')
  const child = spawnSync(process.execPath, [path.join(base, 'desktop.cjs')], {
    cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', windowsHide: true
  })
  const profiles = fs.readdirSync(base).filter(name => name.startsWith('profile-'))
  assert.equal(profiles.length, 1)
  const summary = JSON.parse(fs.readFileSync(path.join(base, profiles[0], 'summary.json'), 'utf8'))
  const unchanged = JSON.stringify(fingerprint(base)) === JSON.stringify(original)
  const dependencies = {}
  for (const name of ['electron', 'puppeteer-core', 'sql.js']) {
    dependencies[name] = JSON.parse(fs.readFileSync(path.join(base, 'node_modules', name, 'package.json'), 'utf8')).version
  }
  const fileHashes = Object.fromEntries(Object.entries(original).filter(([name]) =>
    !name.startsWith('resources/') && !name.startsWith('out/renderer/assets/') && !name.startsWith('out/main/chunks/')))
  const manifest = {
    build, componentChecks: {count, exitCode: components.status}, platform: process.platform, arch: process.arch, node: process.version, dependencies,
    buildFiles: Object.keys(original).filter(name => name.startsWith('out/')).length,
    inputs: Object.keys(original).length,
    allInputsSha256: sha(JSON.stringify(original)),
    copyMatchedBeforeRun: true, copyMatchedAfterRun: unchanged,
    hashes: { ...fileHashes, 'desktop.cjs': hashFile(path.join(base, 'desktop.cjs')),
      'replay.cjs': hashFile(__filename), 'summary.json': hashFile(path.join(base, profiles[0], 'summary.json')) },
    exitCode: child.status
  }
  fs.copyFileSync(path.join(base, profiles[0], 'summary.json'), path.join(evidence, 'summary.json'), fs.constants.COPYFILE_EXCL)
  fs.writeFileSync(path.join(evidence, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  console.log('Output', evidence)
  console.log('Result', summary.stage, summary.assertions)
  if (child.status !== 0 || !summary.passed || !unchanged) process.exitCode = 1
}
run()

