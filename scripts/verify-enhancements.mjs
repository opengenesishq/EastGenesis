#!/usr/bin/env node
/**
 * Enhancement-suite verification runner — one-command gate for the EastGenesis
 * "surpass-competitors" enhancement modules.
 *
 * The project already ships a large `test`门禁 chain (90+ `test:xxx:required`
 * entry points). This runner is a *separate, additive* gate that drives every
 * standalone enhancement spec through the same `run-spec.mjs` loader used for
 * manual runs, aggregates the per-suite `== RESULT:` lines, and fails fast if
 * anything is red. It never touches the core test chain.
 *
 * Usage:  node scripts/verify-enhancements.mjs
 *
 * Discipline mirror: pure additive tooling (no changes to package.json or the
 * core test chain), zero-collision with sessionManager / model-router / council.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = join(__dirname, '..')

// Knowledge-trio (unit, src/shared) first, then the six enhancement modules
// (T1 reranker lives inside knowledge-corpus; T2–T6 each have their own spec).
const SUITES = [
  'knowledge-corpus',
  'knowledge-qa',
  'knowledge-rerank',
  'knowledge-merge',
  'welcome-scope',
  'route-aware-scheduler',
  'local-runtime-assemble',
  'session-stream-preview',
  'mcp-device-browser-templates',
  'global-provider-adapter',
  'apply-feedback-rerank'
]

const results = []
let totalPassed = 0
let totalFailed = 0
let anyFail = false

for (const suite of SUITES) {
  const res = spawnSync('node', ['--import', pathToFileURL(join(root, 'scripts', 'run-spec.mjs')).href, join(root, 'scripts', `${suite}.spec.ts`)], {
    cwd: root,
    encoding: 'utf8'
  })
  const stdout = res.stdout ?? ''
  const match = stdout.match(/== RESULT:\s*(\d+) passed,\s*(\d+) failed\s*==/)
  const passed = match ? Number(match[1]) : 0
  const failed = match ? Number(match[2]) : res.status === 0 ? 0 : 999
  const ok = res.status === 0 && failed === 0
  totalPassed += passed
  totalFailed += failed
  if (!ok) anyFail = true
  results.push({ suite, passed, failed, status: res.status, ok, stdout, stderr: res.stderr ?? '' })
}

for (const r of results) {
  const mark = r.ok ? '✅' : '❌'
  console.log(`${mark} ${r.suite.padEnd(34)} ${String(r.passed).padStart(3)} passed, ${String(r.failed).padStart(3)} failed (exit ${r.status})`)
}

console.log('\n==== Enhancement-suite summary: ' + `${totalPassed} passed, ${totalFailed} failed ====`)

if (anyFail) {
  console.error('\nFailures:')
  for (const r of results) {
    if (!r.ok) {
      console.error(`\n--- ${r.suite} (exit ${r.status}) ---`)
      const detail = (r.stderr.split('\n').filter((line) => line.trim().length > 0).join('\n') || r.stdout.split('\n').filter((line) => line.includes('✗') || line.includes('expected') || line.includes('actual')).join('\n') || r.stdout.slice(-800))
      console.error(detail)
    }
  }
  process.exit(1)
}

console.log('\nAll enhancement suites green.')
