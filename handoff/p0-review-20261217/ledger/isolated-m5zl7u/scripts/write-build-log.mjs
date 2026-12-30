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

const records = collectArtifacts().map((artifact) => ({
  channel: inferChannel(basename(artifact)),
  version,
  arch,
  artifact: basename(artifact),
  size: statSync(artifact).size,
  sha512: sha512Base64File(artifact),
  buildId: `${inferChannel(basename(artifact))}-${version}-${arch}-${new Date().toISOString().replace(/[:.]/g, '-')}`,
  timestamp: new Date().toISOString()
}))

const logPath = join(distDir, 'build-log.json')
const history = Array.isArray(readJson(logPath)) ? readJson(logPath) : []
const seenKeys = new Set(history.map((r) => `${r.channel}|${r.version}|${r.artifact}|${r.sha512}`))
for (const record of records) {
  const key = `${record.channel}|${record.version}|${record.artifact}|${record.sha512}`
  if (seenKeys.has(key)) continue // identical rebuild: do not fabricate an overwrite
  history.push(record)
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
  appended: records.length
}, null, 2))

console.log(`P0-04 build log: ${history.length} build(s) recorded (${records.length} new).`)
if (records.length === 0) {
  console.error(`[WARN] no .exe artifact found in ${distDir}; nothing recorded.`)
}
