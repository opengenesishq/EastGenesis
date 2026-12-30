import { resolve } from 'node:path'
import config from './electron.vite.config'
// Build only in the separate temporary copy with its own out/main.
export default {
  main: {
    ...config.main,
    build: { rollupOptions: { input: { index: resolve('scripts/approval-peer-entry.ts') } } }
  }
}

