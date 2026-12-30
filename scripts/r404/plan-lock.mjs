// A receipt verifies the plan for the tested commit without executing scripts
// retrieved from historical commits. Keep this small file with runner changes.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from './source.mjs'
import { suites } from './suites.mjs'

export const fullOptions = { snapshot: true, extended: true, build: true, benchmark: true, browser: true, list: false, group: [] }
export const runnerFiles = ['scripts/verify-r404.mjs', 'scripts/r404/suites.mjs', 'scripts/r404/source.mjs',
  'scripts/r404/completion.mjs', 'scripts/r404/plan-lock.mjs']
export const lockPath = 'scripts/r404/full-plan.json'
export const labelsHash = plan => sha256(JSON.stringify(plan.map(({ id, group }) => [id, group])))
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)))
export function verifyLabels(plan) {
  assert.equal(new Set(plan.map(job => job.id)).size, plan.length)
  for (const { id, group } of plan) {
    assert.match(id, /^[a-z0-9][a-z0-9_-]+(?:\.spec)?$/)
    assert.match(group, /^[a-z0-9][a-z0-9_-]+$/)
  }
}
export function currentLock() {
  const plan = suites(fullOptions)
  verifyLabels(plan)
  return { schema: 1, checks: plan.length, labels: labelsHash(plan), commands: sha256(JSON.stringify(plan)),
    runner: Object.fromEntries(runnerFiles.map(file => [file, sha256(readFileSync(join(root, file)))])) }
}

export function verifyLock() {
  assert.deepEqual(JSON.parse(readFileSync(join(root, lockPath), 'utf8')), currentLock(),
    'Review runner changes and refresh the plan with node scripts/r404/plan-lock.mjs --write')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv.slice(2)
  if (action.length) {
    assert.deepEqual(action, ['--write'])
    writeFileSync(join(root, lockPath), JSON.stringify(currentLock(), null, 2) + '\n')
  }
  verifyLock()
  console.log('Verified full offline plan for', currentLock().checks, 'checks')
}
