import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { offlineRenderer } from './fixtures/r404-offline-renderer.mjs'

const baseline = process.argv.includes('--before') ? '081feb2' : null
let overrides = 0
const plugins = baseline ? [{
  name: 'preparation-panel-before',
  setup(build) {
    build.onLoad({ filter: /[\\/]composer[\\/]PreparationPermission\.tsx$/ }, () => {
      overrides++
      return { loader: 'tsx', contents: execFileSync('git', [
        'show', baseline + ':src/renderer/src/components/composer/PreparationPermission.tsx'
      ], { windowsHide: true }) }
    })
  }
}] : []
const tasks = new Map()
const checks = [], calls = []
const writes = () => calls.filter(call => call.op !== 'get')
const reads = (pane, id) => calls.filter(call => call.pane === pane && call.id === id && call.op === 'get').length
const check = (name, value) => checks.push({ name, ok: Boolean(value) })
const task = id => {
  if (!tasks.has(id)) tasks.set(id, { sessionId: id, revision: 0, status: 'none', available: false,
    schemaVersion: 1, allowedWriteTools: ['write_file'] })
  return tasks.get(id)
}
const badRead = new Set(), delayed = new Map()
async function host(pane, op, id, input) {
  const current = task(id)
  calls.push({ pane, op, id, revision: input?.expectedRevision })
  if (op === 'get') {
    if (badRead.has(id)) throw Error('READ_UNCERTAIN')
    if (id === 'hold-read' && !delayed.has(id)) await new Promise(resolve => delayed.set(id, resolve))
    return { ...current }
  }
  if (input.expectedRevision !== current.revision) throw Error('VERSION_CHANGED')
  if (id === 'hold-write' && !delayed.has(id)) await new Promise(resolve => delayed.set(id, resolve))
  if (id === 'indeterminate') { badRead.add(id); throw Error('CLEANUP_FAILED') }
  const granted = op === 'grant'
  const next = { ...current, status: granted ? 'granted' : 'revoked', available: granted,
    allowedWriteTools: input.allowedWriteTools || current.allowedWriteTools,
    directory: '/temporary/only-' + id, revision: current.revision + 1 }
  tasks.set(id, next)
  if (id === 'lost') throw Error('RECEIPT_LOST')
  return id === 'primary' ? { ...next, recoveredCleanup: granted ? 'EPERM' : undefined, auditWriteFailed: true } : next
}
const state = page => page.evaluate(() => window.testPanel.state())
async function until(page, expected, delay = 1600) {
  const end = Date.now() + delay
  let seen
  do {
    seen = await state(page)
    if (seen && expected(seen)) break
    await wait(25)
  } while (Date.now() < end)
  return seen
}
const settled = s => s.busy !== 'true' && s.status !== 'loading'
async function show(page, id, language = 'zh', running = false) {
  await page.evaluate((...args) => window.testPanel.render(...args), id, language, running)
  return until(page, s => s.id === id && settled(s), 650)
}
const click = (page, twice = false) => page.evaluate(twice => window.testPanel.invoke(twice), twice)
const again = page => page.evaluate(() => window.testPanel.refresh())
async function waitFor(name) {
  for (let i = 0; i < 80 && !delayed.has(name); i++) await wait(15)
  assert(delayed.has(name), 'bridge was not reached: ' + name)
}
const proof = await offlineRenderer({
  entry: 'scripts/verify-r404-preparation-panel.jsx', plugins, panes: 2,
  attach: (page, pane) => page.exposeFunction('prepBridge', (...args) => host(pane, ...args))
}, async ([a, b]) => {
  let zh = await show(a, 'primary'), en = await show(b, 'primary', 'en')
  check('fresh authorized revision absent', zh.status === 'none' && en.status === 'none')
  check('localized disclosure', zh.label.includes('未开启') && en.label.includes('Not enabled'))
  await click(a, true)
  zh = await until(a, s => s.status === 'granted' && settled(s))
  en = await until(b, s => s.status === 'granted' && settled(s), 700)
  check('one grant for two synchronous clicks', writes().length === 1 && writes()[0].revision === 0)
  check('actual committed status on first pane', zh.status === 'granted' && zh.actions.at(-1)[0].includes('撤销'))
  check('cleanup outcome survives refresh', zh.text.includes('EPERM') && zh.text.includes('已清理'))
  check('audit failure survives refresh', zh.alerts.some(t => t.includes('审计')))
  check('second pane refreshed using host', en.status === 'granted' && reads(1, 'primary') >= 2)
  check('other pane only receives invalidation', !en.text.includes('EPERM') && !en.text.includes('audit record'))
  await again(b)
  await until(b, s => s.status === 'granted' && settled(s))
  await click(b)
  en = await until(b, s => s.status === 'revoked' && settled(s))
  zh = await until(a, s => s.status === 'revoked' && settled(s), 700)
  check('explicit withdrawal revision', writes().length === 2 && writes()[1].revision === 1 && writes()[1].op === 'revoke')
  check('English audit warning', en.alerts.some(t => t.includes('audit record')))
  check('other window sees withdrawal', zh.status === 'revoked' && zh.label.includes('已撤权'))
  check('earlier warning cleared with revision', !zh.text.includes('EPERM') && !zh.alerts.length)
  await again(a)
  await until(a, s => s.status === 'revoked' && settled(s))
  const initial = reads(0, 'primary')
  await a.evaluate(() => window.testPanel.spoof())
  zh = await until(a, s => reads(0, 'primary') > initial && settled(s), 700)
  check('untrusted notice prompts reread', reads(0, 'primary') > initial)
  check('notice cannot grant or replace path', zh.status === 'revoked' && !zh.text.includes('NEVER_USE'))
  await show(a, 'lost')
  await click(a)
  zh = await until(a, s => settled(s) && s.alerts.some(t => t.includes('RECEIPT_LOST')))
  check('lost response stays visible', zh.alerts.some(t => t.includes('RECEIPT_LOST')))
  check('lost response reconciled to actual grant', zh.status === 'granted' && reads(0, 'lost') >= 2)
  check('no automatic redispatch', writes().filter(w => w.id === 'lost').length === 1)
  await show(a, 'indeterminate')
  await click(a)
  zh = await until(a, s => settled(s) && s.alerts.some(t => t.includes('CLEANUP_FAILED')))
  check('both failures shown', zh.text.includes('CLEANUP_FAILED') && zh.text.includes('READ_UNCERTAIN'))
  check('unknown status is explicit', zh.status === 'unknown' && zh.label.includes('未知') && !zh.label.includes('未开启'))
  check('unknown has read-only recovery', zh.actions.length === 1 && zh.actions[0][0].includes('重新核对'))
  badRead.delete('indeterminate')
  if (zh.status === 'unknown') await click(a)
  else await again(a)
  zh = await until(a, s => s.status === 'none' && settled(s))
  check('manual read resolves without new grant', zh.status === 'none' && writes().filter(w => w.id === 'indeterminate').length === 1)
  badRead.add('unavailable')
  en = await show(b, 'unavailable', 'en')
  check('English unavailable status', en.label.includes('Access unknown'))
  check('English retry control', en.actions.some(([label]) => label === 'Check access again'))
  check('old session path absent', !en.text.includes('/temporary/'))
  await a.evaluate(() => window.testPanel.render('hold-read', 'zh'))
  await waitFor('hold-read')
  zh = await state(a)
  check('no premature disabled label while reading', zh.label.includes('核对') && zh.status === 'loading')
  tasks.set('hold-read', { ...task('hold-read'), revision: 1, status: 'revoked' })
  await again(a)
  await until(a, s => s.status === 'revoked')
  delayed.get('hold-read')()
  await wait(50)
  check('older read cannot overwrite new revision', (await state(a)).status === 'revoked')
  await show(a, 'hold-write')
  await click(a)
  await waitFor('hold-write')
  zh = await show(a, 'different')
  check('new session can act while old mutation awaits reply', zh.status === 'none' && zh.actions.length && !zh.actions[0][1])
  delayed.get('hold-write')()
  await wait(80)
  zh = await state(a)
  check('late result cannot grant to another session', zh.id === 'different' && zh.status === 'none' && !zh.text.includes('hold-write'))
  check('late result cannot leave new controls busy', !zh.actions[0][1])
  check('no mutation for unrequested session', !writes().some(call => call.id === 'different'))
  zh = await show(a, 'running', 'zh', true)
  check('running session blocks expansion', zh.actions.length && zh.actions.every(([, disabled]) => disabled))
  tasks.set('suspended', { ...task('suspended'), status: 'granted', revision: 2, unavailableReason: 'MOVED' })
  zh = await show(a, 'suspended')
  en = await show(b, 'suspended', 'en')
  check('granted but inaccessible is clear in both languages', zh.label.includes('当前不可用') && en.label.includes('unavailable'))
  check('cannot expand inaccessible grant', zh.actions.length === 1 && en.actions.length === 1)
  check('withdrawal remains available for inaccessible grant', zh.actions.at(-1)[0].includes('撤销') && !en.actions.at(-1)[1])
  check('bridge observed only explicit writes', writes().length === 5)
})
assert.equal(overrides, baseline ? 1 : 0)
const failures = checks.filter(c => !c.ok).map(c => c.name)
console.log(JSON.stringify({ baseline, ...proof, passed: checks.length - failures.length, total: checks.length, failures }))
if (failures.length) process.exitCode = 1
