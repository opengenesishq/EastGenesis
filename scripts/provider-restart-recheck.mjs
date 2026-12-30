import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const repoRoot = process.cwd()
const outMain = path.join(repoRoot, 'out', 'main', 'index.js')
if (!existsSync(outMain)) {
  throw new Error('缺少 out/main/index.js;请先运行 npm run build')
}

const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL
execFileSync(electron, [path.join(repoRoot, 'scripts', 'provider-restart-recheck-electron.cjs')], {
  cwd: repoRoot,
  stdio: 'inherit',
  windowsHide: true,
  env
})
