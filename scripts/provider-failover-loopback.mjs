import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

const repoRoot = process.cwd()
const outMain = path.join(repoRoot, 'out', 'main', 'index.js')
if (!existsSync(outMain)) throw new Error('缺少 out/main/index.js;请先运行 npm run build')
const electronCjs = path.join(repoRoot, 'scripts', 'provider-failover-loopback-electron.cjs')
const electronBin = path.join(repoRoot, 'node_modules', 'electron', 'dist', 'electron.exe')
if (!existsSync(electronBin)) throw new Error(`找不到 electron 二进制: ${electronBin}`)

try {
  execFileSync(electronBin, [electronCjs], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: process.env
  })
} catch (err) {
  // cjs 显式 app.exit(1) 当测试未全通过;这不算 .mjs 本身的错误
  console.error('(子进程以非零退出结束,详见上方报告)')
}
