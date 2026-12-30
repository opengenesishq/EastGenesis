/**
 * Shared helpers for the Windows update-manifest and build-uniqueness guards.
 * Pure and dependency-light (only node:crypto, node:fs, node:path, js-yaml) so
 * the guards can run in CI without electron or the app runtime.
 */
import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, statSync, readdirSync } from 'node:fs'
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

/** A package name is display metadata, never part of the build identity. */
const FORMATS = { '.exe': ['win', 'installer'], '.dmg': ['mac', 'dmg'], '.zip': ['mac', 'zip'] }
const ARCHES = { win: ['x64', 'arm64', 'ia32'], mac: ['x64', 'arm64', 'universal'] }
const VERSIONS = /(?:^|[ _-])v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))(?=$|[ _+-])/gi
const NAMED_ARCH = /(?:^|[ _.-])(x64|arm64|ia32|universal)(?=$|[ _.-])/gi
const previewToken = /(?:^|[ _.-])(?:unsigned[ _.-])?preview(?=$|[ _.-])/i
const plainString = value => typeof value === 'string' && value.length > 0 && value === value.trim() && !/[\u0000-\u001f]/.test(value)
const isSize = value => Number.isSafeInteger(value) && value > 0
const isDigest = value => typeof value === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(value) &&
  Buffer.from(value, 'base64').toString('base64') === value

export function artifactIdentity(name, fallbackArch = 'x64') {
  if (!plainString(name) || /[/\\:]/.test(name)) throw new Error('artifact must be a single filename')
  const ext = path.extname(name).toLowerCase(), stem = name.slice(0, -ext.length)
  const format = FORMATS[ext]
  if (!format) throw new Error(`unsupported build artifact ${name}`)
  const [platform, artifactType] = format
  const versions = [...stem.matchAll(VERSIONS)]
  const arches = [...stem.matchAll(NAMED_ARCH)]
  if (versions.length !== 1 || arches.length > 1) throw new Error(`missing or ambiguous version or architecture in ${name}`)
  const arch = arches[0]?.[1].toLowerCase() ?? fallbackArch
  if (!ARCHES[platform].includes(arch)) throw new Error(`unsupported ${platform} architecture for ${name}`)
  return { channel: previewToken.test(stem) ? 'preview' : 'release', platform, arch, version: versions[0][1], artifactType }
}

export function buildKey(record) {
  return [record.channel, record.platform, record.arch, record.version, record.artifactType].join(':')
}

export const UNPACKED_WINDOWS_APP = 'win-unpacked/EastGenesis.exe'
export function installerFor(version) { return `EastGenesis Setup ${version}.exe` }

// V1 is the original eight-field installer record. Its platform and type can
// only be recovered for the known .exe format. Preserve its bytes on a no-op.
const legacyFields = ['channel', 'version', 'arch', 'artifact', 'size', 'sha512', 'buildId', 'timestamp']
const currentFields = [...legacyFields, 'schemaVersion', 'platform', 'artifactType', 'app']
export function parseBuildRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('expected an object')
  const legacy = !Object.hasOwn(record, 'schemaVersion') || record.schemaVersion === 1
  const keys = legacy ? [...legacyFields, 'schemaVersion'] : currentFields
  if ((!legacy && record.schemaVersion !== 2) || Object.keys(record).some(k => !keys.includes(k))) throw new Error('unsupported record format')
  if (!isDigest(record.sha512) || !isSize(record.size) || !plainString(record.buildId) || !plainString(record.timestamp) ||
      !Number.isFinite(Date.parse(record.timestamp)) || new Date(record.timestamp).toISOString() !== record.timestamp) {
    throw new Error('expected a positive file size, canonical SHA-512, build ID and ISO timestamp')
  }
  const identity = artifactIdentity(record.artifact, record.arch)
  if (legacy && identity.platform !== 'win') throw new Error('unknown legacy platform')
  const compare = legacy ? ['channel', 'version', 'arch'] : Object.keys(identity)
  if (compare.some(k => record[k] !== identity[k])) throw new Error('build identity does not match the artifact')
  if (Object.hasOwn(record, 'app')) {
    const app = record.app
    if (identity.channel !== 'release' || identity.arch !== 'x64' || record.artifact !== installerFor(record.version) ||
      !app || app.artifact !== UNPACKED_WINDOWS_APP || !isSize(app.size) || !isDigest(app.sha512) ||
      Object.keys(app).some(k => !['artifact', 'size', 'sha512'].includes(k))) throw new Error('invalid unpacked application binding')
  }
  return { ...record, ...identity }
}

export function readBuildLog(logPath) {
  let parsed
  try {
    const stat = lstatSync(logPath, { throwIfNoEntry: false })
    if (!stat) return { present: false, corrupt: false, records: [], raw: [] }
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('expected a regular build log without aliases')
    parsed = JSON.parse(readFileSync(logPath, 'utf8'))
    if (!Array.isArray(parsed)) throw new Error('expected a JSON array')
    const records = parsed.map((row, i) => {
      try { return parseBuildRecord(row) } catch (error) { throw new Error(`record ${i + 1}: ${error.message}`) }
    })
    return { present: true, corrupt: false, records, raw: parsed }
  } catch (error) {
    return { present: true, corrupt: true, records: [], reason: `${error.message}. Preserve the log and migrate or repair it before retrying.` }
  }
}

export function findDistributionArtifacts(distDir, platform) {
  if (!Object.hasOwn(ARCHES, platform)) throw new Error(`unsupported platform ${platform}`)
  if (!existsSync(distDir)) return []
  return readdirSync(distDir, { withFileTypes: true })
    .filter(entry => FORMATS[path.extname(entry.name).toLowerCase()]?.[0] === platform)
    .map(entry => {
      if (!entry.isFile()) throw new Error(`expected a regular artifact: ${entry.name}`)
      return path.join(distDir, entry.name)
    })
}

// Compute both digests from the same bytes. Avoid buffering several full
// installers when release and preview output coexist in a directory.
export function buildDigest(file, includeSha256 = false) {
  const before = lstatSync(file, { bigint: true })
  if (!before.isFile() || before.size === 0n) throw new Error(`expected a nonempty file: ${path.basename(file)}`)
  const handle = openSync(file, 'r')
  const sha512 = createHash('sha512'), sha256 = includeSha256 ? createHash('sha256') : undefined
  let size = 0
  try {
    const bytes = Buffer.allocUnsafe(256 * 1024)
    for (;;) {
      const length = readSync(handle, bytes, 0, bytes.length, null)
      if (!length) break
      size += length
      const chunk = bytes.subarray(0, length)
      sha512.update(chunk)
      sha256?.update(chunk)
    }
  } finally { closeSync(handle) }
  const after = lstatSync(file, { bigint: true })
  if (before.size !== BigInt(size) || ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].some(k => before[k] !== after[k])) {
    throw new Error(`artifact changed while reading: ${path.basename(file)}`)
  }
  return { size, sha512: sha512.digest('base64'), ...(sha256 && { sha256: sha256.digest('hex') }) }
}

export function inspectBuildArtifact(file, fallbackArch, includeSha256) {
  const artifact = path.basename(file)
  return { artifact, ...artifactIdentity(artifact, fallbackArch), ...buildDigest(file, includeSha256) }
}

// Shared by registration, validation and signed-pair selection. Different
// filenames can denote the same logical build, but the bytes must agree.
export function compareBuilds(history, current) {
  const seen = new Map(), conflicts = new Map(), additions = []
  function inspect(item, append) {
    const key = buildKey(item), previous = seen.get(key)
    if (!previous) {
      seen.set(key, item)
      if (append) additions.push(item)
      return
    }
    if (previous.sha512 !== item.sha512 || previous.size !== item.size ||
        item.app && previous.app && (previous.app.sha512 !== item.app.sha512 || previous.app.size !== item.app.size)) {
      conflicts.set(key, { key, previous: previous.artifact, artifact: item.artifact })
    }
    if (item.app && !previous.app) {
      if (append) throw new Error(`${key} already registered without an app binding. Preserve history and use a new build version.`)
      seen.set(key, item)
    }
  }
  for (const item of history) inspect(item, false)
  for (const item of current) inspect(item, true)
  return { additions, conflicts: [...conflicts.values()] }
}

export function findVersionCollisions(artifactPaths, inspected = artifactPaths.map(file => inspectBuildArtifact(file, 'x64', true))) {
  const byKey = new Map(), byName = new Map()
  for (const row of inspected) {
    const key = buildKey(row)
    if (!byKey.has(key)) byKey.set(key, [])
    byKey.get(key).push(row)
    if (!byName.has(row.artifact)) byName.set(row.artifact, new Set())
    byName.get(row.artifact).add(row.sha512)
  }
  const collisions = []
  for (const [key, rows] of byKey) if (new Set(rows.map(row => row.sha512)).size > 1) {
    const { channel, version, platform, arch, artifactType } = rows[0]
    const artifacts = rows.map(({ artifact: name, sha256, size }) => ({ name, sha256, size }))
    collisions.push({ key, channel, version, platform, arch, artifactType, artifacts })
  }
  const corrupted = []
  for (const [name, digests] of byName) if (digests.size > 1) corrupted.push({ name, count: digests.size })
  return { collisions, corrupted }
}
