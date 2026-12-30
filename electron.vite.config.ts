import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import packageJson from './package.json'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: { index: 'src/main/launcher.ts', desktop: 'src/main/index.ts' }
      }
    },
    plugins: [externalizeDepsPlugin()],
    define: {
      __CAOGEN_APP_VERSION__: JSON.stringify(packageJson.version)
    }
  },
  preload: {
    build: { rollupOptions: { input: { index: 'src/preload/index.ts', 'desktop-control': 'src/preload/desktop-control.ts' } } },
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    plugins: [react()],
    build: {
      minify: 'esbuild'
    }
  }
})
