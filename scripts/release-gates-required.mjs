#!/usr/bin/env node
/**
 * Local release-gate regression. All executables are inert text in temporary
 * projects. Native signing output and I/O failures are simulated in children.
 * Nothing here signs, publishes, installs or opens a packaged application.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync, linkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = mkdtempSync(join(realpathSync(tmpdir()), 'eastgenesis-local-gates-'))
const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
const version = pkg.version, [major, minor, patch] = version.split('.').map(Number)
const next = [major, minor, patch + 1].join('.')
const installer = `EastGenesis Setup ${version}.exe`, other = `EastGenesis Setup ${next}.exe`
const unpacked = 'win-unpacked/EastGenesis.exe', preview = `EastGenesis-${version}-windows-x64-unsigned-preview.exe`
const writer = 'scripts/write-build-log.mjs', verifier = 'scripts/validate-build-uniqueness.mjs'
const signer = 'scripts/validate-windows-signing.mjs', hook = join(root, 'fixture.cjs')
const inputs = [writer, verifier, signer, 'scripts/lib/update-manifest-common.mjs', 'scripts/lib/release-provenance.cjs',
  'electron-builder.release.cjs', 'electron-builder.windows-preview.cjs', 'package.json', 'resources/installer.nsh']
const digest = (data, hash = 'sha512', format = 'base64') => createHash(hash).update(data).digest(format)
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const save = (file, content) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, content) }
const project = name => {
  const dir = join(root, 'fixture-' + name)
  for (const name of inputs) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    copyFileSync(join(source, name), join(dir, name))
  }
  return dir
}
const results = []
function record(group, scenario, expected, actual, detail = {}) {
  results.push({ group, scenario, expected, actual, ...detail, passed: JSON.stringify(expected) === JSON.stringify(actual) })
}
function callOptions(cwd, mode = '') {
  const env = { ...process.env, EG_LOCAL_GATES_MODE: mode, EASTGENESIS_WINDOWS_PUBLISHER: 'Fixture Company' }
  for (const key of Object.keys(env)) if (/^(?:WIN_)?CSC_|^AZURE_|^AWS_|^GOOGLE_|^NODE_OPTIONS$/i.test(key)) delete env[key]
  if (mode === 'no-publisher') delete env.EASTGENESIS_WINDOWS_PUBLISHER
  return { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 20_000 }
}
function run(cwd, argv, mode = '') {
  const result = spawnSync(process.execPath, ['--require', hook, ...argv], callOptions(cwd, mode))
  if (result.error) throw result.error
  assert.ok(result.status === 0 || result.status === 1 && /P0-0[46] FAILED/.test(result.stderr), result.stderr)
  return result
}
function concurrent(cwd, argv, mode) {
  return new Promise((resolveCode, reject) => {
    const child = spawn(process.execPath, ['--require', hook, ...argv], { ...callOptions(cwd, mode), stdio: 'ignore' })
    child.on('error', reject)
    child.on('exit', code => resolveCode(code))
  })
}

// This preload exists only in an isolated test root. It cannot operate on a
// real EXE or on paths outside the current synthetic project.
function installFixture() {
  const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process')
  const cwd = process.cwd(), mode = process.env.EG_LOCAL_GATES_MODE
  if (path.dirname(cwd) !== __dirname || !path.basename(cwd).startsWith('fixture-')) throw Error('not a local fixture')
  const inside = file => typeof file === 'string' && path.resolve(file).startsWith(cwd + path.sep)
  const read = fs.readFileSync, write = fs.writeFileSync, rename = fs.renameSync, list = fs.readdirSync
  const staged = file => inside(file) && /^\.build-log\.[\da-f-]+\.tmp$/.test(path.basename(file))
  if (['partial', 'truncated', 'rename'].includes(mode)) {
    fs.writeFileSync = (file, data, ...args) => {
      if (!staged(file) || mode === 'rename') return write(file, data, ...args)
      write(path.join(cwd, mode + '.hit'), 'yes')
      write(file, Buffer.from(data).subarray(0, 9), ...args)
      if (mode === 'partial') throw Error('simulated ENOSPC')
    }
    fs.renameSync = (file, to) => {
      if (staged(file) && mode === 'rename') {
        write(path.join(cwd, mode + '.hit'), 'yes')
        throw Error('simulated rename failure')
      }
      return rename(file, to)
    }
  }
  if (mode.startsWith('writer-')) {
    fs.readdirSync = (folder, ...args) => {
      const files = list(folder, ...args)
      if (folder !== path.join(cwd, 'conflict')) return files
      return files.filter(entry => !entry.name.endsWith('.exe') || entry.name.includes('renamed') === (mode === 'writer-b'))
    }
  }
  if (mode.startsWith('writer-') || mode === 'preview' || mode === 'release') {
    fs.readFileSync = (file, ...args) => {
      const data = read(file, ...args)
      if (inside(file) && path.basename(file) === 'build-log.json') {
        write(path.join(cwd, mode + '.read'), 'yes')
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 220)
      }
      return data
    }
  }
  cp.spawnSync = (cmd, args, options) => {
    const name = path.basename(cmd).toLowerCase()
    if (!['signtool.exe', 'signtool', 'powershell.exe'].includes(name)) throw Error('unexpected tool in signing test')
    const metadata = name === 'powershell.exe'
    const target = metadata ? options.env.EG_BINARY_TO_VERIFY : args.at(-1)
    if (!inside(target) || !read(target, 'utf8').startsWith('LOCAL INERT FILE ')) throw Error('expected inert release text')
    const setup = path.basename(target).includes('Setup')
    const result = (status, stdout = '') => ({ status, stdout, stderr: '' })
    if (!metadata) {
      if (!['verify', '/all', '/pa', '/tw'].every(value => args.includes(value))) throw Error('incomplete trust or timestamp checks')
      console.log('[fixture] ' + path.relative(cwd, target).replaceAll('\\', '/'))
      if (mode === 'tool-unavailable') return { status: null, error: new Error('simulated ENOENT') }
      if (mode === 'invalid-setup' && setup || mode === 'invalid-app' && !setup) return result(1)
      if (mode === 'trust-warning') return result(2)
      if (mode === 'file-changed' && setup) write(target, 'LOCAL INERT FILE CHANGED')
      if (mode === 'pair-changed' && !setup) {
        const folder = path.join(cwd, 'dist')
        write(path.join(folder, list(folder).find(item => item.startsWith('EastGenesis Setup '))), 'LOCAL INERT FILE CHANGED')
      }
      if (mode === 'manifest-changed' && !setup) write(path.join(cwd, 'dist', 'build-log.json'), '[]')
      return result(0, 'Simulated native signature result')
    }
    if (mode === 'metadata-unavailable') return result(1)
    if (mode === 'bad-metadata') return result(0, '{}')
    return result(0, JSON.stringify({
      status: mode === 'untrusted' ? 'NotTrusted' : 'Valid',
      publisher: mode === 'wrong-publisher' && !setup ? 'Wrong Company' : 'Fixture Company',
      timestamped: mode !== 'no-timestamp',
      version: mode === 'wrong-version' && !setup ? '1.2.999' : JSON.parse(read(path.join(cwd, 'package.json'))).version,
      machine: setup ? 0x014c : mode === 'wrong-arch' ? 0xaa64 : 0x8664
    }))
  }
  require('node:module').syncBuiltinESMExports()
}


const write = folder => [writer, '--dir', folder]
const verify = folder => [verifier, '--dist', folder, '--platform', 'all']
async function ledgerCases() {
  const cwd = project('history')
  const file = (folder, name) => join(cwd, folder, name)
  const log = folder => file(folder, 'build-log.json')
  const initial = (folder, group) => {
    save(file(folder, installer), 'original installer')
    const { status } = run(cwd, write(folder))
    if (group) record(group, folder + '/initial', 0, status)
    assert.equal(status, 0)
    return read(log(folder))
  }
  const action = (name, args, expected = 0, group = 'replay') => record(group, name, expected, run(cwd, args).status)
  const before = initial('overwrite', 'replay')
  action('overwrite/repeat', write('overwrite'))
  assert.equal(read(log('overwrite')), before)
  action('overwrite/clean', verify('overwrite'))
  save(file('overwrite', installer), 'changed installer')
  action('overwrite/same name before recording', verify('overwrite'), 1)
  // The old replay allowed a known conflict to be appended. This request
  // requires rejecting the append itself and preserving the original bytes.
  action('overwrite/reject changed artifact', write('overwrite'), 1)
  assert.equal(read(log('overwrite')), before)
  action('overwrite/same name after refused recording', verify('overwrite'), 1)
  for (const [folder, text] of [['broken-syntax', '[{'], ['broken-record', '[{}]']]) {
    initial(folder, 'replay')
    save(log(folder), text)
    save(file(folder, installer), 'changed installer')
    action(folder + '/validate', verify(folder), 1)
    action(folder + '/refuse to overwrite', write(folder), 1)
    assert.equal(read(log(folder)), text)
  }
  const original = initial('renamed', 'replay')
  const renamed = file('renamed', `EastGenesis Setup ${version} x64.exe`)
  renameSync(file('renamed', installer), renamed)
  action('renamed/same bytes are idempotent', write('renamed'), 0, 'extra')
  assert.equal(read(log('renamed')), original)
  save(renamed, 'changed installer')
  action('renamed/new content fails validation', verify('renamed'), 1)
  action('renamed/new content fails registration', write('renamed'), 1, 'extra')
  assert.equal(read(log('renamed')), original)
  initial('coexist', 'replay')
  save(file('coexist', other), 'new version')
  action('coexist/upgrade', write('coexist'))
  assert.deepEqual(json(log('coexist')).map(row => row.version), [version, next])
  action('coexist/both versions', verify('coexist'))
  for (const [folder, patch] of [
    ['null-field', { version: null }], ['empty-digest', { sha512: '' }], ['empty-channel', { channel: '' }],
    ['wrong-type', { version: 19, artifact: [] }], ['invalid-digest', { sha512: 'not-a-digest' }],
    ['unknown-schema', { schemaVersion: 42 }], ['bad-size', { size: '1' }], ['bad-platform', { platform: 'mac' }],
    ['bad-type', { artifactType: 'dmg' }], ['blank-id', { buildId: ' ' }], ['invalid-time', { timestamp: '12:13' }],
    ['wrong-arch', { arch: 'mystery' }], ['unsafe-name', { artifact: '../' + installer }]
  ]) {
    const group = ['null-field', 'empty-digest', 'empty-channel', 'wrong-type', 'invalid-digest'].includes(folder) ? 'REL-01' : 'extra'
    const sample = JSON.parse(initial(folder))[0]
    const data = JSON.stringify([{ ...sample, ...patch }])
    save(log(folder), data)
    save(file(folder, other), 'another installer')
    action(folder + '/verify', verify(folder), 1, group)
    const { status } = run(cwd, write(folder))
    record(group, folder + '/write', { exit: 1, preserved: true }, { exit: status, preserved: read(log(folder)) === data })
  }
  const legacy = JSON.parse(initial('legacy'))[0]
  delete legacy.schemaVersion; delete legacy.artifactType; delete legacy.platform
  const legacyBytes = JSON.stringify([legacy])
  save(log('legacy'), legacyBytes)
  action('legacy/validate', verify('legacy'), 0, 'extra')
  action('legacy/repeat', write('legacy'), 0, 'extra')
  assert.equal(read(log('legacy')), legacyBytes)
  for (const [folder, sibling, expected] of [
    ['different-arch', `EastGenesis Setup ${version}-arm64.exe`, 0],
    ['different-platform', `EastGenesis-${version}-x64.dmg`, 0],
    ['same-type-different-content', `EastGenesis Setup ${version}-x64-v2.exe`, 1],
    ['different-channel', preview, 0], ['different-version', other, 0]
  ]) {
    save(file(folder, `EastGenesis Setup ${version}-x64.exe`), 'windows x64 build')
    save(file(folder, sibling), 'other artifact')
    action(folder, verify(folder), expected, 'REL-01')
    action(folder + '/write', [...write(folder), '--platform', 'all'], expected, 'extra')
    if (expected === 0) assert.equal(json(log(folder)).length, 2)
    else assert.ok(!existsSync(log(folder)))
  }
  save(file('types', `EastGenesis-${version}-arm64.dmg`), 'disk image')
  save(file('types', `EastGenesis-${version}-arm64.zip`), 'archive')
  action('different types coexist', [...write('types'), '--platform', 'mac'], 0, 'extra')
  action('different types validate', verify('types'), 0, 'extra')
  assert.equal(json(log('types')).length, 2)
  save(file('race', installer), 'windows x64')
  save(file('race', preview), 'windows preview')
  save(log('race'), '[]\n')
  const exits = await Promise.all(['release', 'preview'].map(mode => concurrent(cwd, [...write('race'), '--channel', mode], mode)))
  const channels = json(log('race')).map(row => row.channel).sort()
  record('REL-01', 'concurrent-successes-durable', [[0, 0], ['preview', 'release']], [exits, channels])
  save(file('conflict', installer), 'first project')
  save(file('conflict', `EastGenesis Setup ${version}-renamed.exe`), 'second project')
  save(log('conflict'), '[]\n')
  const conflict = await Promise.all(['writer-a', 'writer-b'].map(mode => concurrent(cwd, write('conflict'), mode)))
  const winner = json(log('conflict'))
  record('extra', 'concurrent conflicting registrations', [[0, 1], 1, true], [
    [...conflict].sort(), winner.length, winner[0]?.sha512 === digest(conflict[0] === 0 ? 'first project' : 'second project')
  ])
  for (const mode of ['partial', 'truncated', 'rename']) {
    const text = '[]\n'
    save(log('race'), text)
    const { status } = run(cwd, write('race'), mode)
    record(mode === 'partial' ? 'REL-01' : 'extra', mode + '-write-fault', { exit: 1, injected: true, preserved: true, clean: true }, {
      exit: status, injected: existsSync(join(cwd, mode + '.hit')), preserved: read(log('race')) === text,
      clean: !readdirSync(join(cwd, 'race')).some(name => name.endsWith('.tmp') || name.endsWith('.lock'))
    })
  }
  action('recovery after failed write', write('race'), 0, 'extra')
}

function signatureCases() {
  const artifactArg = ['--artifact', 'dist/' + installer], appArg = ['--app-exe', 'dist/' + unpacked]
  const scenarios = [
    ['replay', 'empty', 1], ['replay', 'only-app', 1], ['replay', 'only-setup', 1], ['replay', 'both', 0],
    ['replay', 'invalid-app', 1], ['replay', 'invalid-setup', 1], ['replay', 'multiple', 1],
    ['REL-02', 'control-pair', 0], ['REL-02', 'control-invalid-app', 1], ['REL-02', 'control-missing-default-app', 1],
    ['REL-02', 'missing-selected-app', 1, ['--app-exe', 'dist/absent.exe']],
    ['REL-02', 'only-other-version', 1], ['REL-02', 'selected-different-version', 1, ['--artifact', 'dist/' + other]],
    ['REL-02', 'not-two-distinct-files', 1, ['--app-exe', 'dist/' + installer]],
    ['REL-02', 'positive-selected-pair', 0, [...appArg, ...artifactArg]],
    ['extra', 'preview', 1, ['--artifact', 'dist/' + preview]], ['extra', 'wrong-channel', 1, ['--channel', 'preview']],
    ['extra', 'wrong-target-arch', 1, ['--arch', 'arm64']], ['extra', 'wrong-target-version', 1, ['--version', next]],
    ['extra', 'missing-flag-value', 1, ['--app-exe']], ['extra', 'repeated-option', 1, [...appArg, ...appArg]],
    ['extra', 'no-manifest', 1], ['extra', 'bad-manifest', 1], ['extra', 'wrong-update-target', 1],
    ['extra', 'changed-app', 1], ['extra', 'changed-installer', 1], ['extra', 'file-changed', 1],
    ['extra', 'pair-changed', 1], ['extra', 'manifest-changed', 1],
    ['extra', 'hard-link', 1], ['extra', 'no-publisher', 1], ['extra', 'wrong-publisher', 1],
    ['extra', 'wrong-version', 1], ['extra', 'wrong-arch', 1], ['extra', 'no-timestamp', 1],
    ['extra', 'tool-unavailable', 1], ['extra', 'metadata-unavailable', 1], ['extra', 'bad-metadata', 1],
    ['extra', 'untrusted', 1], ['extra', 'trust-warning', 1],
    ['extra', 'installed-match', 0, ['--installed-exe', 'installed/EastGenesis.exe']],
    ['extra', 'installed-different', 1, ['--installed-exe', 'installed/EastGenesis.exe']],
    ['extra', 'installed-same-as-unpacked', 1, ['--installed-exe', 'dist/' + unpacked]]
  ]
  for (const [group, scenario, expected, options = []] of scenarios) {
    const cwd = project('sign-' + scenario), dist = join(cwd, 'dist')
    const setup = join(dist, installer), app = join(dist, unpacked), history = join(dist, 'build-log.json')
    const payload = 'LOCAL INERT FILE installer', main = 'LOCAL INERT FILE application'
    save(setup, payload); save(app, main)
    const bound = run(cwd, [writer, '--channel', 'release', '--arch', 'x64', '--bind-app'])
    assert.equal(bound.status, 0, bound.stderr)
    const [row] = json(history)
    assert.equal(row.sha512, digest(payload)); assert.equal(row.app.sha512, digest(main))
    const update = { version, path: installer, sha512: row.sha512, files: [{ url: installer, sha512: row.sha512, size: row.size }] }
    if (scenario === 'wrong-update-target') update.version = next
    save(join(dist, 'latest.yml'), JSON.stringify(update))
    if (['empty', 'only-app'].includes(scenario)) rmSync(setup)
    if (['empty', 'only-setup', 'control-missing-default-app', 'missing-selected-app'].includes(scenario)) rmSync(app)
    if (['only-other-version', 'selected-different-version'].includes(scenario)) renameSync(setup, join(dist, other))
    if (['multiple', 'positive-selected-pair'].includes(scenario)) save(join(dist, other), 'LOCAL INERT FILE another version')
    if (scenario === 'preview') save(join(dist, preview), 'LOCAL INERT FILE preview')
    if (scenario === 'no-manifest') rmSync(history)
    if (scenario === 'bad-manifest') save(history, JSON.stringify([{ ...row, channel: 'preview' }]))
    if (scenario === 'changed-app') save(app, 'LOCAL INERT FILE changed application')
    if (scenario === 'changed-installer') save(setup, 'LOCAL INERT FILE changed installer')
    if (scenario === 'hard-link') { rmSync(app); linkSync(setup, app) }
    if (scenario.startsWith('installed-')) save(join(cwd, 'installed', 'EastGenesis.exe'), scenario === 'installed-different' ? main + ' changed' : main)
    const result = run(cwd, [signer, ...options], scenario.replace(/^control-/, ''))
    const tested = result.stdout.split(/\r?\n/).filter(line => line.startsWith('[fixture] ')).map(line => line.slice(10))
    if (expected === 0) {
      const required = ['dist/' + installer, 'dist/' + unpacked]
      if (scenario === 'installed-match') required.push('installed/EastGenesis.exe')
      assert.deepEqual(tested, required, result.stderr)
    }
    const report = json(join(cwd, 'test-results', 'windows-signing', 'latest.json'))
    assert.equal(report.status, result.status === 0 ? 'passed' : 'blocked')
    record(group, 'sign/' + scenario, expected, result.status, {
      tested, blockedBy: report.checks.filter(check => check.status === 'failed').map(check => check.name)
    })
  }
}

try {
  for (const dep of ['js-yaml', 'argparse']) cpSync(join(source, 'node_modules', dep), join(root, 'node_modules', dep), { recursive: true })
  save(hook, `'use strict';(${installFixture.toString()})()`)
  await ledgerCases()
  signatureCases()
  const groups = {}
  for (const group of ['replay', 'REL-01', 'REL-02', 'extra']) {
    const cases = results.filter(row => row.group === group)
    groups[group] = { passed: cases.filter(row => row.passed).length, total: cases.length }
    console.log(`${group}: ${groups[group].passed}/${cases.length}`)
  }
  assert.equal(groups.replay.total, 24)
  assert.equal(groups['REL-01'].total, 17)
  assert.equal(groups['REL-02'].total, 8)
  const failures = results.filter(row => !row.passed)
  const out = join(source, 'test-results', 'release-gates', 'latest.json')
  save(out, JSON.stringify({
    kind: 'eastgenesis.local-release-gate-checks', status: failures.length ? 'failed' : 'passed',
    synthetic: true, releaseClaim: false, packageVersion: version, platform: process.platform, node: process.version,
    scope: 'Revised 24 cases reject conflicting appends. Temporary-file faults target the current atomic writer. Signature and certificate reads are simulated.',
    generatedAt: new Date().toISOString(), sourceHash: Object.fromEntries([...inputs, 'scripts/release-gates-required.mjs'].map(name => [
      name, digest(readFileSync(join(source, name)), 'sha256', 'hex')
    ])), groups, results
  }, null, 2) + '\n')
  if (failures.length) { console.error(failures); process.exitCode = 1 }
  console.log('Local text-only fixtures. No actual signing, installation, or publication.')
} finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) }
