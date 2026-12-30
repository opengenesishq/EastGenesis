import { app, safeStorage } from 'electron'
import { writeSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { STORAGE_SAMPLE } from './security/storage-sample'

// Keep the helper completely separate from the application module graph.
// The normal desktop must load synchronously, before Electron's ready event.
if (process.platform === 'win32' && process.env.EG_STORAGE_INITIALIZER === '1') {
  const root = process.env.CAOGEN_USER_DATA_DIR
  if (!root || !isAbsolute(root) || app.commandLine.getSwitchValue('user-data-dir') !== root) {
    app.exit(1)
  } else {
    app.setName('EastGenesis')
    app.setPath('userData', root)
    void app.whenReady().then(() => {
      if (!safeStorage.isEncryptionAvailable()) throw new Error()
      const sample = safeStorage.encryptString(STORAGE_SAMPLE)
      if (!sample.length || writeSync(3, sample) !== sample.length) throw new Error()
      // A normal exit lets Electron commit its own local preferences.
      app.quit()
    }).catch(() => app.exit(1))
  }
} else {
  require('./desktop.js')
}
