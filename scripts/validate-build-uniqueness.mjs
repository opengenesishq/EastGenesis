#!/usr/bin/env node
/**
 * Compare the files present in dist and every historical build using the same
 * identity and digest checks as write-build-log. --optional only relaxes
 * absence of build output for diagnostics. Invalid history always blocks.
 */
import { dirname, join, resolve } from 'node:path'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  buildDigest, buildKey, compareBuilds, findDistributionArtifacts, findVersionCollisions,
  inspectBuildArtifact, readBuildLog
} from './lib/update-manifest-common.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
function run() {
  const { values } = parseArgs({ options: {
    dist: { type: 'string', default: 'dist' }, platform: { type: 'string', default: 'all' },
    arch: { type: 'string', default: 'x64' }, optional: { type: 'boolean' }
  } })
  const { platform, arch, optional } = values
  if (!['arm64', 'x64', 'ia32', 'universal'].includes(arch)) throw new Error('invalid build architecture')
  const distDir = resolve(root, values.dist)
  if (existsSync(distDir) && !lstatSync(distDir).isDirectory()) throw new Error('invalid or linked distribution directory')
  const log = readBuildLog(join(distDir, 'build-log.json'))
  if (log.corrupt) throw new Error(`invalid build-log.json: ${log.reason}`)
  const artifactPaths = (platform === 'all' ? ['win', 'mac'] : [platform])
    .flatMap(value => findDistributionArtifacts(distDir, value))
  const perArtifact = artifactPaths.map(file => {
    const item = inspectBuildArtifact(file, arch, true)
    return { ...item, name: item.artifact }
  })
  const { collisions, corrupted } = findVersionCollisions(artifactPaths, perArtifact)
  const { conflicts } = compareBuilds(log.records, perArtifact)
  for (const collision of collisions) {
    console.error(`P0-04 ${collision.key} maps to ${collision.artifacts.length} different builds:`)
    for (const item of collision.artifacts) console.error(`  - ${item.name} (${item.size} bytes, sha256 ${item.sha256})`)
  }
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // Only the current Windows application is unpacked. Do not compare a new
  // executable to the historical manifest for an earlier installer version.
  for (const row of log.records) if (row.app && row.version === version && perArtifact.some(item => buildKey(item) === buildKey(row))) {
    const appFile = join(distDir, row.app.artifact)
    if (!lstatSync(dirname(appFile)).isDirectory()) throw new Error('missing or linked unpacked application directory')
    const digest = buildDigest(appFile)
    if (digest.sha512 !== row.app.sha512 || digest.size !== row.app.size) throw new Error('unpacked application differs from the registered build')
  }
  const channelMap = new Map()
  for (const item of perArtifact) {
    const key = `${item.channel}:${item.platform}`
    channelMap.set(key, (channelMap.get(key) ?? 0) + 1)
  }
  const summary = {
    platform, artifactCount: artifactPaths.length, collisions, corrupted, perArtifact,
    buildLogRecords: log.records.length, overwriteGroups: conflicts, channels: [...channelMap]
  }
  try {
    const out = join(root, 'test-results', 'build-uniqueness')
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'latest.json'), JSON.stringify(summary, null, 2), 'utf8')
  } catch { console.warn('Could not write the build uniqueness diagnostic report.') }
  if (conflicts.length || corrupted.length) throw new Error(`build identity conflict: ${conflicts.map(item => item.key).join(', ')}`)
  if (!artifactPaths.length) {
    if (!optional) throw new Error('no distribution artifacts to verify')
    console.warn('P0-04 no distribution artifacts, skipped via --optional.')
    return
  }
  console.log(`P0-04 OK: ${artifactPaths.length} artifact(s) across ${channelMap.size} channel(s), no build identity conflicts.`)
}

try { run() } catch (error) {
  console.error(`P0-04 FAILED: ${error.message}`)
  process.exitCode = 1
}
