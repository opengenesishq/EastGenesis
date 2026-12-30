'use strict'
// npm run build && npm run test:agent-resilience:required [-- new-report-directory]
// Offline fixtures only. The encrypted first-launch cases require Windows.
const { spawnSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const root = resolve(__dirname, '..')
const output = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), 'eg-resilience-'))
if (process.argv[2]) mkdirSync(output)
const report = { platform: process.platform, runs: [], skipped: [] }
const suites = [
  ['offline-history-required.mjs', 'history.json'],
  ['windows-storage-startup-required.cjs', null, ['--import', 'tsx', '--test']],
  ['workflow-delivery-trust-storage-required.cjs', null, ['--import', 'tsx', '--test']],
  ['desktop-task-title-required.cjs', 'title'],
  ['provider-first-save-restart-loopback-required.cjs', 'restart', [], 'win32'],
  ['offline-history-loopback-required.cjs', 'offline', [], 'win32']
]
for (const [name, evidence, flags = [], platform] of suites) {
  if (platform && platform !== process.platform) {
    console.log('SKIP', name, 'requires', platform)
    report.skipped.push(name)
    continue
  }
  const start = Date.now()
  const result = spawnSync(process.execPath, [...flags, join(__dirname, name), ...(evidence ? [join(output, evidence)] : [])],
    { cwd: root, stdio: 'inherit', windowsHide: true })
  report.runs.push({ name, code: result.status, signal: result.signal, ms: Date.now() - start })
  if (result.error || result.status !== 0) process.exitCode = 1
}
writeFileSync(join(output, 'runs.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
console.log('Agent resilience:', report.runs.filter(r => r.code === 0).length, 'passed,', report.skipped.length, 'skipped')
console.log('Reports:', output)
