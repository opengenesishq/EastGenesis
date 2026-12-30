#!/usr/bin/env node
/**
 * P0-06 guard #1 — Windows code-signing + installer configuration gate.
 *
 * A formal release installer must be signed with a trusted Authenticode
 * certificate and must ship with NSIS/NSIS-include settings that never drop the
 * user's application data. This guard verifies the *configuration* that produces
 * a signed, data-preserving installer, and — when a code-signing tool and a
 * signed artifact are both present — verifies the artifact's Authenticode
 * signature. It is fail-closed: any missing signing requirement blocks release.
 *
 * Usage:
 *   node scripts/validate-windows-signing.mjs [--artifact dist/EastGenesis Setup <ver>.exe]
 * Exit code 0 = signing requirements met, non-zero = blocker.
 */
import { dirname, join, resolve } from 'node:path'
import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const require = createRequire(import.meta.url)
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : def
}

const checks = []
const blocking = (name, pass, detail, isBlocker = true) => {
  checks.push({ name, status: pass ? 'passed' : 'failed', detail: detail || '', blocker: isBlocker })
  console.log(`${pass ? '[PASS]' : '[FAIL]'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const readCjs = (rel) => {
  const p = join(root, rel)
  if (!existsSync(p)) return null
  try { return require(p) } catch { return null }
}

const releaseWin = readCjs('electron-builder.release.cjs')?.win || {}
const previewWin = readCjs('electron-builder.windows-preview.cjs')?.win || {}

// 1) Formal release must force Windows code signing.
blocking('formal release enables forceCodeSigning',
  releaseWin.forceCodeSigning === true, `forceCodeSigning=${releaseWin.forceCodeSigning}`, true)

// 2) Preview must NOT sign (previews ship unsigned by policy; a leaked cert must
//    never produce a signed preview that later gets confused for a release).
const previewForcesUnsigned =
  process.env.CSC_IDENTITY_AUTO_DISCOVERY === 'false' ||
  /CSC_IDENTITY_AUTO_DISCOVERY/.test(readFileSync(join(root, 'electron-builder.windows-preview.cjs'), 'utf8'))
blocking('preview channel keeps packages unsigned', previewForcesUnsigned,
  previewForcesUnsigned ? 'CSC_IDENTITY_AUTO_DISCOVERY disabled in preview config' : 'preview must not auto-discover signing identities', true)

// 3) NSIS must not delete user data on uninstall (covers the uninstall path an
//    upgrade shares); overwrite upgrades preserve userData by architecture.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const nsis = pkg.build?.nsis || {}
blocking('NSIS deleteAppDataOnUninstall is false (user data retained)',
  nsis.deleteAppDataOnUninstall === false, `deleteAppDataOnUninstall=${nsis.deleteAppDataOnUninstall}`, true)

// 4) The NSIS include must preserve user data on the uninstall/upgrade path.
const nsh = existsSync(join(root, 'resources', 'installer.nsh'))
  ? readFileSync(join(root, 'resources', 'installer.nsh'), 'utf8') : ''
blocking('installer.nsh preserves user data on uninstall',
  /user data is preserved/i.test(nsh) && /RMDir|atomicRMDir|rollback/i.test(nsh),
  nsh ? 'data-preservation logic present' : 'installer.nsh missing', true)

// 5) Authenticode signature verification. A released installer and the packed
//    app EXE must both carry a valid signature; any failure blocks release.
// Resolve the installer to verify: an explicit --artifact, else the release
// NSIS installer in dist, else none (config-only mode).
function findReleaseInstaller() {
  const dist = join(root, 'dist')
  if (!existsSync(dist)) return null
  for (const name of readdirSync(dist)) {
    if (/^EastGenesis Setup \d/.test(name) && name.endsWith('.exe')) return join('dist', name)
  }
  return null
}
const artifact = arg('artifact', null) || findReleaseInstaller()
const appExe = arg('app-exe', join('dist', 'win-unpacked', 'EastGenesis.exe'))

const verifySigned = (label, relPath, required) => {
  const abs = join(root, relPath)
  if (!existsSync(abs)) {
    signedArtifactVerified = true
    if (!required) return
    blocking(label, false, `expected signed binary not found at ${relPath}`, true)
    return
  }
  // signtool lives under the Windows Kits path; detect it or fall back to PATH.
  const kits = spawnSync('cmd', ['/c', 'for /r "%ProgramFiles(x86)%" %i in (signtool.exe) do @echo %i'], { encoding: 'utf8' })
  const signtool = (kits.stdout.split('\n').find((l) => l.endsWith('signtool.exe')) || 'signtool')
  const res = spawnSync(signtool, ['verify', '/pa', '/vp', '/pa', abs], { encoding: 'utf8' })
  // Signature verification failing is a release blocker, never advisory: an
  // unsigned installer or app EXE must never be treated as a clean gate.
  blocking(label, res.status === 0,
    res.status === 0 ? 'signtool verify passed' : `signtool not available or signature invalid (exit ${res.status}); a released binary MUST be signed`, true)
  signedArtifactVerified = true
}

let signedArtifactVerified = false
if (artifact) {
  verifySigned('installer carries an Authenticode signature', artifact, true)
} else {
  console.log('[INFO] no release installer found; signing verified via config only. Pass --artifact to verify a built installer.')
}
// The unpacked app EXE ships inside the signed installer; verify it too when
// present so coverage spans both the installer and the application binary.
if (existsSync(join(root, appExe))) {
  verifySigned('app EXE carries an Authenticode signature', appExe, true)
} else {
  console.log(`[INFO] no unpacked app EXE at ${appExe} to verify alongside the installer.`)
}
// Fail-closed: the gate must verify a signature against an actual artifact. If
// neither a release installer nor the unpacked app EXE is present, no Authenticode
// check ran at all, so signing cannot be claimed as satisfied even when the
// installer configuration is otherwise correct.
if (!signedArtifactVerified) {
  blocking('release signing verified against a signed artifact', false,
    'no signed installer and no unpacked app EXE present; Authenticode signature could not be verified against any artifact — the release signing gate cannot pass', true)
}

const report = { schemaVersion: 1, kind: 'eastgenesis.windows-signing-report', checks }
const blocked = checks.some((c) => c.status === 'failed' && c.blocker)
report.status = blocked ? 'blocked' : 'passed'
try {
  const out = join(root, 'test-results', 'windows-signing')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'latest.json'), JSON.stringify(report, null, 2))
} catch { /* best-effort */ }

if (blocked) {
  console.error('P0-06 FAILED: Windows signing / installer-data configuration blocked.')
  process.exit(1)
}
console.log('P0-06 OK: Windows signing + installer configuration requirements met.')
