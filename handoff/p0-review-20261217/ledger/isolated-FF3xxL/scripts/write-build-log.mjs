#!/usr/bin/env node
/**
 * P0-04: record every Windows build so the release gate can detect when the same
 * channel + version is overwritten by a different artifact.
 *
 * By default the log records ALL produced installers, each tagged with its own
 * channel (preview vs release, inferred from the artifact name). --channel narrows
 * the run to a single channel. The log preserves every prior build: each
 * invocation rewrites the file with all previously recorded builds plus the new
 * ones. Records that are byte-identical to an existing entry (same channel,
 * version, artifact and sha512) are not duplicated, so re-running after a no-op
 * rebuild does not fabricate a false overwrite.
 *
 * The historical log is the source of truth the uniqueness gate compares against;
 * a build for the same channel + version with a DIFFERENT sha512 is the exact
 * signature of a shipped version being silently replaced (the cover-upgrade risk).
 *
 * Usage:
 *   node scripts/write-build-log.mjs [--channel release|preview] [--arch x64] [--dir dist]
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join, resolve, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readBuildLog } from './lib/update-manifest-common.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : def
}
const distDir = resolve(root, arg('dir', 'dist'))
const channelFilter = arg('channel', '')
const arch = arg('arch', process.platform === 'win32' ? 'x64' : process.arch)

function readJson(filePath) {
  try { return JSON.parse(readFileSync(filePath, 'utf8')) } catch { return null }
}
function sha512Base64File(filePath) {
  return createHash('sha512').update(readFileSync(filePath)).digest('base64')
}
function inferChannel(name) {
  return /unsigned-preview/i.test(name) ? 'preview' : 'release'
}
// Derive the shipped version from the artifact name with the same token the
// uniqueness guard uses, so an older installer still sitting in dist keeps its
// own version instead of being relabeled with the current package version.
const VERSION_TOKEN = /\D*v?(\d+\.\d+\.\d+)/i
function inferVersion(name) {
  const match = name.match(VERSION_TOKEN)
  return match ? match[1] : null
}
function collectArtifacts() {
  if (!existsSync(distDir)) return []
  return readdirSync(distDir)
    .filter((name) => /\.exe$/i.test(name))
    .filter((name) => (channelFilter ? inferChannel(name) === channelFilter : true))
    .map((name) => join(distDir, name))
}

const packageJson = readJson(join(root, 'package.json'))
if (!packageJson || !packageJson.version) throw new Error('cannot read package.json version')
const version = packageJson.version

const records = collectArtifacts().map((artifact) => {
  const name = basename(artifact)
  const channel = inferChannel(name)
  const version = inferVersion(name) ?? packageJson.version
  return {
    channel,
    version,
    arch,
    artifact: name,
    size: statSync(artifact).size,
    sha512: sha512Base64File(artifact),
    buildId: `${channel}-${version}-${arch}-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    timestamp: new Date().toISOString()
  }
})

const logPath = join(distDir, 'build-log.json')
const log = readBuildLog(logPath)
if (log.present && log.corrupt) {
  console.error(`P0-04 FAILED: build-log ${logPath} is present but not a readable JSON array; refusing to overwrite historical build records.`)
  process.exit(1)
}
const history = log.records
const seenKeys = new Set(history.map((r) => `${r.channel}|${r.version}|${r.artifact}|${r.sha512}`))
let appended = 0
for (const record of records) {
  const key = `${record.channel}|${record.version}|${record.artifact}|${record.sha512}`
  if (seenKeys.has(key)) continue // identical rebuild: do not fabricate an overwrite
  history.push(record)
  appended++
}
mkdirSync(distDir, { recursive: true })
writeFileSync(logPath, `${JSON.stringify(history, null, 2)}\n`)

const outDir = join(root, 'test-results', 'build-uniqueness')
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'latest.json'), JSON.stringify({
  schemaVersion: 1,
  kind: 'eastgenesis.build-log-report',
  arch,
  version,
  recordCount: history.length,
  appended
}, null, 2))

console.log(`P0-04 build log: ${history.length} build(s) recorded (${appended} new).`)
if (records.length === 0) {
  console.error(`[WARN] no .exe artifact found in ${distDir}; nothing recorded.`)
}
