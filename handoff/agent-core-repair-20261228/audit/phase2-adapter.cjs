'use strict'
// Run from the project root in an isolated copy containing the untouched historical fixture.
// This preserves all original non-sidebar checks and replaces its old code-fragment
// evaluator with observations from the mounted Sidebar. The old script stays untouched.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')

const path = 'test-results/phase2-review-20261224/review.cjs'
const script = fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
const boundary = script.indexOf('async function sidebar()')
assert.ok(boundary > 0)
const api = new Function('require', script.slice(0, boundary) +
  '\nreturn {source,run,replayPaths,checkDenials,keyRouting,providerViews,checks}')(require)

async function main() {
  const groups = { startup: await api.run(api.source) }
  for (const [name, check] of Object.entries({
    replay: api.replayPaths, denials: api.checkDenials, keys: api.keyRouting, views: api.providerViews
  })) {
    const start = api.checks.length
    await check()
    groups[name] = api.checks.slice(start)
  }
  execFileSync(process.execPath, ['scripts/sidebar-history-required.mjs'], { windowsHide: true, timeout: 45000 })
  const sidebar = JSON.parse(fs.readFileSync('test-results/sidebar-history/latest.json', 'utf8'))
  assert.equal(sidebar.status, 'passed')
  const expected = { absent: 'resume:old', exact: 'select-synced:old', unique: 'select-synced:new', ambiguous: 'message' }
  groups.history = Object.entries(expected).map(([id, action]) => {
    const observed = sidebar.checks.find(row => row.id === 'history-' + id)
    assert(observed)
    const matched = JSON.stringify(observed.actual) === JSON.stringify([action])
    return { ...observed, expected: [action], matched }
  })
  const counts = Object.fromEntries(Object.entries(groups).map(([key, rows]) => [
    key, { passed: rows.filter(row => row.matched).length, total: rows.length }
  ]))
  assert.deepEqual(Object.values(counts).map(group => group.total), [11, 10, 6, 11, 6, 4])
  const all = Object.values(groups).flat()
  const passed = all.filter(row => row.matched).length
  console.log(JSON.stringify({
    scope: 'Phase 2 non-history checks unchanged. Four original history expectations compared against an actual mounted Sidebar and renderer store using synthetic IPC.',
    originalSha256LF: createHash('sha256').update(script).digest('hex'),
    releaseClaim: false, node: process.version, electron: sidebar.electron,
    status: passed === all.length ? 'passed' : 'failed', passed, total: all.length, counts, groups
  }, null, 2))
  if (passed !== all.length) process.exitCode = 1
}
main().catch(error => { console.error(error); process.exitCode = 2 })
