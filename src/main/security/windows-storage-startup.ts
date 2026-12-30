import { app, safeStorage } from 'electron'
import { spawnSync } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { buildMinimalSubprocessEnv } from './subprocess-environment'
import { STORAGE_SAMPLE } from './storage-sample'

// A fresh Windows Electron profile may acknowledge an encrypted write before
// its own backing store survives a forced exit. Never send a credential to a
// helper. Only round-trip this public constant, once, before the first window.
let proof: Buffer | undefined
let allowNewWrites = true

/** Called only by the single-instance owner, before Chromium initializes the
 * profile. A synchronous launch here prevents concurrent profile writers. */
export function prepareWindowsStorage(): void {
  if (process.platform !== 'win32') return
  const root = app.getPath('userData')
  // Pre-existing profiles retain their original storage and startup path.
  // Never read or modify the Chromium preference file ourselves.
  try {
    const existing = statSync(join(root, 'Local State'), { throwIfNoEntry: false })
    if (existing?.isFile() && existing.size > 0) return
    allowNewWrites = false
    if (app.isReady() || existing) return
    const result = spawnSync(process.execPath, [
      '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-gpu',
      '--user-data-dir=' + root, ...(app.isPackaged ? [] : [join(__dirname, 'index.js')])
    ], {
      env: { ...buildMinimalSubprocessEnv(), CAOGEN_USER_DATA_DIR: root, EG_STORAGE_INITIALIZER: '1' },
      windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
      timeout: 5000, maxBuffer: 4096
    })
    const value = result.output?.[3]
    if (!result.error && result.status === 0 && Buffer.isBuffer(value) && value.length > 0) proof = value
  } catch {
    // If preparation failed, new keys can still use the broker's session mode.
    allowNewWrites = false
  }
}

export function verifyWindowsStorage(): void {
  if (allowNewWrites) return
  try {
    allowNewWrites = !!proof && safeStorage.isEncryptionAvailable() && safeStorage.decryptString(proof) === STORAGE_SAMPLE
  } catch {
    allowNewWrites = false
  } finally {
    proof = undefined
  }
  if (!allowNewWrites) console.warn('[storage] First launch verification failed. New credentials are session-only.')
}

export function canWriteProtectedStorage(): boolean {
  return allowNewWrites
}
