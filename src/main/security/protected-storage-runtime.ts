import { app, safeStorage } from 'electron'
import { isProtectedStorageRuntimeEligible } from './protected-storage-policy'
import { canWriteProtectedStorage } from './windows-storage-startup'

export interface ProtectedStorageBackend {
  isEncryptionAvailable(): boolean
  canEncryptNewValues?(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
  getSelectedStorageBackend(): string
}

let eligible: boolean | undefined

export const protectedStorage: ProtectedStorageBackend = {
  canEncryptNewValues(): boolean {
    return runtimeEligible() && canWriteProtectedStorage() && safeStorage.isEncryptionAvailable()
  },
  isEncryptionAvailable(): boolean {
    if (!runtimeEligible()) return false
    return safeStorage.isEncryptionAvailable()
  },
  encryptString(value: string): Buffer {
    assertRuntimeEligible()
    if (!canWriteProtectedStorage()) throw new Error('Protected storage is not confirmed for new credentials')
    return safeStorage.encryptString(value)
  },
  decryptString(value: Buffer): string {
    assertRuntimeEligible()
    return safeStorage.decryptString(value)
  },
  getSelectedStorageBackend(): string {
    if (!runtimeEligible()) return 'unavailable'
    try {
      const backend = safeStorage.getSelectedStorageBackend()
      return typeof backend === 'string' ? backend : 'unavailable'
    } catch {
      // This Electron build omits safeStorage.getSelectedStorageBackend() on
      // some platforms. SafeStorage encryption still works (DPAPI/Keychain),
      // so report 'unavailable' instead of throwing: canPersistSecurely()
      // treats any non-'basic_text' backend as persistable and encrypts the
      // token to disk, keeping provider credentials across relaunch.
      return 'unavailable'
    }
  }
}

function runtimeEligible(): boolean {
  if (eligible !== undefined) return eligible
  eligible = isProtectedStorageRuntimeEligible({
    platform: process.platform,
    electronMain: process.type === 'browser',
    isPackaged: app.isPackaged,
    executablePath: process.execPath
  })
  return eligible
}

function assertRuntimeEligible(): void {
  if (!runtimeEligible()) {
    throw new Error('Protected system credential storage is unavailable in this application build')
  }
}
