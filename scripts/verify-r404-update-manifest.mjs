#!/usr/bin/env node
// Synthetic metadata and inert bytes only. No builder CLI, executable launch,
// update download, signature check, provider request or real dist directory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { finalizeWindowsUpdateManifest } from './finalize-windows-update-manifest.mjs'
import { installerFor, parseLatestYaml, UNPACKED_WINDOWS_APP } from './lib/update-manifest-common.mjs'
import { releasePlatformArtifactNames } from './lib/release-platform-matrix.mjs'

const require = createRequire(import.meta.url)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { version } = pkg
const installer = installerFor(version)
const companion = installer + '.blockmap'
const app = UNPACKED_WINDOWS_APP
const files = releasePlatformArtifactNames(version, 'windows-x64')
assert.deepEqual(files, [installer, companion, 'latest.yml'])
const step = 'node scripts/finalize-windows-update-manifest.mjs'
const formal = pkg.scripts['dist:win:release:x64'].split(' && ')
const registration = 'node scripts/write-build-log.mjs --channel release --arch x64 --bind-app'
const start = formal.indexOf(registration)
assert(start > 0 && formal[start - 1].includes('--publish never'))
assert.equal(formal[start + 1], step)
assert.equal(formal.filter(s => s === step).length, 1)
assert.deepEqual(formal.slice(start + 2), [
  'npm run test:packaged-ui-click:required -- --artifact dist/win-unpacked',
  'npm run test:packaged-task-loopback:required -- --artifact dist/win-unpacked',
  'npm run test:packaged-failover-loopback:required -- --artifact dist/win-unpacked',
  'npm run test:build-uniqueness', 'npm run test:windows-update-manifest',
  'npm run test:upgrade-retention', 'npm run test:windows-signing'
])
assert(!pkg.scripts['dist:win:preview:x64'].includes(step))
assert.equal(pkg.scripts['test:windows-update-manifest'], 'node scripts/validate-windows-update-manifest.mjs')

const tmp = join(root, 'tmp')
mkdirSync(tmp, { recursive: true })
assert(lstatSync(tmp).isDirectory())
const folder = mkdtempSync(join(tmp, 'eg-update-fixtures-'))
process.env.ELECTRON_OVERRIDE_DIST_PATH = folder
globalThis.fetch = async () => { throw new Error('network disabled') }
const { Platform } = require('app-builder-lib')
const { computeSafeArtifactNameIfNeeded } = require('app-builder-lib/out/platformPackager')
const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap')
const { createUpdateInfoTasks } = require('app-builder-lib/out/publish/updateInfoBuilder')
const { serializeToYaml } = require('builder-util')
const { GitHubProvider } = require('electron-updater/out/providers/GitHubProvider')
const github = computeSafeArtifactNameIfNeeded(installer, () => { throw new Error('unexpected artifact fallback') })
assert.equal(github, installer.replaceAll(' ', '-'))
const options = { provider: 'github', host: 'example.invalid', owner: 'synthetic', repo: 'synthetic' }
const resolver = new GitHubProvider(options, {}, { executor: null, platform: 'win32' })
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => readFileSync(file, 'utf8')
const yaml = doc => serializeToYaml(doc, false, true)
const data = join(folder, 'inert')
const checks = []

function resolveOnly(doc) {
  const [asset] = resolver.resolveFiles({ ...doc, tag: 'v' + version })
  const [, map] = resolver.getBlockMapFiles(asset.url, '0.0.0', version)
  assert.equal(asset.url.hostname, 'example.invalid')
  assert.equal(map.hostname, 'example.invalid')
  assert.equal(posix.basename(asset.url.pathname), github)
  assert.equal(posix.basename(map.pathname), github + '.blockmap')
}

function run(cwd, script, ...args) {
  const p = spawnSync(process.execPath, [join('scripts', script + '.mjs'), ...args], {
    cwd, encoding: 'utf8', windowsHide: true, timeout: 15_000
  })
  if (p.error) throw p.error
  assert.equal(p.signal, null)
  return p
}

async function exercise() {
  mkdirSync(join(data, 'scripts', 'lib'), { recursive: true })
  for (const file of ['write-build-log', 'finalize-windows-update-manifest', 'validate-windows-update-manifest',
    'lib/update-manifest-common', 'lib/release-platform-matrix', 'lib/release-packaging-policy']) {
    copyFileSync(join(root, 'scripts', file + '.mjs'), join(data, 'scripts', file + '.mjs'))
  }
  const dist = join(data, 'dist')
  mkdirSync(join(dist, 'win-unpacked'), { recursive: true })
  copyFileSync(join(root, 'package.json'), join(data, 'package.json'))
  const executable = join(dist, installer)
  writeFileSync(executable, 'INERT INSTALLER FIXTURE\n'.repeat(4000))
  writeFileSync(join(dist, app), 'INERT APPLICATION FIXTURE\n')
  const updateInfo = await buildBlockMap(executable, 'gzip', join(dist, companion))
  const event = {
    packager: { platform: Platform.WINDOWS, appInfo: { version }, config: { releaseInfo: {
      releaseNotes: 'Synthetic note about ' + github + '\n- url: ' + github
    } }, platformSpecificBuildOptions: {}, getResource: async () => null },
    target: { outDir: dist }, file: executable, safeArtifactName: github, updateInfo, arch: null
  }
  const tasks = await createUpdateInfoTasks(event, [options])
  assert.equal(tasks.length, 1)
  assert.equal(basename(tasks[0].file), 'latest.yml')
  const generated = { ...tasks[0].info, releaseDate: '2026-01-01T00:00:00.000Z' }
  assert.equal(generated.path, github)
  assert.equal(generated.files[0].url, github)
  resolveOnly(generated)
  const original = yaml(generated)
  writeFileSync(join(dist, 'latest.yml'), original)
  const bind = run(data, 'write-build-log', '--channel', 'release', '--arch', 'x64', '--bind-app')
  assert.equal(bind.status, 0, bind.stderr)
  const initial = run(data, 'validate-windows-update-manifest')
  assert.equal(initial.status, 1, initial.stderr)
  assert(initial.stderr.includes('no such artifact exists'))
  checks.push('locked GitHub metadata generation reproduces the original strict guard failure')

  const current = join(folder, 'successful')
  cpSync(data, current, { recursive: true })
  const target = name => join(current, 'dist', name)
  const frozen = [installer, companion, app, 'build-log.json'].map(name => sha(readFileSync(target(name))))
  const manifest = target('latest.yml')
  const backup = join(current, 'test-results', 'windows-update-manifest', 'originals', sha(original) + '.yaml')
  const generatedLocal = run(current, 'finalize-windows-update-manifest')
  assert.equal(generatedLocal.status, 0, generatedLocal.stderr)
  const expected = original.replace('files:\n  - url: ' + github, 'files:\n  - url: ' + installer)
    .replace('\npath: ' + github, '\npath: ' + installer)
  assert.equal(read(manifest), expected)
  assert.equal(read(backup), original)
  assert.deepEqual(JSON.parse(generatedLocal.stdout), { installer, github, before: sha(original), after: sha(expected), changed: true })
  const local = parseLatestYaml(read(manifest))
  resolveOnly(local)
  assert.equal(local.releaseNotes, generated.releaseNotes)
  assert.equal(local.sha512, generated.sha512)
  assert.equal(local.files[0].size, updateInfo.size)
  const gate = run(current, 'validate-windows-update-manifest')
  assert.equal(gate.status, 0, gate.stderr)
  assert.equal((await finalizeWindowsUpdateManifest(current)).changed, false)
  assert.equal(read(backup), original)
  assert.deepEqual(readdirSync(target('.')).sort(), [...files, 'win-unpacked', 'build-log.json'].sort())
  assert.deepEqual([installer, companion, app, 'build-log.json'].map(name => sha(readFileSync(target(name)))), frozen)
  checks.push('local names and release registration agree, GitHub resolves both names, installer and sidecar stay unchanged')

  const mixed = join(folder, 'crlf-with-preview')
  cpSync(data, mixed, { recursive: true })
  const mixedPath = name => join(mixed, 'dist', name)
  const [preview] = releasePlatformArtifactNames(version, 'windows-preview-x64')
  writeFileSync(mixedPath(preview), 'inert preview')
  writeFileSync(mixedPath(preview + '.blockmap'), 'inert preview map')
  writeFileSync(mixedPath('latest.yml'), original.replaceAll('\n', '\r\n'))
  assert.equal((await finalizeWindowsUpdateManifest(mixed)).changed, true)
  assert.equal(read(mixedPath('latest.yml')), expected.replaceAll('\n', '\r\n'))
  assert.equal(read(mixedPath(preview)), 'inert preview')
  assert.equal(read(mixedPath(preview + '.blockmap')), 'inert preview map')
  checks.push('preserves CRLF and multiline release notes, ignores preview-only artifacts')

  const negative = []
  async function reject(name, mutate) {
    const dir = join(folder, 'refusal-' + negative.length)
    cpSync(data, dir, { recursive: true })
    const path = file => join(dir, 'dist', file)
    const latest = path('latest.yml')
    mutate({ dir, path, latest, log: path('build-log.json') })
    const before = readFileSync(latest)
    await assert.rejects(finalizeWindowsUpdateManifest(dir), undefined, name)
    assert.deepEqual(readFileSync(latest), before, name)
    assert(!readdirSync(path('.')).some(file => file.startsWith('.latest-')))
    negative.push(name)
  }
  for (const [name, change] of [
    ['version mismatch', doc => { doc.version = version + '-preview' }],
    ['missing root hash', doc => { delete doc.sha512 }],
    ['wrong file hash', doc => { doc.files[0].sha512 = 'incorrect' }],
    ['wrong file size', doc => { doc.files[0].size++ }],
    ['multiple URLs', doc => { doc.files.push({ ...doc.files[0] }) }],
    ['mixed local and GitHub names', doc => { doc.files[0].url = installer }],
    ['unrelated file', doc => { doc.files[0].url = doc.path = 'different.exe' }],
    ['relative path', doc => { doc.files[0].url = doc.path = '../' + github }],
    ['web installer', doc => { doc.packages = { x64: {} } }]
  ]) await reject(name, ({ latest }) => {
    const doc = structuredClone(generated)
    change(doc)
    writeFileSync(latest, yaml(doc))
  })
  await reject('wrong namespace', ({ dir }) => {
    const replacement = structuredClone(pkg)
    replacement.build.publish = [{ provider: 'generic', url: 'https://example.invalid/' }]
    writeFileSync(join(dir, 'package.json'), JSON.stringify(replacement))
  })
  await reject('platform provider override', ({ dir }) => {
    const replacement = structuredClone(pkg)
    replacement.build.win.publish = []
    writeFileSync(join(dir, 'package.json'), JSON.stringify(replacement))
  })
  await reject('missing registration', ({ log }) => unlinkSync(log))
  await reject('ambiguous registration', ({ log }) => {
    const [entry] = JSON.parse(read(log))
    writeFileSync(log, JSON.stringify([entry, entry]))
  })
  await reject('unbound application', ({ log }) => {
    const [entry] = JSON.parse(read(log))
    delete entry.app
    writeFileSync(log, JSON.stringify([entry]))
  })
  await reject('missing blockmap', ({ path }) => unlinkSync(path(companion)))
  await reject('unrelated blockmap', ({ path }) => writeFileSync(path(companion), 'not the installer map'))
  await reject('same-size damaged blockmap', ({ path }) => {
    const bytes = readFileSync(path(companion))
    bytes[bytes.length - 1] ^= 1
    writeFileSync(path(companion), bytes)
  })
  await reject('altered app', ({ path }) => writeFileSync(path(app), 'different application'))
  await reject('altered installer', ({ path }) => writeFileSync(path(installer), 'different installer'))
  await reject('ambiguous installer', ({ path }) => copyFileSync(path(installer), path(github)))
  await reject('ambiguous blockmap', ({ path }) => copyFileSync(path(companion), path(github + '.blockmap')))
  await reject('hard-linked manifest', ({ dir, latest }) => linkSync(latest, join(dir, 'linked')))
  await reject('duplicate YAML field', ({ latest }) => writeFileSync(latest, original + '\npath: ' + github))
  await reject('unexpected builder YAML layout', ({ latest }) => writeFileSync(latest, JSON.stringify(generated)))
  await reject('original archive conflict', ({ dir }) => {
    const folder = join(dir, 'test-results', 'windows-update-manifest', 'originals')
    mkdirSync(folder)
    writeFileSync(join(folder, sha(original) + '.yaml'), 'unrelated content')
  })
  await reject('linked original archive', ({ dir }) => {
    const folder = join(dir, 'test-results', 'windows-update-manifest', 'originals')
    mkdirSync(folder)
    writeFileSync(join(dir, 'copy'), original)
    linkSync(join(dir, 'copy'), join(folder, sha(original) + '.yaml'))
  })

  const raced = join(folder, 'concurrent')
  cpSync(data, raced, { recursive: true })
  const action = finalizeWindowsUpdateManifest(raced)
  const changed = join(raced, 'dist', 'latest.yml')
  writeFileSync(changed, 'independent generation')
  await assert.rejects(action, /changed during manifest generation/)
  assert.equal(read(changed), 'independent generation')
  negative.push('concurrent manifest generation')
  assert.equal(read(join(dist, 'latest.yml')), original)
  assert(!existsSync(join(dist, github)))
  console.log(JSON.stringify({
    suite: 'r404-windows-update-manifest', synthetic: true, releaseClaim: false,
    installer, github, before: initial.status, after: gate.status, checks, negative
  }, null, 2))
}

try { await exercise() } finally {
  if (dirname(folder) === tmp && basename(folder).startsWith('eg-update-fixtures-')) rmSync(folder, { recursive: true, force: true })
}
