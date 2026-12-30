#!/usr/bin/env node
'use strict'

// Run in an isolated Electron build. See modes below. Expiry uses five real
// minutes. Only the three fault modes instrument the disposable Electron child.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { desktop, profileEnvironment, listen, withDesktop, element, click } =
  require('./session-restart-loopback-required.cjs')
const { wait, sha, specimen, callId, send, snap, provider, setup, configureScope,
  select, detach, readCard, finished, fileState, inspect, checkSettlement } =
  require('./approval-window-loopback-required.cjs')

const mode = process.argv[2]
const faults = ['lost-reply', 'lost-submit', 'midwrite']
const modes = ['expiry', 'revoke-task', 'revoke-settings', 'revoke-all', 'two-tasks', 'already-revoked', ...faults]
const actions = '.permission-card .permission-actions button'
const taskItem = '.task-temporary-permissions-list li button'
const settingsItem = '.gui-grant-row button'

const inventory = (pages, t) => Promise.all(pages.map(page => page.evaluate(async id => {
  const at = Date.now()
  const grants = await window.agentDesk.listToolCapabilityGrants()
  return {
    at, count: grants.length, allForTask: grants.every(g => g.sessionId === id && g.toolName === 'write_file'),
    issued: grants[0]?.issuedAt, deadline: grants[0]?.expiresAt,
    settings: document.querySelectorAll('.gui-grant-row').length,
    settingsRevoke: document.querySelectorAll('.gui-grant-row button:not(:disabled)').length,
    taskPane: document.querySelectorAll('[data-task-temporary-permissions]').length,
    taskRows: document.querySelectorAll('.task-temporary-permissions-list li').length,
    taskRevoke: document.querySelectorAll('.task-temporary-permissions-list li button:not(:disabled)').length
  }
}, t.id)))

async function showTemporaryAccess(page) {
  await click(page, '.composer-permission-menu > summary')
  await element(page, '.task-execution-authority > summary')
  await click(page, '.task-execution-authority > summary')
  await element(page, taskItem)
}

async function grantTemporary(t, pages, receipt) {
  const req = (await snap(t.page, t.id)).pending[0]
  assert(req.toolGrantScope && !req.guiGrantScope)
  const controls = await t.page.$$eval(actions, buttons => buttons.map(b => ({ text: b.innerText.trim(), title: b.title })))
  assert.equal(controls.length, 3)
  assert(controls[1].text.includes('5') && controls[1].title === req.toolGrantScope)
  await click(t.page, actions + ':nth-child(2)')
  await finished(pages, t, t.key)
  const approved = { file: fileState(t, t.key, true), log: await inspect(t.page, t, t.key, receipt) }
  checkSettlement(approved.log, true)
  return approved
}

async function temporary(main, t, pages, receipt, result, other) {
  result.stage = 'five-minutes'
  result.approved = await grantTemporary(t, pages, receipt)
  result.initial = await inventory(pages, t)
  const { issued, deadline } = result.initial[0]
  assert.equal(deadline - issued, 300000)
  assert(result.initial.every(v => v.count === 1 && v.allForTask && v.deadline === deadline))
  result.stage = 'settings'
  await click(main, '[data-sidebar-action="settings"]')
  await element(main, '[data-settings-tab="permissions"]')
  await click(main, '[data-settings-tab="permissions"]')
  await element(main, '.gui-grant-row')
  result.open = await inventory(pages, t)
  assert.equal(result.open[0].settings, 1)
  assert.equal(result.open[1].taskRows, 1)
  await showTemporaryAccess(t.page)
  if (mode === 'expiry') return expire(t, pages, receipt, deadline, result)
  if (mode === 'two-tasks') return twoTasks(main, t, other, result)

  result.stage = 'manual-revocation'
  if (mode === 'revoke-task') await click(t.page, taskItem)
  else if (mode === 'revoke-all') await click(main, '.gui-grant-heading button')
  else {
    if (mode === 'already-revoked') {
      // A second sender can win the race before the original button receives a click.
      const removed = await t.page.evaluate(async () => {
        const api = window.agentDesk
        const [grant] = await api.listToolCapabilityGrants()
        return api.revokeToolCapabilityGrant(grant.id)
      })
      assert(removed)
      result.raced = await inventory(pages, t)
      assert.equal(result.raced[0].count, 0)
      assert.equal(result.raced[0].settings, 1)
    }
    await click(main, settingsItem)
  }
  await pause(1500)
  result.afterManual = await inventory(pages, t)
  assert(result.afterManual.every(v => v.count === 0))
  if (result.afterManual[0].settingsRevoke === 1) {
    await click(main, settingsItem)
    await pause(400)
    result.staleClick = await inventory(pages, t)
  }
  assert.equal(result.afterManual[0].settings, 0)
  assert.equal(result.afterManual[1].taskRows, 0)
}

async function twoTasks(main, b, a, result) {
  result.stage = 'new-grant-with-open-settings'
  assert(await send(a.page, a.id, 'A'))
  const receipt = await readCard([a.page], a, 'A')
  result.second = await grantTemporary(a, [a.page], receipt)
  await showTemporaryAccess(a.page)
  const pages = [main, b.page, a.page]
  await pause(1300)
  result.both = await inventory(pages, a)
  assert(result.both.every(v => v.count === 2 && !v.allForTask))
  assert.deepEqual(result.both.map(v => v.settings + v.taskRows), [2, 1, 1])

  result.stage = 'task-only-batch'
  await click(b.page, '[data-task-temporary-permissions] > button')
  await pause(1300)
  result.justA = await inventory(pages, a)
  assert(result.justA.every(v => v.count === 1 && v.allForTask))
  assert.deepEqual(result.justA.map(v => v.settings + v.taskRows), [1, 0, 1])
  await click(main, '.gui-grant-heading button')
  await pause(1300)
  result.none = await inventory(pages, a)
  assert(result.none.every(v => v.count === 0 && !v.settings && !v.taskRows))
}

async function expire(t, pages, receipt, deadline, result) {
  result.stage = 'waiting'
  await pause(Math.max(0, deadline - Date.now() - 2000))
  result.before = await inventory(pages, t)
  assert(result.before.every(v => v.count === 1 && v.at < deadline && v.allForTask))
  await pause(Math.max(0, deadline - Date.now() + 1200))
  result.stage = 'expired'
  result.after = await inventory(pages, t)
  assert(result.after.every(v => v.count === 0 && v.at >= deadline))
  await pause(2500)
  result.later = await inventory(pages, t)
  if (result.later[0].settingsRevoke === 1) {
    await click(pages[0], settingsItem)
    await pause(750)
    result.staleClick = await inventory(pages, t)
  }
  // B2 changes the input and prior file state. It must not overwrite the file
  // without a fresh decision. This step alone would not prove time-based expiry.
  result.stage = 'after-expiry-request'
  assert(await send(t.page, t.id, 'B2'))
  const next = await readCard([t.page], t, 'B2')
  assert(next.request !== receipt.request)
  result.unchangedBeforeDeny = fileState(t, 'B', true)
  await click(t.page, actions + ':last-child')
  await finished([t.page], t, 'B2')
  result.denied = { file: fileState(t, 'B', true), log: await inspect(t.page, t, 'B2', next) }
  checkSettlement(result.denied.log, false, 'user-denied')
  result.stage = 'ui-cleanup'
  assert.equal(result.before[0].settingsRevoke, 1)
  assert.equal(result.before[1].taskRows, 1)
  assert.equal(result.later[1].taskPane, 1)
  assert.equal(result.later[1].taskRows, 0)
  assert.equal(result.later[0].settings, 0)
}

// Only this isolated Electron instance receives the transport fault. Never
// change the permissions, credentials, scope or result of a real submission.
function injectFault() {
  const { ipcMain } = require('electron')
  const scenario = process.env.EG_APPROVAL_CASE
  assert(['lost-reply', 'lost-submit', 'midwrite'].includes(scenario))
  const target = path.join(process.env.USERPROFILE, 'Documents', 'b', 'file-b.txt')
  const record = (event, data = {}) => {
    fs.appendFileSync(path.join(process.env.TEMP, 'test-trace.jsonl'), JSON.stringify({ event, at: Date.now(), ...data }) + '\n')
  }
  let submitted = 0
  let revoking = false
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (name, handler) => {
    if (name === 'sessions:permission') return register(name, async (...args) => {
      const count = ++submitted
      record('submit-enter', { count, allow: args[3] })
      if (count === 1 && scenario === 'lost-submit') {
        record('submit-held')
        return new Promise(() => {})
      }
      const response = await handler(...args)
      record('submit-processed', { count, status: response.status })
      if (count === 1 && scenario === 'lost-reply') {
        record('reply-held')
        return new Promise(() => {})
      }
      return response
    })
    if (name === 'taskExecutionAuthority:revoke' && scenario === 'midwrite') return register(name, async (...args) => {
      record('revoke-enter', { targetExists: fs.existsSync(target) })
      revoking = true
      const response = await handler(...args)
      record('revoke-return', { targetExists: fs.existsSync(target), revision: response.revision, status: response.status })
      return response
    })
    return register(name, handler)
  }
  if (scenario !== 'midwrite') return
  // Delay resolution after a successful write to this fixture's temp file only.
  // The product still checks its own authority, links the file and verifies it.
  const disk = require('node:fs/promises')
  const open = disk.open, link = disk.link
  const fixture = file => typeof file === 'string' && path.dirname(file) === path.dirname(target) &&
    /^\.[\da-f-]{36}\.caogen-write\.tmp$/i.test(path.basename(file))
  disk.open = async (...args) => {
    const handle = await open(...args)
    if (!fixture(args[0])) return handle
    const write = handle.write.bind(handle)
    handle.write = async (...parts) => {
      const actual = await write(...parts)
      record('temporary-bytes-written', { bytes: actual.bytesWritten, targetExists: fs.existsSync(target) })
      const until = Date.now() + 8000
      while (!revoking && Date.now() < until) await pause(20)
      await pause(850)
      record('release-write', { revoking, targetExists: fs.existsSync(target) })
      return actual
    }
    return handle
  }
  disk.link = async (...args) => {
    const value = await link(...args)
    if (fixture(args[0]) && args[1] === target) record('target-linked', { targetExists: fs.existsSync(target) })
    return value
  }
}

function trace(env) {
  const file = path.join(env.TEMP, 'test-trace.jsonl')
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
}

async function untilTrace(env, event) {
  const until = Date.now() + 12000
  while (Date.now() < until) {
    if (trace(env).some(v => v.event === event)) return
    await pause(40)
  }
  throw Error('Fixture event not observed')
}

const statusRows = async (pages, t) => Promise.all(pages.map(page => page.evaluate(async id => {
  const card = document.querySelector('.permission-card')
  return {
    pending: (await window.agentDesk.getPermissionSnapshot(id)).pending.length,
    cards: document.querySelectorAll('.permission-card').length,
    recheck: Boolean(card && /核对待办|Check request/i.test(card.querySelector('.permission-actions')?.innerText || '')),
    disabled: card?.querySelectorAll('.permission-actions button:disabled').length ?? 0,
    enabled: card?.querySelectorAll('.permission-actions button:not(:disabled)').length ?? 0
  }
}, t.id)))

async function fault(main, t, pages, receipt, result, env) {
  const start = Date.now()
  result.stage = 'first-approve'
  await click(t.page, actions + ':first-child')
  try {
    if (mode === 'midwrite') return await midwrite(main, t, pages, receipt, result, env)
    const delivered = mode === 'lost-reply'
    result.stage = 'confirm-hold'
    await untilTrace(env, delivered ? 'reply-held' : 'submit-held')
    if (delivered) {
      await finished(pages, t, 'B')
      result.confirmedAfterMs = Date.now() - start
      await pause(Math.max(0, start + 4000 - Date.now()))
      result.afterTimeout = await statusRows(pages, t)
      assert(result.afterTimeout.every(v => !v.pending && !v.cards && !v.recheck))
    } else {
      result.stage = 'unknown'
      result.waiting = await statusRows(pages, t)
      assert(result.waiting[1].pending === 1 && result.waiting[1].enabled === 0)
      await t.page.waitForFunction(() => /核对待办|Check request/i.test(
        document.querySelector('.permission-card .permission-actions')?.innerText || ''), wait)
      result.unknownAfterMs = Date.now() - start
      result.afterTimeout = await statusRows(pages, t)
      assert(result.unknownAfterMs >= 2900)
      assert.deepEqual(result.afterTimeout[1], { pending: 1, cards: 1, recheck: true, disabled: 3, enabled: 1 })
      assert.equal(result.afterTimeout[0].pending, 1)
      result.stage = 'recheck-only'
      await click(t.page, actions + ':first-child')
      assert.deepEqual(await readCard(pages, t, 'B'), receipt)
      result.afterRecheck = await statusRows(pages, t)
      result.heldFile = fileState(t, 'B', false)
      assert(result.afterRecheck.every(v => v.pending === 1 && !v.recheck && v.enabled === 3))
      assert.deepEqual(trace(env).map(v => v.event), ['submit-enter', 'submit-held'])
      result.stage = 'deny-manually'
      await pause(550)
      await click(t.page, actions + ':last-child')
      await finished(pages, t, 'B')
    }
    result.stage = 'check-outcome'
    result.settlement = { file: fileState(t, 'B', delivered), log: await inspect(main, t, 'B', receipt) }
    checkSettlement(result.settlement.log, delivered, delivered ? undefined : 'user-denied')
    result.final = await statusRows(pages, t)
    assert(result.final.every(v => v.pending === 0 && v.cards === 0))
    const history = trace(env)
    assert.deepEqual(history.map(v => v.event), delivered ?
      ['submit-enter', 'submit-processed', 'reply-held'] : ['submit-enter', 'submit-held', 'submit-enter', 'submit-processed'])
    assert.deepEqual(history.filter(v => v.event === 'submit-enter').map(v => v.allow), delivered ? [true] : [true, false])
    assert.equal(history.find(v => v.event === 'submit-processed').status, 'submitted')
  } finally { result.trace = trace(env) }
}

async function midwrite(main, t, pages, receipt, result, env) {
  result.stage = 'writing'
  await untilTrace(env, 'temporary-bytes-written')
  const authority = async () => Promise.all(pages.map(page => page.evaluate(async id => {
    const { revision, status, available, revokedAt } = await window.agentDesk.getTaskExecutionAuthority(id)
    return { revision, status, available, revokedAt, view: document.querySelector('[data-task-authority-status]')?.dataset.taskAuthorityStatus }
  }, t.id)))
  result.during = fileState(t, 'B', false)
  result.stage = 'request-revoke'
  const request = configureScope(main, t, 'revoke', 1)
  await untilTrace(env, 'revoke-enter')
  result.beforeRelease = await authority()
  result.authority.push(await request)
  assert(result.beforeRelease.every(v => v.revision === 1 && v.status === 'granted' && v.available))
  result.stage = 'after-revoke'
  await finished(pages, t, 'B')
  result.after = await authority()
  assert(result.after.every(v => v.revision === 2 && v.status === 'revoked' && !v.available))
  const history = trace(env)
  assert.deepEqual(history.map(v => v.event), ['submit-enter', 'submit-processed', 'temporary-bytes-written', 'revoke-enter',
    'release-write', 'target-linked', 'revoke-return'])
  assert(history[2].bytes === 1 && !history[2].targetExists && !history[3].targetExists && !history[4].targetExists)
  assert(history[4].revoking && history[5].targetExists && history[6].targetExists)
  assert(history[5].at <= result.after[0].revokedAt && result.after[0].revokedAt <= history[6].at)
  result.approved = { file: fileState(t, 'B', true), log: await inspect(main, t, 'B', receipt) }
  checkSettlement(result.approved.log, true)
  result.stage = 'next-attempt'
  assert(await send(t.page, t.id, 'B2'))
  await finished(pages, t, 'B2')
  result.afterBlocked = await authority()
  const audit = fs.readFileSync(path.join(t.cwd, '.caogen/audit.log'), 'utf8').trim().split(/\r?\n/)
    .map(line => JSON.parse(line)).filter(e => e.sessionId === t.id && e.toolUseId === callId('B2'))
  result.blocked = {
    log: audit.map(e => [e.stage, e.action, e.effectStatus ?? null, e.reasonKind ?? null]),
    tools: await main.evaluate(async (id, tool) => (await window.agentDesk.getTranscript(id)).map(e => e.event)
      .filter(e => e.kind === 'tool-result' && e.toolUseId === tool).map(e => ({
        error: Boolean(e.isError), effect: e.effectStatus, final: e.permissionOutcome?.finalDecision, reason: e.permissionOutcome?.reasonKind
      })), t.id, callId('B2')),
    file: fileState(t, 'B', true), cards: await statusRows(pages, t)
  }
  assert.equal(result.blocked.tools.length, 1)
  assert(result.blocked.tools[0].error)
  assert.equal(result.blocked.tools[0].final, 'denied')
  assert.equal(result.blocked.tools[0].reason, 'policy')
  assert(audit.some(e => e.stage === 'preflight' && e.action === 'deny'))
  assert(!audit.some(e => e.action === 'execute' || e.action === 'ask' || e.action === 'allow'))
  assert.equal(trace(env).filter(v => v.event === 'temporary-bytes-written').length, 1)
}


async function run() {
  assert(modes.includes(mode), 'Expected a single mode from ' + modes.join(', '))
  const result = {
    mode, stage: 'start', passed: false, instrumented: faults.includes(mode),
    mainSha256: sha(fs.readFileSync(path.join(__dirname, '../out/main/index.js'))),
    exits: [], posts: [], authority: [], modes: [], unexpected: 0
  }
  const server = provider(result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-approval-continuity-')), port)
    env.EG_APPROVAL_CASE = mode
    const tasks = (mode === 'two-tasks' ? ['B', 'A'] : ['B'])
      .map(key => ({ key, cwd: path.join(env.USERPROFILE, 'Documents', specimen[key].dir) }))
    await withDesktop(env, result, async (browser, main) => {
      await setup(main, port, tasks, result)
      result.stage = 'open'
      const [t, other] = tasks
      if (other) {
        await select(main, other)
        await detach(browser, main, other)
      }
      await select(main, t)
      await detach(browser, main, t)
      const pages = [main, t.page]
      assert(await send(t.page, t.id, 'B'))
      const receipt = await readCard(pages, t, 'B')
      result.initialFile = fileState(t, 'B', false)
      if (result.instrumented) await fault(main, t, pages, receipt, result, env)
      else await temporary(main, t, pages, receipt, result, other)
    }, __filename)
    assert(result.posts.every(p => p.fileTool && !p.auth))
    assert.equal(result.unexpected, 0)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    delete result.windows
    result.failure = { type: error.name, line: error.stack?.match(/approval-continuity-loopback-required\.cjs:(\d+)/)?.[1] }
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log(JSON.stringify(result, null, 2))
  }
}

if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT === __filename) {
  if (faults.includes(process.env.EG_APPROVAL_CASE)) injectFault()
  desktop()
} else run().catch(() => { process.exitCode = 1 })
