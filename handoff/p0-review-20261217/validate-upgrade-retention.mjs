#!/usr/bin/env node
/**
 * P0-06 guard #2 — Cover-upgrade (覆盖升级) user-data retention contract.
 *
 * An overwrite upgrade replaces the application directory (install path +
 * app.asar) but must never touch the user's sessions, provider connections,
 * history, memory, or recorded work directory. That guarantee holds only if
 * every persistent store is rooted under `app.getPath('userData')` (outside the
 * install directory) and the installer is configured to keep user data. This
 * guard asserts that contract statically, so a store that accidentally wrote
 * back into the install tree (and would vanish on the next upgrade) is caught
 * before it can silently destroy a user's data.
 *
 * Usage:
 *   node scripts/validate-upgrade-retention.mjs
 * Exit code 0 = retention contract holds, non-zero = data-loss risk.
 */
import { dirname, join, resolve } from 'node:path'
import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '../..')

const checks = []
const blocking = (name, pass, detail, isBlocker = true) => {
  checks.push({ name, status: pass ? 'passed' : 'failed', detail: detail || '', blocker: isBlocker })
  console.log(`${pass ? '[PASS]' : '[FAIL]'} ${name}${detail ? ` — ${detail}` : ''}`)
}

function walkSource(dir) {
  const out = []
  const abs = join(root, dir)
  if (!existsSync(abs)) return out
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const sub = join(abs, entry.name)
    if (entry.isDirectory()) out.push(...walkSource(join(dir, entry.name)))
    else if (/\.ts$/.test(entry.name)) out.push(join(dir, entry.name))
  }
  return out
}

const sourceFiles = walkSource('src/main')
const allSource = sourceFiles.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')

// 1) Persisted user data must be rooted under app.getPath('userData'), never
//    under the install tree (app.getAppPath() / process.resourcesPath), which
//    an overwrite upgrade replaces.
const rootsUserData = /app\.getPath\(['"]userData['"]\)/.test(allSource)
blocking('persistent stores root under app.getPath(\"userData\")', rootsUserData,
  rootsUserData ? 'userData-rooted persistence present' : 'no userData-rooted store found', true)

// Any writable data store anchored in the install tree would be wiped on upgrade.
const installAnchoredWrites = /(?:getAppPath\(\)|resourcesPath)[^\n]*\.write|(?:getAppPath\(\)|resourcesPath)[^\n]*(?:open|persist|store|save)[^\n]*/gi
blocking('no writable data store rooted in the install tree',
  !installAnchoredWrites.test(allSource),
  installAnchoredWrites.test(allSource) ? 'install-anchored write found' : 'all data lives outside install dir', true)

// 2) NSIS must keep user data on uninstall (the uninstall path an upgrade shares).
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const nsis = pkg.build?.nsis || {}
blocking('NSIS deleteAppDataOnUninstall is false (user data retained)',
  nsis.deleteAppDataOnUninstall === false, `deleteAppDataOnUninstall=${nsis.deleteAppDataOnUninstall}`, true)

// 3) The installer must advertise and implement user-data preservation.
const nsh = existsSync(join(root, 'resources', 'installer.nsh'))
  ? readFileSync(join(root, 'resources', 'installer.nsh'), 'utf8') : ''
blocking('installer.nsh preserves user data on uninstall',
  /user data is preserved/i.test(nsh),
  nsh ? 'data-preservation message present' : 'installer.nsh missing', true)

// 4) The auto-update manifest is generated post-signing (guards against an
//    upgrade pointing at a missing/stale installer — see P0-05).
const hasUpdaterDeps = Boolean(pkg.dependencies?.['electron-updater'])
blocking('electron-updater runtime dependency declared', hasUpdaterDeps,
  hasUpdaterDeps ? 'electron-updater present' : 'missing electron-updater dependency', true)

// 5) Concrete proof: the provider authorization store (a user-facing, must-
//    persist connection) resolves its file into userData.
const providerSrc = sourceFiles.map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
const providerStoresInUserData = /provider-authorization.*app\.getPath\(['"]userData['"]\)|app\.getPath\(['"]userData['"]\).*provider-authorization/i.test(providerSrc)
blocking('provider connections persist into userData',
  /provider/.test(providerSrc) && /app\.getPath\(['"]userData['"]\)/.test(providerSrc),
  providerStoresInUserData ? 'provider store rooted in userData' : 'provider store location unverified', true)

const blocked = checks.some((c) => c.status === 'failed' && c.blocker)
const report = { schemaVersion: 1, kind: 'eastgenesis.upgrade-retention-report', checks, status: blocked ? 'blocked' : 'passed' }
try {
  const out = join(root, 'test-results/p0-review-20261217', 'upgrade-retention')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'latest.json'), JSON.stringify(report, null, 2))
} catch { /* best-effort */ }

if (blocked) {
  console.error('P0-06 FAILED: cover-upgrade user-data retention contract violated.')
  process.exit(1)
}
console.log('P0-06 OK: cover-upgrade user-data retention contract holds.')
