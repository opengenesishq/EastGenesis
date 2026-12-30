// Re-run the pinned single-change comparison in a fresh tree. The original
// benchmark intentionally rejects a checkout with any later DAG changes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from './source.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const commit = '23afb66e91a0da53db63039d9360933dc02de528'
const parent = join(root, 'test-results', 'r404-capacity')
mkdirSync(parent, { recursive: true })
const dir = mkdtempSync(join(parent, 'history-'))
const script = 'scripts/r404-capacity-benchmark.cjs'
for (const file of [script, 'scripts/team-capacity-required.cjs', 'src/shared/agent-capacity-policy.ts',
  'src/main/agent/dag-scheduler.ts', 'src/main/agent/agent-capacity-coordinator.ts']) {
  const bytes = execFileSync('git', ['cat-file', 'blob', commit + ':' + file], { cwd: root, windowsHide: true })
  if (file === script) assert.equal(sha256(bytes), 'f4d209e04320a29b445668854f063ad074fee36f35bafd7ddb81c1efe15c4c0f')
  const target = join(dir, file)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, bytes, { flag: 'wx' })
}
console.log('Historical capacity only. Using', commit, 'at', relative(root, dir))
execFileSync(process.execPath, [script], { cwd: dir, windowsHide: true, stdio: 'inherit', timeout: 1100_000 })
console.log('PASS pinned R403 and rotate4 comparison. See separate current DAG replay.')
