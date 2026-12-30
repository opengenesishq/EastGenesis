#!/usr/bin/env node
'use strict'

// Build first. node scripts/chat-revision-interrupted-loopback-required.cjs [chat|responses|anthropic|all] [new output dir] [first-run]
// Anthropic normally uses a previously saved synthetic connection. Pass first-run
// to check the extra case of a hard exit during initial credential storage.
// Terminate ONLY the child returned by spawn below, in a fresh temporary profile.
// The revision test stops after a real text delta but before a completion event.
// The separate first-save test also exercises the instant a save is acknowledged.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { setTimeout: pause } = require('node:timers/promises')
const { profileEnvironment, listen, withDesktop, element, click, observe } = require('./session-restart-loopback-required.cjs')
const { model, editDraft, markers, editor, sendEdit, sha256, before, provider, configureFixture, seed, attachTask,
  checkpoints, openEdit, replaceInput, snapshot, draftMatches, takeDraft, cancelEdit, ordinaryFollowup, ledger } =
  require('./chat-revision-failure-loopback-required.cjs')

const allowed = ['chat', 'responses', 'anthropic']
const wait = { timeout: 12000, polling: 80 }

async function cutOffDesktop(env, run, beforeInterruption) {
  const puppeteer = require('puppeteer-core')
  const address = net.createServer()
  const port = await listen(address)
  await new Promise(resolve => address.close(resolve))
  const entry = require.resolve('./session-restart-loopback-required.cjs')
  const child = spawn(require('electron'), [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-gpu', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port,
    '--user-data-dir=' + env.CAOGEN_USER_DATA_DIR, '--force-device-scale-factor=1', entry
  ], { env: { ...env, EG_DESKTOP_SCRIPT: entry }, cwd: env.USERPROFILE,
    windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  const exited = once(child, 'exit')
  let browser
  try {
    const url = 'http://127.0.0.1:' + port
    const deadline = Date.now() + 20000
    while (child.exitCode === null && Date.now() < deadline) {
      try { if ((await fetch(url + '/json/version')).ok) break } catch {}
      await pause(100)
    }
    assert(child.exitCode === null && Date.now() < deadline, 'Isolated desktop not ready')
    browser = await puppeteer.connect({ browserURL: url, defaultViewport: null })
    const target = await browser.waitForTarget(t => t.type() === 'page' && t.url().startsWith('file:'), { timeout: 20000 })
    const primary = await target.page()
    await element(primary, '.app')
    await beforeInterruption(browser, primary)
    run.stage = 'interrupt'
    assert.equal(child.kill('SIGKILL'), true)
    const [code, signal] = await exited
    run.interruption = { code, signal, requested: 'SIGKILL' }
    assert(signal === 'SIGKILL' || (typeof code === 'number' && code !== 0))
  } finally {
    await browser?.disconnect()
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await exited
    }
  }
}

async function inspectStartup(page, id) {
  return page.evaluate(async id => {
    const api = window.agentDesk
    const active = await api.listSessions()
    const history = await api.listHistory()
    const snapshots = await api.listTaskSnapshots()
    const providers = await api.listProviders()
    const errors = [...document.querySelectorAll('.sidebar-empty,.notice-error,.message-revision-error,[role=alert]')]
      .map(node => node.innerText).join(' ')
    const words = ['模型', '核对', '对账', '重试', '额度', '恢复', '重发', '运行', '拒绝', '失败',
      '会话', '提供商', '密钥', '服务', '配置', '权限', '凭据', '请求', 'Provider', 'ModelAttempt',
      'API', 'session', 'active', 'policy', 'snapshot', 'integrity', 'ledger', '解密', '迁移', '绑定',
      '不可用', '不可解密', '密钥', '冷却', '预算', '授权', '缺少', '设备', '存储', '请检查', '重新确认']
    return {
      providers: providers.map(item => ({ ready: item.ready, available: item.credentialSelectable,
        storage: item.credentialStorage, blocked: item.credentialBlockedCode ?? null })),
      active: active.length, same: active.some(item => item.id === id),
      history: history.length, listed: history.some(item => item.id === id),
      snapshots: snapshots.filter(item => item.sessionId === id).map(item => item.run?.status || 'no-run'),
      card: Boolean(document.querySelector('[data-session-id="' + id + '"] .session-card-open')),
      composer: Boolean(document.querySelector('.composer-input')),
      recovery: Boolean(document.querySelector('[data-sidebar-action=recovery-center]')),
      errorWords: words.filter(word => errors.includes(word))
    }
  }, id)
}

async function readAttempts(dir) {
  const SQL = await require('sql.js')()
  const db = new SQL.Database(fs.readFileSync(path.join(dir, 'task-snapshots.db')))
  try {
    const [rows] = db.exec('SELECT protocol, status, outcome FROM model_attempts ORDER BY started_at')
    return rows.values.map(([protocol, status, outcome]) => ({ protocol, status, outcome }))
  } finally {
    db.close()
  }
}

async function inspectPending(page, id) {
  return page.evaluate(async id => {
    const api = window.agentDesk
    const all = await api.listModelAttemptReconciliations()
    const here = all.filter(entry => entry.sessionId === id)
    return { total: all.length, current: here.length, started: here.filter(item => item.attempt.status === 'started').length,
      interrupted: here.filter(item => item.interruptedRevision).length }
  }, id)
}

async function cancelUnknownRequest(page, identity, run) {
  run.stage = 'pending-billing'
  const pending = await inspectPending(page, identity.id)
  run.pendingReview = pending
  if (pending.current !== 1 || pending.total !== 1 || pending.started !== 1) {
    run.gaps.push('missing-pending-review')
    return
  }
  if (pending.interrupted !== 1) run.gaps.push('missing-interruption-marker')
  // Explicitly test the main-process gate too. A disabled button alone is insufficient.
  run.stage = 'retry-barrier'
  run.forbiddenRetry = await page.evaluate(async id => {
    const api = window.agentDesk
    const rows = await api.listModelAttemptReconciliations()
    const row = rows.find(item => item.sessionId === id)
    if (!row || row.attempt.status !== 'started') return false
    const { id: attemptId, revision } = row.attempt
    try {
      await api.resolveModelAttemptReconciliation(attemptId, revision, 'retry_authorized')
      return false
    } catch {
      return (await api.listModelAttemptReconciliations()).some(item =>
        item.attempt.id === attemptId && item.attempt.revision === revision && item.attempt.status === 'started')
    }
  }, identity.id)
  assert.equal(run.forbiddenRetry, true, 'Interrupted request may replay after opening history')
  // An ordinary send is not an authorization to repeat the interrupted request.
  run.stage = 'ordinary-send-barrier'
  const rejected = await page.evaluate(async id => {
    try { return await window.agentDesk.sendMessage(id, 'BARRIER-CHECK-990') === false }
    catch (error) { return /ModelAttempt|核对|恢复/.test(String(error)) }
  }, identity.id)
  const stillOpen = await inspectPending(page, identity.id)
  run.blockedUntilReview = rejected && stillOpen.started === 1 && run.requests.length === run.beforeRestart
  if (!run.blockedUntilReview) run.gaps.push('early-send')
  run.stage = 'recovery-center'
  const center = '[data-sidebar-action=recovery-center]'
  await element(page, center)
  await click(page, center)
  const cancel = '.model-attempt-recovery-row .task-recovery-actions button:last-child'
  await element(page, cancel)
  const correct = await page.$$eval(cancel, nodes => nodes.length === 1 && !nodes[0].disabled &&
    nodes[0].innerText.trim() === '取消本次请求' && !!nodes[0].closest('.model-attempt-recovery-panel'))
  assert(correct, 'Explicit cancellation action missing')
  run.reviewVisible = await page.$eval('.model-attempt-recovery-panel', node =>
    ['模型请求结果未知', '禁止自动重放', '已恢复原对话', '取回', '费用'].every(part => node.innerText.includes(part)))
  run.retryDisabled = await page.$$eval('.model-attempt-recovery-row .task-recovery-actions button',
    nodes => !nodes.some(node => node.innerText.trim() === '授权重试' && !node.disabled))
  if (!run.reviewVisible || !run.retryDisabled) run.gaps.push('review-warning')
  run.stage = 'cancel-pending'
  await click(page, cancel)
  await page.waitForFunction(async () => (await window.agentDesk.listModelAttemptReconciliations()).length === 0, wait)
  await pause(200)
  if (await page.$('.task-recovery-drawer-close')) {
    await element(page, '.task-recovery-drawer-close:not(:disabled)')
    await click(page, '.task-recovery-drawer-close')
  }
  const after = await inspectPending(page, identity.id)
  run.afterCancel = { ...after, extraRequests: run.requests.length - run.beforeRestart }
  if (after.started || run.afterCancel.extraRequests) run.gaps.push('unexpected-replay')
}

async function runCase(protocol, dir, firstRun, inspectConnection) {
  const sample = protocol === 'anthropic' ? randomUUID() : undefined
  const run = { protocol, mode: 'interrupt', passed: false, stage: 'setup', requests: [], unexpected: 0, exits: [], gaps: [] }
  const server = provider(run, sample)
  let identity, keys, env
  try {
    const port = await listen(server)
    env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-revision-interrupted-')), port)
    const config = { port, protocol, sample, model, cwd: path.join(env.USERPROFILE, 'Documents') }
    const configure = async primary => {
      config.providerId = await configureFixture(primary, config)
      await inspectConnection?.(primary, config.providerId, run, 'saved')
    }
    run.savedConnection = protocol === 'anthropic' && !firstRun
    if (run.savedConnection) {
      run.stage = 'saved-connection'
      await withDesktop(env, run, (_browser, primary) => configure(primary))
      assert.equal(run.requests.length, 0)
    }
    await cutOffDesktop(env, run, async (browser, primary) => {
      run.stage = 'seed'
      if (inspectConnection && !config.providerId) await configure(primary)
      identity = await seed(primary, config, run)
      const task = await attachTask(browser, primary, identity.id)
      keys = await checkpoints(task, identity.id)
      run.before = await snapshot(task, identity)
      assert.equal(run.before.readback, before)
      run.stage = 'wait-for-first-delta'
      await openEdit(task)
      await replaceInput(task, editor, editDraft)
      await observe(task, identity.id)
      run.intent = 'edit'
      await click(task, sendEdit)
      await task.waitForFunction(() => window.egObserved.some(event => event.kind === 'text-delta'), wait)
      run.pending = await snapshot(task, identity)
      assert.equal(run.pending.status, 'running')
      run.liveRecoveryHidden = (await inspectPending(task, identity.id)).total === 0
      if (!run.liveRecoveryHidden) run.gaps.push('live-attempt-visible')
      assert(!run.pending.events.includes('turn-result'))
      assert.equal(run.requests.length, 3)
      assert.equal(run.requests[2].seen, '110010000')
      assert(run.requests[2].exactEdit)
      await inspectConnection?.(primary, config.providerId, run, 'delta')
    })
    run.beforeRestart = run.requests.length
    run.atInterruption = await readAttempts(env.CAOGEN_USER_DATA_DIR)
    if (run.atInterruption.map(item => item.status).join(',') !== 'succeeded,succeeded,started') {
      run.gaps.push('attempt-not-recorded')
    }
    run.stage = 'restart'
    await pause(450)
    await withDesktop(env, run, async (_browser, primary) => {
      run.stage = 'history-list'
      const card = '[data-session-id="' + identity.id + '"] .session-card-open'
      run.startup = await inspectStartup(primary, identity.id)
      run.startupReview = await inspectPending(primary, identity.id)
      if (run.startupReview.started !== 1) run.gaps.push('startup-recovery')
      await inspectConnection?.(primary, config.providerId, run, 'restarted')
      run.stage = 'history-card'
      await element(primary, card)
      run.stage = 'open-history'
      await click(primary, card)
      run.stage = 'opened-composer'
      try {
        await element(primary, '.composer-input')
      } finally {
        run.opened = await inspectStartup(primary, identity.id)
        await inspectConnection?.(primary, config.providerId, run, 'opened')
      }
      run.stage = 'restored-dialogue'
      await pause(500)
      run.restored = await snapshot(primary, identity)
      const state = run.restored
      if (!state.same) run.gaps.push('session-identity')
      if (state.readback !== before || state.visible !== before) run.gaps.push('original-dialogue')
      if (!state.originalEditable) run.gaps.push('original-editor')
      if (state.rollback !== 1 || state.interruptionCount !== 1) run.gaps.push('audit-rollback')
      if (!state.interruptionNotice || !state.recoveredNotice) run.gaps.push('interruption-notice')
      run.stage = 'draft'
      run.draft = await draftMatches(primary, identity.id, keys[1], editDraft)
      if (!run.draft) run.gaps.push('failed-draft')
      if (state.originalEditable && run.draft) {
        await takeDraft(primary)
        await cancelEdit(primary)
        run.recoveredAndCancelled = true
      }
      run.onRestart = run.requests.length - run.beforeRestart
      if (run.onRestart) run.gaps.push('auto-request')
      await cancelUnknownRequest(primary, identity, run)
      if (run.afterCancel) {
        run.draftAfterCancel = await draftMatches(primary, identity.id, keys[1], editDraft)
        if (!run.draftAfterCancel) run.gaps.push('cancellation-lost-draft')
      }
      if (!['idle', 'error'].includes(state.status)) run.gaps.push('session-not-ready')
      else {
        await ordinaryFollowup(primary, identity, run)
        const [first, second, edit, next] = run.requests
        const fullHistory = next?.seen === '111100010' && next.previous === 'none'
        // Normal turns can share a Responses cursor, but a rollback plus a
        // crash must replay the verified visible prefix, never a remote cursor.
        const validSecond = second.status === 200 && (
          (protocol === 'responses' && second.previous === 'keep' && second.seen === '001000000') ||
          (second.previous === 'none' && second.seen === '111000000'))
        run.context = fullHistory ? 'full-history' : 'unverified'
        if (first.seen !== '100000000' || first.previous !== 'none' || first.status !== 200 ||
          edit.previous !== 'none' || !validSecond || !fullHistory || !run.last.same ||
          run.last.status !== 'idle' || run.last.readback !== '111100011' || run.last.visible !== '111100011' ||
          run.last.interruptionCount !== 1 || run.last.draftInComposer) run.gaps.push('followup-context')
      }
    })
    run.stage = 'ledger'
    run.ledger = await ledger(env.CAOGEN_USER_DATA_DIR, identity.sdk)
    const active = run.ledger.filter(row => row.current)
    if (active.length !== 1 || active[0].seen !== '111100011' || run.ledger[0].seen !== before ||
        !run.ledger.some(row => !row.current && row.seen === '110010000')) run.gaps.push('active-ledger')
    run.afterRestart = await readAttempts(env.CAOGEN_USER_DATA_DIR)
    if (run.afterRestart.map(item => item.status).join(',') !== 'succeeded,succeeded,cancelled,succeeded') {
      run.gaps.push('attempt-settlement')
    }
    assert.deepEqual(run.exits, run.savedConnection ? [0, 0] : [0])
    if (run.unexpected || run.requests.map(item => item.target).join(',') !== 'keep,replace,edit,next' ||
      !run.requests.every(req => req.expected && !req.privateInputSent && req.stream && req.authMatches)) {
      run.gaps.push('unexpected-request')
    }
    run.stage = 'complete'
    run.passed = run.gaps.length === 0
  } catch (error) {
    run.error = error.code === 'ERR_ASSERTION' ? 'AssertionError' : error.name
  } finally {
    if (env && identity) {
      run.afterRestart ??= await readAttempts(env.CAOGEN_USER_DATA_DIR).catch(() => [])
      run.ledger ??= await ledger(env.CAOGEN_USER_DATA_DIR, identity.sdk).catch(() => [])
    }
    delete run.windows
    if (!run.passed) process.exitCode = 1
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    const report = JSON.stringify(run, null, 2) + '\n'
    assert(!sample || !report.includes(sample), 'Refusing to log a test credential')
    fs.writeFileSync(path.join(dir, protocol + '-interrupt.json'), report, { flag: 'wx' })
    console.log(run.passed ? 'PASS' : 'FAIL', protocol, run.stage, run.gaps.join(','), run.error || '')
  }
  return run
}

async function main() {
  const selected = process.argv[2] ?? 'all'
  const firstRun = process.argv[4] === 'first-run'
  assert(firstRun || process.argv[4] === undefined)
  const protocols = selected === 'all' ? allowed : [selected]
  assert(protocols.every(name => allowed.includes(name)))
  const dir = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'eg-interrupt-results-'))
  fs.mkdirSync(dir, { recursive: true })
  const files = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html',
    'src/main/task/conversation-ledger-store.ts', 'src/main/task/conversation-ledger-archive.ts',
    'src/main/transcript.ts', 'src/main/sessionManager.ts', 'src/main/openaiEngine.ts', 'src/main/anthropicEngine.ts',
    'src/main/task/model-attempt-recovery-gate.ts', 'src/main/task/task-snapshot-recovery-lifecycle.ts',
    'src/main/ipc/task-recovery-handlers.ts', 'src/preload/model-attempt-recovery.ts',
    'src/renderer/src/store.ts', 'src/renderer/src/components/Sidebar.tsx',
    'src/renderer/src/components/useHistoryNavigation.tsx',
    'src/renderer/src/components/TaskRecoveryModal.tsx', 'src/renderer/src/components/ModelAttemptRecoveryPanel.tsx',
    'src/main/ipc/interactive-mutation-handlers.ts', 'src/renderer/src/components/MessageItem.tsx',
    'scripts/chat-revision-failure-loopback-required.cjs', 'scripts/chat-revision-interrupted-loopback-required.cjs',
    'scripts/session-restart-loopback-required.cjs']
  const manifest = { markers, protocols, node: process.version, electron: require('electron/package.json').version,
    sha256: Object.fromEntries(files.map(name => [name, sha256(name)])) }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  for (const protocol of protocols) await runCase(protocol, dir, firstRun)
  console.log('Evidence:', dir)
}

if (require.main === module) main().catch(error => { console.error(error.name, error.code); process.exitCode = 1 })
else module.exports = { cutOffDesktop, readAttempts, runCase }
