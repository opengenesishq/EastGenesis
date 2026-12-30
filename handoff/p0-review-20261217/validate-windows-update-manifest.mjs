#!/usr/bin/env node
/**
 * P0-05 guard: verify dist/latest.yml against the ACTUAL installer artifacts on
 * disk. electron-builder's `github` publish writes latest.yml from the artifacts
 * it builds, but a rebuild, a split preview/release run, or a renamed artifact
 * can leave the manifest pointing at a name/size/sha512 that no longer matches
 * what is actually shipped. This guard reads the on-disk latest.yml and checks
 * every referenced file, plus the root `path`/`sha512`, so the update metadata
 * can never drift from the real installer.
 *
 * Usage:
 *   node scripts/validate-windows-update-manifest.mjs [--dist dist] [--latest dist/latest.yml]
 * Exit code 0 = manifest consistent, non-zero = drift detected.
 */
import { dirname, join, resolve } from 'node:path'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseLatestYaml, verifyManifestEntry } from '../../scripts/lib/update-manifest-common.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../..')

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : def
}
const distDir = resolve(arg('dist', 'dist'))
const latestPath = resolve(arg('latest', join(distDir, 'latest.yml')))
// A release gate must fail when update metadata is absent; --optional relaxes
// this for ad-hoc diagnostics only. Default is strict (missing = failure).
const optional = process.argv.includes('--optional')

function fail(message) {
  console.error(`P0-05 manifest drift: ${message}`)
  process.exitCode = 1
}

if (!existsSync(latestPath)) {
  if (optional) {
    console.error(`P0-05 no update manifest at ${latestPath} (skipped via --optional).`)
    process.exit(0)
  }
  console.error(`P0-05 FAILED: no update manifest at ${latestPath}; a release cannot ship without update metadata.`)
  process.exit(1)
}

let doc
try {
  doc = parseLatestYaml(readFileSync(latestPath, 'utf8'))
} catch (err) {
  console.error(`P0-05 cannot parse ${latestPath}: ${err.message}`)
  process.exit(1)
}

let anyDrift = false

// 1) Every file entry must exist on disk with matching size + sha512.
const files = Array.isArray(doc?.files) ? doc.files : []
if (files.length === 0) {
  fail('manifest declares no files')
  anyDrift = true
}
for (const file of files) {
  const url = file?.url
  if (!url) { fail('manifest file entry missing url'); anyDrift = true; continue }
  const abs = join(distDir, url)
  if (!existsSync(abs)) {
    fail(`manifest references "${url}" but no such artifact exists in dist`)
    anyDrift = true
    continue
  }
  const diag = verifyManifestEntry(file, abs)
  if (!diag.sizeOk) { fail(`"${url}" size ${diag.reportedSize} != actual ${diag.actualSize}`); anyDrift = true }
  if (!diag.sha512Ok) { fail(`"${url}" sha512 != actual (reported ${String(diag.reportedSha512).slice(0, 12)}…, actual ${String(diag.actualSha512 ?? '').slice(0, 12)}…)`); anyDrift = true }
  if (!diag.present) { fail(`"${url}" missing`); anyDrift = true }
}

// 2) The root `path` + `sha512` describe the primary installer; they must
//    match the first listed file so auto-updater download and manifest agree.
if (files.length > 0) {
  const primaryUrl = files[0].url
  const primaryAbs = join(distDir, primaryUrl)
  if (doc.path != null && doc.path !== primaryUrl) {
    fail(`manifest root path "${doc.path}" does not match first file "${primaryUrl}"`)
    anyDrift = true
  }
  if (doc.sha512 != null && files[0].sha512 != null && String(doc.sha512) !== String(files[0].sha512)) {
    fail(`manifest root sha512 does not match primary file sha512`)
    anyDrift = true
  }
}

// 3) Filename convention: the manifest filename must actually be present so a
//    hyphen/space/extension drift is caught, not just byte hashes.
for (const file of files) {
  if (file?.url && file.url.split('/').pop() && !existsSync(join(distDir, file.url.split('/').pop()))) {
    fail(`manifest filename "${file.url.split('/').pop()}" not found on disk`)
    anyDrift = true
  }
}

const summary = {
  manifest: latestPath,
  version: doc.version ?? null,
  filesChecked: files.length,
  consistent: !anyDrift
}
try {
  const outDir = join(root, 'test-results/p0-review-20261217', 'windows-update-manifest')
  mkdirSync(outDir, { recursive: true })
  writeFileSync(join(outDir, 'latest.json'), JSON.stringify(summary, null, 2), 'utf8')
} catch { /* evidence is best-effort */ }

if (anyDrift) {
  console.error('P0-05 FAILED: update manifest drifted from the installed artifacts.')
  process.exit(1)
}
console.log(`P0-05 OK: latest.yml consistent with ${files.length} artifact(s) in dist.`)
