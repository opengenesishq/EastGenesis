#!/usr/bin/env node
'use strict'

// After building, run node scripts/offline-history-loopback-required.cjs [empty output directory].
// Save a synthetic connection and exit cleanly. Next, interrupt only our own
// Electron child after a real text delta. On the following launch, temporarily
// report storage unavailable. No real services, profiles or clipboard writes.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { desktop, profileEnvironment, listen, withDesktop, element, click, observe } =
  require('./session-restart-loopback-required.cjs')
const { model, editDraft, markers, editor, sendEdit, sha256, before, provider, configureFixture,
  seed, attachTask, checkpoints, openEdit, replaceInput, snapshot, draftMatches, takeDraft, cancelEdit, ledger } =
  require('./chat-revision-failure-loopback-required.cjs')
const { cutOffDesktop, readAttempts } = require('./chat-revision-interrupted-loopback-required.cjs')

const wait = { timeout: 12000, polling: 80 }
const unsent = 'UNSENT-COMPOSER-883'
const welcome = '.welcome-composer-input'
const statuses = ['succeeded', 'succeeded', 'started']
const gate = env => path.join(env.TEMP, 'restore-synthetic-storage')

// Only this fixture's second launch uses this entry point. The original
// availability check is restored, never forced to true. No key data is touched.
function offlineDesktop() {
  const env = process.env
  const base = path.dirname(env.CAOGEN_USER_DATA_DIR)
  assert(process.send && env.EG_DESKTOP_SCRIPT === __filename && path.basename(base).startsWith('eg-offline-history-'))
  assert(env.TEMP === path.join(base, 'TEMP') && env.CAOGEN_USER_DATA_DIR === path.join(base, 'CAOGEN_USER_DATA_DIR'))
  assert(!fs.existsSync(gate(env)))
  const { safeStorage } = require('electron')
  const available = safeStorage.isEncryptionAvailable.bind(safeStorage)
  safeStorage.isEncryptionAvailable = () => fs.existsSync(gate(env)) && available()
  desktop()
}

async function action(page, selector) {
  await element(page, selector)
  await click(page, selector)
}

function checked(run, name, values) {
  run.checks[name] = values
  assert(Object.values(values).every(value => value === true), name)
  console.log('PASS', name)
}

async function checkState(page, run, identity, name, state) {
  run.stage = name
  const flags = await page.evaluate(async ({ identity, state }) => {
    const api = window.agentDesk
    const sessions = await api.listSessions()
    const entries = (await api.listHistory()).filter(item => item.id === identity.id)
    const providers = await api.listProviders()
    const original = providers.find(item => item.id === identity.providerId)
    const rows = await api.listModelAttemptReconciliations()
    const pending = rows[0]
    return {
      originalHistory: entries.length === 1 && entries[0].sdkSessionId === identity.sdk &&
        entries[0].providerId === identity.providerId,
      sessionCountAndIdentity: state === 'live'
        ? sessions.length === 1 && sessions[0].id === identity.id && sessions[0].sdkSessionId === identity.sdk &&
          sessions[0].providerId === identity.providerId
        : sessions.length === 0,
      originalConnection: providers.length === 1 && original?.name === 'Edit fixture' && original.apiKeys?.length === 1,
      storageState: state === 'offline'
        ? original?.ready === false && original.credentialSelectable === false &&
          original.credentialBlockedCode === 'unreadable' && original.credentialStorage === 'unavailable'
        : original?.ready === true && original.credentialSelectable === true && original.credentialStorage === 'encrypted',
      pendingReview: rows.length === 1 && pending.sessionId === identity.id && pending.attempt.status === 'started' &&
        pending.interruptedRevision === true
    }
  }, { identity, state })
  checked(run, name, { ...flags, noReplay: run.requests.length === 3 && run.unexpected === 0 })
}

async function interrupt(env, run, config) {
  let identity
  run.stage = 'start-interrupted-run'
  await cutOffDesktop(env, run, async (browser, page) => {
    run.stage = 'two-original-turns'
    identity = await seed(page, config, run)
    identity.providerId = config.providerId
    const task = await attachTask(browser, page, identity.id)
    identity.keys = await checkpoints(task, identity.id)
    const initial = await snapshot(task, identity)
    checked(run, 'original', {
      twoReplies: initial.same && initial.readback === before && initial.status === 'idle',
      noOfflineViewOfLiveTask: await task.evaluate(async id => await window.agentDesk.readOfflineHistory(id) === null, identity.id)
    })
    run.stage = 'first-delta'
    await openEdit(task)
    await replaceInput(task, editor, editDraft)
    await observe(task, identity.id)
    run.intent = 'edit'
    await click(task, sendEdit)
    await task.waitForFunction(() => window.egObserved.some(event => event.kind === 'text-delta'), wait)
    const pending = await snapshot(task, identity)
    checked(run, 'beforeInterruption', {
      inProgress: pending.status === 'running' && !pending.events.includes('turn-result'),
      exactEdit: run.requests.length === 3 && run.requests[2].exactEdit && run.requests[2].seen === '110010000'
    })
  })
  run.stage = 'interrupted-database'
  run.beforeRestart = await readAttempts(env.CAOGEN_USER_DATA_DIR)
  assert.deepEqual(run.beforeRestart.map(item => item.status), statuses)
  return identity
}

async function checkRecord(page, run, identity) {
  run.stage = 'read-only-ipc'
  const flags = await page.evaluate(async ({ identity, markers, editDraft }) => {
    const api = window.agentDesk
    const view = await api.readOfflineHistory(identity.id)
    const messages = view?.messages || []
    return {
      owned: view?.sessionId === identity.id && view.sdkSessionId === identity.sdk && view.providerId === identity.providerId,
      complete: view?.truncated === false && view.pendingReview === true,
      onlyOriginalTurns: messages.length === 4 && messages.every((item, i) =>
        item.role === (i % 2 ? 'assistant' : 'user') && item.text === markers[i]),
      onlyOriginalQuestionHasDraft: messages.length === 4 && messages.every((item, i) =>
        item.revisionDraft === (i === 2 ? editDraft : undefined)),
      unknownRejected: await api.readOfflineHistory('absent-history-record') === null,
      malformedRejected: await api.readOfflineHistory(' ' + identity.id) === null
    }
  }, { identity, markers, editDraft })
  checked(run, 'readOnlyIpc', flags)
}

async function openRecord(page, run, identity, name) {
  run.stage = name
  await action(page, '[data-session-id="' + identity.id + '"] .session-card-open')
  await element(page, '[data-offline-retry]:not(:disabled)')
  const flags = await page.evaluate(({ id, markers, unsent }) => {
    const overlay = document.querySelector('[data-offline-history]')
    const rows = [...overlay.querySelectorAll('[data-offline-message]')]
    const note = overlay.querySelector('.offline-history-note')?.innerText || ''
    const draft = overlay.querySelector('[data-offline-draft]')
    return {
      original: overlay.dataset.offlineHistory === id && document.querySelectorAll('[data-offline-history]').length === 1,
      warning: ['只读', 'Edit fixture', '费用', '待核对', '不会自动重发'].every(word => note.includes(word)),
      onlyOriginalTurns: rows.length === 4 && rows.every((node, i) =>
        node.dataset.offlineMessage === (i % 2 ? 'assistant' : 'user') && node.querySelector(':scope > p')?.innerText === markers[i]),
      draftCollapsed: !!draft && !draft.open && rows[2]?.contains(draft) && !overlay.innerText.includes(markers[4]),
      noLiveControls: !document.querySelector('.composer-input,.message-edit-input') &&
        !overlay.querySelector('input,textarea,[contenteditable=true],[data-composer-action=send]'),
      unsentUnchanged: document.querySelector('.welcome-composer-input')?.value === unsent
    }
  }, { id: identity.id, markers, unsent })
  checked(run, name, flags)
}

async function inspectDraft(page, run) {
  run.stage = 'recover-offline-draft'
  await action(page, '[data-offline-draft] > summary')
  await element(page, '[data-offline-draft][open] [data-offline-draft-text]')
  checked(run, 'draft', await page.evaluate(({ text, unsent }) => ({
    exactMultilineDraft: document.querySelector('[data-offline-draft-text]')?.textContent === text,
    copyOffered: !!document.querySelector('[data-offline-copy]:not(:disabled)'),
    unsentUnchanged: document.querySelector('.welcome-composer-input')?.value === unsent,
    noInsertion: !document.querySelector('.composer-input,.message-edit-input') &&
      ![...document.querySelectorAll('textarea,input')].some(input => input.value.includes(text))
  }), { text: editDraft, unsent }))
}

async function reviewRequest(page, run, identity) {
  run.stage = 'open-pending-review'
  await action(page, '[data-offline-review]:not(:disabled)')
  await element(page, '.model-attempt-recovery-row')
  checked(run, 'pendingControls', await page.evaluate(id => {
    const panel = document.querySelector('.model-attempt-recovery-panel')
    const buttons = [...panel.querySelectorAll('button')]
    return {
      sameOnlyPendingRequest: panel.querySelectorAll('.model-attempt-recovery-row').length === 1 &&
        panel.innerText.includes(id) && !document.querySelector('[data-offline-history]'),
      warnsAboutFees: ['模型请求结果未知', '禁止自动重放', '费用'].every(part => panel.innerText.includes(part)),
      replayDisabled: buttons.some(button => button.innerText.trim() === '授权重试' && button.disabled),
      cancelAvailable: buttons.some(button => button.innerText.trim() === '取消本次请求' && !button.disabled)
    }
  }, identity.id))
  await action(page, '.task-recovery-drawer-close:not(:disabled)')
  await page.waitForFunction(() => !document.querySelector('.task-recovery-drawer'), wait)
}

async function inspectSettings(page, run, port) {
  run.stage = 'open-original-settings'
  await action(page, '[data-offline-settings]:not(:disabled)')
  await element(page, '.provider-editor [data-provider-field=api-key]')
  checked(run, 'settings', await page.evaluate(({ port, model }) => {
    const form = document.querySelector('.provider-editor')
    const field = key => form.querySelector('[data-provider-field="' + key + '"]')
    const key = field('api-key')
    return {
      editMode: form.querySelector('.provider-editor-title')?.innerText.includes('编辑') === true &&
        !document.querySelector('[data-offline-history]'),
      sameOriginal: field('name').value === 'Edit fixture' && field('engine').value === 'anthropic' &&
        field('base-url').value === 'http://127.0.0.1:' + port + '/v1' && field('models').value.includes(model),
      noSecret: key.type === 'password' && !key.value
    }
  }, { port, model }))
  await action(page, '.settings-page-back:not(:disabled)')
  await element(page, welcome)
}

async function recover(page, run, identity, env) {
  run.stage = 'restore-storage'
  fs.writeFileSync(gate(env), 'ready', { flag: 'wx' })
  await checkState(page, run, identity, 'availableButNotOpened', 'available')
  assert(await page.evaluate(async id => await window.agentDesk.readOfflineHistory(id) === null, identity.id))
  run.stage = 'retry-after-restoring-storage'
  await action(page, '[data-offline-retry]:not(:disabled)')
  await element(page, '.composer-input')
  await page.waitForFunction(marker => !document.querySelector('[data-offline-history]') &&
    document.querySelector('.chat-scroll')?.innerText.includes(marker), wait, markers[3])
  const restored = await snapshot(page, identity)
  checked(run, 'restored', {
    same: restored.same && ['idle', 'error'].includes(restored.status),
    fullOriginalTurns: restored.visible === before && restored.readback === before,
    oneInterruptedRevision: restored.rollback === 1 && restored.interruptionCount === 1,
    noAutoInsertion: !restored.draftInComposer && await page.$eval('.composer-input', node => node.value === ''),
    exactDraft: await draftMatches(page, identity.id, identity.keys[1], editDraft)
  })
  run.stage = 'recover-live-draft'
  await takeDraft(page)
  await cancelEdit(page)
  assert(await draftMatches(page, identity.id, identity.keys[1], editDraft))
  await checkState(page, run, identity, 'afterRecovery', 'live')
}

async function offline(page, run, config, identity, env) {
  await checkState(page, run, identity, 'afterRestart', 'offline')
  await checkRecord(page, run, identity)
  run.stage = 'unsent-home-draft'
  await element(page, welcome)
  await replaceInput(page, welcome, unsent)
  await openRecord(page, run, identity, 'openFromSidebar')
  await inspectDraft(page, run)
  await checkState(page, run, identity, 'afterDraft', 'offline')

  run.stage = 'retry-while-unavailable'
  await action(page, '[data-offline-retry]:not(:disabled)')
  await element(page, '.offline-history-alert')
  checked(run, 'retryOffline', await page.evaluate(({ unsent, text }) => ({
    explanation: document.querySelector('.offline-history-alert')?.innerText.includes('未发送任何消息') === true,
    stillReadable: document.querySelectorAll('[data-offline-message]').length === 4 &&
      document.querySelector('[data-offline-draft-text]')?.textContent === text,
    noInsertion: document.querySelector('.welcome-composer-input')?.value === unsent && !document.querySelector('.composer-input')
  }), { unsent, text: editDraft }))
  await checkState(page, run, identity, 'afterRetry', 'offline')
  await reviewRequest(page, run, identity)
  await openRecord(page, run, identity, 'afterReview')
  await inspectSettings(page, run, config.port)
  await checkState(page, run, identity, 'afterSettings', 'offline')
  await openRecord(page, run, identity, 'backFromSettings')
  await recover(page, run, identity, env)
}

function saveManifest(dir) {
  const root = path.resolve(__dirname, '..')
  const assets = fs.readdirSync(path.join(root, 'out/renderer/assets')).filter(name => /^index-/.test(name))
  const names = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html',
    'out/main/desktop.js', 'src/main/launcher.ts', 'electron.vite.config.ts',
    'src/main/security/windows-storage-startup.ts', 'src/main/security/storage-sample.ts',
    ...fs.readdirSync(path.join(root, 'out/main/chunks')).map(name => 'out/main/chunks/' + name),
    ...assets.map(name => 'out/renderer/assets/' + name),
    'src/main/index.ts', 'src/main/security/protected-storage-runtime.ts', 'src/main/activity/offline-history.ts',
    'src/main/activity/recent-conversation.ts', 'src/main/ipc/activity-handlers.ts', 'src/preload/index.ts',
    'src/shared/types.ts', 'src/main/task/conversation-ledger-store.ts', 'src/main/task/conversation-ledger-archive.ts',
    'src/renderer/src/components/Sidebar.tsx', 'src/renderer/src/components/OfflineHistoryDialog.tsx',
    'src/renderer/src/components/useHistoryNavigation.tsx',
    'src/renderer/src/components/offline-history.css', 'src/renderer/src/components/settings/useProviderRecoverySettings.ts',
    'scripts/session-restart-loopback-required.cjs', 'scripts/chat-revision-failure-loopback-required.cjs',
    'scripts/chat-revision-interrupted-loopback-required.cjs', 'scripts/offline-history-loopback-required.cjs']
  const manifest = { platform: process.platform, node: process.version, electron: require('electron/package.json').version,
    sha256: Object.fromEntries(names.map(name => [name, sha256(name)])) }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
}

async function main() {
  assert(process.argv.length <= 3)
  const output = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'eg-offline-results-'))
  fs.mkdirSync(output, { recursive: true })
  assert.equal(fs.readdirSync(output).length, 0, 'Use a new output directory')
  saveManifest(output)
  const run = { protocol: 'anthropic', mode: 'interrupt', passed: false, stage: 'setup',
    checks: {}, requests: [], unexpected: 0, exits: [] }
  const sample = randomUUID()
  const server = provider(run, sample)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-offline-history-'))
  let identity, config
  try {
    const port = await listen(server)
    const env = profileEnvironment(profile, port)
    config = { model, port, protocol: run.protocol, sample, cwd: path.join(env.USERPROFILE, 'Documents') }
    run.stage = 'prepare-and-quit'
    await withDesktop(env, run, async (_browser, page) => {
      config.providerId = await configureFixture(page, config)
      assert(await page.evaluate(async () => (await window.agentDesk.listProviders())[0].credentialStorage === 'encrypted'))
    })
    assert.equal(run.requests.length, 0)
    identity = await interrupt(env, run, config)
    run.stage = 'start-offline'
    await withDesktop(env, run, (_browser, page) => offline(page, run, config, identity, env), __filename)
    run.stage = 'final-database'
    run.afterRestart = await readAttempts(env.CAOGEN_USER_DATA_DIR)
    run.ledger = await ledger(env.CAOGEN_USER_DATA_DIR, identity.sdk)
    assert.deepEqual(run.beforeRestart, run.afterRestart)
    assert.deepEqual(run.ledger.filter(row => row.current).map(row => row.seen), [before])
    assert(run.ledger.some(row => !row.current && row.seen === '110010000'))
    assert.deepEqual(run.exits, [0, 0])
    assert.deepEqual(run.requests.map(item => item.target), ['keep', 'replace', 'edit'])
    assert(run.requests.every(item => item.authMatches && item.expected && item.stream && !item.privateInputSent))
    assert.equal(run.unexpected, 0)
    run.stage = 'complete'
    run.passed = true
  } catch (error) {
    run.error = ['AssertionError', 'TimeoutError', 'TypeError'].includes(error.name) ? error.name : 'Error'
    process.exitCode = 1
  } finally {
    delete run.windows
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    const report = JSON.stringify(run, null, 2) + '\n'
    for (const value of [sample, config?.providerId, profile, identity?.id, identity?.sdk]) {
      if (value) assert(!report.includes(value))
    }
    fs.writeFileSync(path.join(output, 'summary.json'), report, { flag: 'wx' })
    console.log(run.passed ? 'PASS' : 'FAIL', run.stage, 'POST', run.requests.length, 'unexpected', run.unexpected, run.error || '')
    if (!process.argv[2]) console.log('Temporary results:', path.basename(output))
  }
}

if (process.versions.electron) offlineDesktop()
else if (require.main === module) main().catch(error => { console.error(error.name, error.code); process.exitCode = 1 })
