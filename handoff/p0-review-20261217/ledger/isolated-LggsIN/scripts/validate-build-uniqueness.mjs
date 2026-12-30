#!/usr/bin/env node
/**
 * P0-04 guard: within a build CHANNEL, ensure a single version maps to exactly
 * one build. Preview and release are separate channels (distinct artifact
 * names by design), so coexistence is fine; the defect is 2+ distinct byte sets
 * for one version WITHIN the same channel, or an identical basename appearing
 * with differing bytes (corruption/stale overlap). This catches the
 * "same version / multiple builds" ambiguity that breaks update attribution.
 *
 * Usage:
 *   node scripts/validate-build-uniqueness.mjs [--dist dist] [--platform win|mac|all]
 * Exit code 0 = no collisions, non-zero = a channel/version maps to multiple builds.
 */
import { dirname, join, resolve, basename } from 'node:path'
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { findDistributionArtifacts, findVersionCollisions, fileSize, sha256Hex, sha512Base64File, readBuildLog } from './lib/update-manifest-common.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : def
}
const distDir = resolve(arg('dist', 'dist'))
const platform = arg('platform', 'all')
// A release gate must fail when build output is absent; --optional relaxes this
// for ad-hoc diagnostics only. Default is strict (missing = failure).
const optional = process.argv.includes('--optional')

if (!existsSync(distDir)) {
  if (optional) {
    console.error(`P0-04 dist ${distDir} missing (skipped via --optional).`)
    process.exit(0)
  }
  console.error(`P0-04 FAILED: dist ${distDir} missing; cannot verify build uniqueness without build output.`)
  process.exit(1)
}

const targets = platform === 'all' ? ['win', 'mac'] : [platform]
let artifactPaths = []
for (const t of targets) artifactPaths = artifactPaths.concat(findDistributionArtifacts(distDir, t))

if (artifactPaths.length === 0) {
  if (optional) {
    console.error(`P0-04 no ${platform} distribution artifacts in ${distDir} (skipped via --optional).`)
    process.exit(0)
  }
  console.error(`P0-04 FAILED: no ${platform} distribution artifacts in ${distDir}; cannot verify build uniqueness.`)
  process.exit(1)
}

const { collisions, corrupted } = findVersionCollisions(artifactPaths)
const perArtifact = artifactPaths.map((abs) => ({
  name: basename(abs),
  channel: /[-_]unsigned[-_]preview|[-_]preview/i.test(basename(abs)) ? 'preview' : 'release',
  platform: /\.exe$/.test(abs) ? 'win' : /\.dmg$|\.zip$|\.app$/.test(abs) ? 'mac' : 'other',
  size: fileSize(abs),
  sha256: sha256Hex(abs)
}))

let anyCollision = false
for (const c of collisions) {
  anyCollision = true
  console.error(`P0-04 [${c.channel}] version ${c.version} maps to ${c.artifacts.length} different builds:`)
  for (const a of c.artifacts) {
    console.error(`  - ${a.name}  (${a.size} bytes, sha256 ${a.sha256.slice(0, 16)}…)`)
  }
}
for (const c of corrupted) {
  anyCollision = true
  console.error(`P0-04 corrupted artifact "${c.name}" appears with ${c.count} different byte sets:`)
}

// P0-04 historical overwrite detection: the append-only build log is the source
// of truth for the cover-upgrade risk. If the same channel + version is recorded
// with more than one distinct sha512, a previously built (shipped) version was
// silently replaced by a different one.
const logPath = join(distDir, 'build-log.json')
const log = readBuildLog(logPath)
if (log.present && log.corrupt) {
  console.error(`P0-04 FAILED: build-log ${logPath} is present but not a readable JSON array; refusing to verify build uniqueness against lost history.`)
  process.exit(1)
}
const history = log.records
const overwriteGroups = []
if (history.length > 0) {
  const byChannelVersion = new Map()
  for (const record of history) {
    if (!record || typeof record.version !== 'string' || !record.sha512 || typeof record.channel !== 'string') continue
    const key = `${record.channel}:${record.version}`
    if (!byChannelVersion.has(key)) byChannelVersion.set(key, new Set())
    byChannelVersion.get(key).add(record.sha512)
  }
  for (const [key, hashes] of byChannelVersion.entries()) {
    if (hashes.size > 1) overwriteGroups.push({ key, distinctBuilds: hashes.size })
  }
}
for (const g of overwriteGroups) {
  anyCollision = true
  console.error(`P0-04 overwrite detected: channel/version ${g.key} recorded with ${g.distinctBuilds} different builds in build-log.json — a prior version was replaced.`)
}

// Cross-check the files actually on disk against the append-only log. A name on
// disk that has no recorded sha512, or a different one, means the artifact was
// replaced out-of-band without a new record — a silent overwrite the log alone
// cannot detect once the re-record step is skipped.
const recordedByArtifact = new Map()
for (const record of history) {
  if (!record || typeof record.artifact !== 'string' || !record.sha512) continue
  if (!recordedByArtifact.has(record.artifact)) recordedByArtifact.set(record.artifact, new Set())
  recordedByArtifact.get(record.artifact).add(record.sha512)
}
for (const a of perArtifact) {
  const recorded = recordedByArtifact.get(a.name)
  if (recorded && !recorded.has(sha512Base64File(join(distDir, a.name)))) {
    anyCollision = true
    console.error(`P0-04 on-disk overwrite: ${a.name} (channel ${a.channel}) differs from its recorded sha512 in build-log.json — replaced out-of-band without a new record.`)
  }
}

const channelMap = new Map()
for (const a of perArtifact) {
  const key = `${a.channel}:${a.platform}`
  if (!channelMap.has(key)) channelMap.set(key, new Set())
  channelMap.get(key).add(`${a.name}:${a.size}`)
}
const summary = {
  platform, artifactCount: artifactPaths.length, collisions, corrupted,
  perArtifact,
  buildLogRecords: history.length,
  overwriteGroups,
  channels: [...channelMap.entries()].map(([k, v]) => [k, v.size])
}
try {
  const out = join(root, 'test-results', 'build-uniqueness')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'latest.json'), JSON.stringify(summary, null, 2), 'utf8')
} catch { /* evidence is best-effort */ }

if (anyCollision) {
  const overwriteMsg = overwriteGroups.length
    ? ` ${overwriteGroups.length} historical overwrite(s): ${overwriteGroups.map((g) => g.key).join(', ')}.`
    : ''
  console.error(`P0-04 FAILED: ${collisions.length} channel/version(s) map to multiple builds in dist (${corrupted.length} corrupted artifact(s));${overwriteMsg} Give each build within a channel a unique build number; preview and release already use distinct artifact names.`)
  process.exit(1)
}
console.log(`P0-04 OK: ${artifactPaths.length} artifact(s) across ${channelMap.size} channel(s), no channel/version maps to multiple builds.`)
