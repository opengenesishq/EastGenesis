#!/usr/bin/env node
// Called only between the local --publish never build registration and the
// independent release gates. Never choose a file by a loose filename match.
import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
  artifactIdentity, buildDigest, compareBuilds, installerFor, parseLatestYaml,
  readBuildLog, UNPACKED_WINDOWS_APP
} from './lib/update-manifest-common.mjs'
import { releasePlatformArtifactNames } from './lib/release-platform-matrix.mjs'

const require = createRequire(import.meta.url)
const script = fileURLToPath(import.meta.url)
const sha256 = data => createHash('sha256').update(data).digest('hex')

function regular(file) {
  const stat = lstatSync(file, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n || stat.size <= 0n) throw new Error('expected a nonempty file without links: ' + file)
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs]
}

function directory(dir, create = false) {
  if (create) {
    try { mkdirSync(dir, { mode: 0o700 }) } catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  if (!lstatSync(dir).isDirectory()) throw new Error('unexpected or linked directory: ' + dir)
  return dir
}

function registeredPair(logPath, version, installer) {
  const log = readBuildLog(logPath)
  if (!log.present || log.corrupt || compareBuilds(log.records, []).conflicts.length) {
    throw new Error('missing, invalid or conflicting build log')
  }
  const rows = log.records.filter(r => r.channel === 'release' && r.platform === 'win' &&
    r.arch === 'x64' && r.artifactType === 'installer' && r.version === version)
  const row = rows[0]
  if (rows.length !== 1 || row.artifact !== installer || row.app?.artifact !== UNPACKED_WINDOWS_APP ||
      row.sha512 === row.app.sha512) throw new Error('expected one current release pair registered with --bind-app')
  return row
}

// electron-builder names the GitHub asset with hyphens. The NSIS installer,
// build record, sidecar and signing gate all use the exact local spaced name.
// Change only those two YAML scalars, retaining e.g. release notes byte-for-byte.
function localManifest(raw, record, github) {
  const source = raw.toString('utf8')
  if (!Buffer.from(source).equals(raw)) throw new Error('invalid update manifest encoding')
  const doc = parseLatestYaml(source)
  const entry = doc.files?.[0]
  if (doc.version !== record.version || doc.sha512 !== record.sha512 || !Array.isArray(doc.files) ||
      doc.files.length !== 1 || entry?.size !== record.size || entry.sha512 !== record.sha512 ||
      doc.path !== entry.url || doc.packages != null || entry.packageInfo != null) {
    throw new Error('manifest does not identify the registered NSIS installer')
  }
  if (doc.path === record.artifact) return raw
  if (doc.path !== github) throw new Error('unexpected installer name in latest.yml')
  const changed = source.replace(/^(path: |files:\r?\n  - url: )([^\r\n]+)$/gm,
    (line, prefix, name) => name === github ? prefix + record.artifact : line)
  const expected = { ...doc, path: record.artifact, files: [{ ...entry, url: record.artifact }] }
  if (!isDeepStrictEqual(parseLatestYaml(changed), expected)) throw new Error('unexpected builder YAML layout')
  return Buffer.from(changed)
}

// Recompute the external blockmap with the same locked helper used by NSIS.
// Always specify a separate output path: the helper's no-path mode appends to
// the input. The signed installer and original sidecar are read-only inputs.
async function verifyPayload(installer, sidecar, record, evidence) {
  const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap')
  const work = mkdtempSync(join(evidence, 'check-'))
  const output = join(work, 'recomputed.blockmap')
  try {
    const actual = await buildBlockMap(installer, 'gzip', output)
    if (actual.size !== record.size || actual.sha512 !== record.sha512) throw new Error('registered installer changed')
    if (lstatSync(output).size !== lstatSync(sidecar).size || !readFileSync(output).equals(readFileSync(sidecar))) {
      throw new Error('blockmap does not match the registered installer')
    }
  } finally {
    try { unlinkSync(output) } catch (error) { if (error.code !== 'ENOENT') throw error }
    rmdirSync(work)
  }
}

function preserveOriginal(evidence, raw) {
  const backup = join(directory(join(evidence, 'originals'), true), sha256(raw) + '.yaml')
  try { writeFileSync(backup, raw, { flag: 'wx', mode: 0o600, flush: true }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  regular(backup)
  if (!readFileSync(backup).equals(raw)) throw new Error('could not preserve the original manifest')
}

export async function finalizeWindowsUpdateManifest(root) {
  const { version, build } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  if (!/^\d+\.\d+\.\d+$/.test(version) || build?.productName !== 'EastGenesis' ||
      !Array.isArray(build.publish) || build.publish.length !== 1 || build.publish[0]?.provider !== 'github' ||
      build.win?.publish !== undefined || build.nsis?.publish !== undefined) {
    throw new Error('expected the project Windows GitHub release configuration')
  }
  const dist = join(root, 'dist')
  const installer = installerFor(version)
  const github = installer.replaceAll(' ', '-')
  const expected = releasePlatformArtifactNames(version, 'windows-x64')
  if (!isDeepStrictEqual(expected, [installer, installer + '.blockmap', 'latest.yml'])) throw new Error('release name disagreement')
  function inputs() {
    directory(dist)
    directory(join(dist, 'win-unpacked'))
    const names = readdirSync(dist).filter(name => /\.exe(?:\.blockmap)?$/i.test(name) &&
      artifactIdentity(name.replace(/\.blockmap$/i, '')).channel === 'release')
    if (names.length !== 2 || !names.includes(installer) || !names.includes(installer + '.blockmap')) {
      throw new Error('expected exactly one current release installer and matching blockmap')
    }
    return [...expected, 'build-log.json', UNPACKED_WINDOWS_APP].map(name => regular(join(dist, name)))
  }
  const before = inputs()
  const record = registeredPair(join(dist, 'build-log.json'), version, installer)
  const latest = join(dist, 'latest.yml')
  const raw = readFileSync(latest)
  const local = localManifest(raw, record, github)
  const app = buildDigest(join(dist, UNPACKED_WINDOWS_APP))
  if (app.size !== record.app.size || app.sha512 !== record.app.sha512) throw new Error('registered application changed')
  const results = directory(join(root, 'test-results'), true)
  const evidence = directory(join(results, 'windows-update-manifest'), true)
  await verifyPayload(join(dist, installer), join(dist, installer + '.blockmap'), record, evidence)
  const status = { installer, github, before: sha256(raw), after: sha256(local), changed: !raw.equals(local) }
  const verifyOriginal = () => {
    if (!isDeepStrictEqual(inputs(), before) || !readFileSync(latest).equals(raw)) {
      throw new Error('release inputs changed during manifest generation')
    }
  }
  verifyOriginal()
  if (!status.changed) return status
  preserveOriginal(evidence, raw)
  const staged = join(dist, '.latest-' + randomUUID() + '.tmp')
  try {
    writeFileSync(staged, local, { flag: 'wx', mode: 0o600, flush: true })
    regular(staged)
    if (!readFileSync(staged).equals(local)) throw new Error('staged manifest changed')
    verifyOriginal()
    renameSync(staged, latest)
  } catch (error) {
    if (error.code !== 'EEXIST') {
      try { unlinkSync(staged) } catch (cleanup) { if (cleanup.code !== 'ENOENT') console.warn('Inspect the staging file before retrying.') }
    }
    throw error
  }
  return status
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try {
    if (process.argv.length !== 2) throw new Error('this step only accepts the current project release directory')
    console.log(JSON.stringify(await finalizeWindowsUpdateManifest(resolve(dirname(script), '..'))))
  } catch (error) {
    console.error('Windows update metadata generation blocked: ' + error.message)
    process.exitCode = 1
  }
}
