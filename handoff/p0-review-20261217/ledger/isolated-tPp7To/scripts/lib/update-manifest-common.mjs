/**
 * Shared helpers for the Windows update-manifest and build-uniqueness guards.
 * Pure and dependency-light (only node:crypto, node:fs, node:path, js-yaml) so
 * the guards can run in CI without electron or the app runtime.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'

/** Base64 SHA-512 digest of a file (the encoding electron-builder writes to
 *  latest.yml `sha512` fields). */
export function sha512Base64File(filePath) {
  return createHash('sha512').update(readFileSync(filePath)).digest('base64')
}

/** SHA-256 digest (hex) of a file, used to tell two same-version artifacts
 *  apart regardless of filename. */
export function sha256Hex(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

/** Byte length of a file. */
export function fileSize(filePath) {
  return statSync(filePath).size
}

/** Parse a latest.yml-style update manifest into a structured object. Throws
 *  on malformed YAML so callers can surface a clear guard failure. */
export function parseLatestYaml(text) {
  const doc = yaml.load(text)
  if (!doc || typeof doc !== 'object') {
    throw new Error('update manifest is empty or not a mapping')
  }
  return doc
}

/** Compute the size (bytes) and base64 SHA-512 of a manifest file entry. */
export function entryDigest(absPath) {
  return { size: fileSize(absPath), sha512: sha512Base64File(absPath) }
}

/**
 * Verify one manifest entry against the real artifact on disk. Returns an
 * object with a boolean `ok` and per-field diagnostics.
 */
export function verifyManifestEntry({ url, size, sha512 }, absPath) {
  const diag = { url, present: false, sizeOk: false, sha512Ok: false, reportedSize: size, actualSize: null, reportedSha512: sha512 }
  if (!absPath || !existsSync(absPath)) {
    diag.reason = 'file missing'
    return diag
  }
  const actual = entryDigest(absPath)
  diag.present = true
  diag.actualSize = actual.size
  diag.actualSha512 = actual.sha512
  diag.sizeOk = size != null && actual.size === Number(size)
  diag.sha512Ok = sha512 != null && String(sha512).trim() === actual.sha512
  if (!diag.sizeOk) diag.sizeMismatch = { reported: size, actual: actual.size }
  if (!diag.sha512Ok) diag.sha512Mismatch = { reported: sha512, actual: actual.sha512 }
  diag.ok = diag.present && diag.sizeOk && diag.sha512Ok
  return diag
}

/**
 * Read the append-only build-log as a JSON array. Distinguishes a missing file
 * (first init, start fresh) from a corrupt/unreadable one: silently overwriting
 * a present-but-corrupt log would lose the historical build records the gate
 * compares against, so corruption is reported rather than dropped. Returns
 * { present, corrupt, records }.
 */
export function readBuildLog(logPath) {
  if (!existsSync(logPath)) return { present: false, corrupt: false, records: [] }
  let parsed
  try { parsed = JSON.parse(readFileSync(logPath, 'utf8')) } catch { return { present: true, corrupt: true, records: [] } }
  if (!Array.isArray(parsed)) return { present: true, corrupt: true, records: [] }
  return { present: true, corrupt: false, records: parsed }
}

/** Find every shippable distribution artifact for a platform inside a dist
 *  directory. Returns absolute paths only. */
export function findDistributionArtifacts(distDir, platform) {
  const results = []
  if (!existsSync(distDir)) return results
  for (const entry of readdirSync(distDir, { withFileTypes: true })) {
    const abs = path.join(distDir, entry.name)
    if (entry.isDirectory()) {
      if (platform === 'mac' && entry.name === 'EastGenesis.app') results.push(abs)
      continue
    }
    if (platform === 'win' && /\.exe$/.test(entry.name)) results.push(abs)
    if (platform === 'mac' && /\.(dmg|zip)$/.test(entry.name)) results.push(abs)
  }
  return results
}

/**
 * Detect the "same version maps to multiple different builds" problem: two or
 * more distinct artifacts whose names embed the same version but whose bytes
 * differ. Returns { collisions: [{ version, artifacts: [{name, sha256, size}] }] }.
 */
export function findVersionCollisions(artifactPaths) {
  const versionToken = /\D*v?(\d+\.\d+\.\d+)/i
  const channelOf = (name) => (/[-_]unsigned[-_]preview|[-_]preview/i.test(name) ? 'preview' : 'release')
  // channel -> version -> Set(sha256). Preview and release are separate
  // channels (distinct artifact names); a collision is 2+ distinct byte sets
  // for one version WITHIN a channel (the real same-version/multiple-builds
  // defect), while preview-vs-release coexistence is by design.
  const byChannelVersion = new Map()
  for (const abs of artifactPaths) {
    const name = path.basename(abs)
    const match = name.match(versionToken)
    if (!match) continue
    const channel = channelOf(name)
    const version = match[1]
    const key = `${channel}|${version}`
    if (!byChannelVersion.has(key)) byChannelVersion.set(key, new Set())
    byChannelVersion.get(key).add(sha256Hex(abs))
  }
  const collisions = []
  for (const [key, digests] of byChannelVersion) {
    if (digests.size > 1) {
      const [channel, version] = key.split('|')
      collisions.push({
        channel,
        version,
        artifacts: artifactPaths
          .filter((abs) => path.basename(abs).match(versionToken)?.[1] === version && channelOf(path.basename(abs)) === channel)
          .map((abs) => ({ name: path.basename(abs), sha256: sha256Hex(abs), size: fileSize(abs) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      })
    }
  }
  // Identical basenames with differing bytes = corrupted / stale overlap.
  const byName = new Map()
  for (const abs of artifactPaths) {
    const name = path.basename(abs)
    if (!byName.has(name)) byName.set(name, new Set())
    byName.get(name).add(sha256Hex(abs))
  }
  const corrupted = []
  for (const [name, digests] of byName) if (digests.size > 1) corrupted.push({ name, count: digests.size })
  return { collisions, corrupted }
}
