#!/usr/bin/env node
'use strict'

// Build first. node scripts/chat-revision-failure-loopback-required.cjs [all|chat-eof,responses-retry,...] [new output dir]
// The original twelve cases check the next *ordinary* turn. Three extra cases
// require an explicit retry, two live windows and a second restart.
// The existing desktop fixture denies non-loopback traffic and starts a new profile
// for each case. Anthropic requires a credential, so only an ephemeral random value
// is accepted by the fixture. No request bodies, tokens or session IDs are logged.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const { createServer } = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { profileEnvironment, listen, withDesktop, element, click, observe } = require('./session-restart-loopback-required.cjs')

const root = path.resolve(__dirname, '..')
const model = 'eg-local-only'
const markers = ['KEEP-Q-110', 'KEEP-A-111', 'REPLACE-Q-220', 'REPLACE-A-221', 'EDIT-Q-330', 'EDIT-A-331',
  'PARTIAL-444', 'NEXT-Q-550', 'NEXT-A-551']
const before = '111100000'
const updated = '110011000'
const protocols = { chat: '/v1/chat/completions', responses: '/v1/responses', anthropic: '/v1/messages' }
const modes = ['ok', '503', 'drop', 'eof', 'retry']
const retryFailures = { chat: '503', responses: 'drop', anthropic: 'eof' }
const editDraft = markers[4] + '\n请保留第二稿，逐项核对。'
const newDraft = 'UNSENT-EDIT-882'
const newQuestion = 'UNSENT-COMPOSER-883'
const editor = '.message-edit-input'
const recovery = '.message-edit [data-recover-revision]'
const sendEdit = '.message-edit .message-action-primary'
const ready = { timeout: 8000, polling: 80 }
const cases = Object.keys(protocols).flatMap(key => modes.map(mode => key + '-' + mode))
const sha256 = name => createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')

function provider(run, sample) {
  const { protocol, mode } = run
  return createServer(async (req, res) => {
    const auth = req.headers.authorization || req.headers['x-api-key']
    const authMatches = sample ? auth === sample || auth === 'Bearer ' + sample : !auth
    if (!authMatches || req.method !== 'POST' || req.url !== protocols[protocol]) {
      run.unexpected++
      res.writeHead(400).end()
      return
    }
    const parts = []
    for await (const part of req) parts.push(part)
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'))
    const wire = JSON.stringify(body.input ?? body.messages)
    const seen = markers.map(marker => wire.split(marker).length - 1)
    const edited = run.requests.some(item => item.target === 'edit')
    const target = seen[7] ? 'next' : seen[4] ? (edited ? 'retry' : 'edit') : seen[2] ? 'replace' : 'keep'
    const previous = ['keep', 'replace', 'edit', 'retry'].find(key => body.previous_response_id === 'resp_' + key)
    const request = {
      target, stream: body.stream, seen: seen.join(''), authMatches, expected: run.intent === target,
      privateInputSent: [newDraft, newQuestion, 'BARRIER-CHECK-990'].some(value => JSON.stringify(body).includes(value)),
      exactEdit: wire.includes(JSON.stringify(editDraft).slice(1, -1)),
      previous: !body.previous_response_id ? 'none' : previous || 'other'
    }
    // Grant a single POST only immediately before the corresponding action.
    delete run.intent
    run.requests.push(request)
    if (!request.expected || request.privateInputSent) {
      run.unexpected++
      res.writeHead(409).end()
      return
    }
    if (target === 'edit') await pause(180)
    if (target === 'edit' && mode === '503') {
      request.status = 503
      res.writeHead(503, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { type: 'server_error', message: 'Synthetic upstream 503' } }))
      return
    }
    request.status = 200
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    const emit = data => res.write('data: ' + JSON.stringify(data) + '\n\n')
    const broken = target === 'edit' && ['eof', 'drop', 'interrupt'].includes(mode)
    const text = markers[broken ? 6 : { keep: 1, replace: 3, edit: 5, retry: 5, next: 8 }[target]]
    if (protocol === 'anthropic') {
      emit({ type: 'message_start', message: { id: 'msg_' + target, type: 'message', role: 'assistant', content: [],
        model, usage: { input_tokens: 18, output_tokens: 0 } } })
      emit({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
      emit({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } })
    } else if (protocol === 'responses') {
      emit({ type: 'response.output_text.delta', delta: text })
    } else {
      emit({ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] })
    }
    if (broken) {
      if (mode === 'interrupt') return // The separate crash test stops only its own Electron child.
      await pause(300)
      if (mode === 'drop') res.destroy()
      else res.end()
      return
    }
    if (protocol === 'anthropic') {
      emit({ type: 'content_block_stop', index: 0 })
      emit({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
      emit({ type: 'message_stop' })
      res.end()
    } else if (protocol === 'responses') {
      emit({ type: 'response.completed', response: { id: 'resp_' + target, status: 'completed',
        output_text: text, usage: { input_tokens: 18, output_tokens: 10 } } })
      res.end('data: [DONE]\n\n')
    } else {
      emit({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 } })
      res.end('data: [DONE]\n\n')
    }
  })
}

async function configureFixture(page, config) {
  return page.evaluate(async ({ port, protocol, sample, model }) => {
    const api = window.agentDesk
    if ((await api.listSessions()).length || (await api.listProviders()).length) throw Error('Expected an empty profile')
    const engine = protocol === 'anthropic' ? 'anthropic' : 'openai'
    const provider = await api.createProvider({
      name: 'Edit fixture', baseUrl: 'http://127.0.0.1:' + port + '/v1', engine, models: [model],
      ...(sample ? { token: sample } : { authMode: 'none', openaiProtocol: protocol })
    })
    if (!provider.ready) throw Error('Loopback provider not ready')
    await api.updateSettings({ defaultProviderId: provider.id, defaultModel: model, failoverEnabled: false, language: 'zh' })
    return provider.id
  }, config)
}

async function seed(page, config, run) {
  const providerId = config.providerId || await configureFixture(page, config)
  const id = await page.evaluate(async ({ providerId, cwd, protocol, model }) => {
    const api = window.agentDesk
    const engine = protocol === 'anthropic' ? 'anthropic' : 'openai'
    const providers = await api.listProviders()
    const provider = providers.find(entry => entry.id === providerId && entry.ready)
    if (providers.length !== 1 || !provider) throw Error('Loopback provider unavailable')
    const meta = await api.createSession({ cwd, model, engine, providerId: provider.id, routingScope: 'fixed',
      taskStrategy: 'view', title: 'Local edit check', unassigned: true })
    return meta.id
  }, { cwd: config.cwd, protocol: config.protocol, model: config.model, providerId })
  await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
    { timeout: 12000, polling: 100 }, id)
  for (const index of [0, 2]) {
    run.intent = index === 0 ? 'keep' : 'replace'
    assert.equal(await page.evaluate((id, text) => window.agentDesk.sendMessage(id, text), id, markers[index]), true)
    await waitForReply(page, id, markers[index + 1])
  }
  const identity = await page.evaluate(async id => {
    const meta = (await window.agentDesk.listSessions()).find(s => s.id === id)
    return { id, sdk: meta.sdkSessionId, at: meta.createdAt }
  }, id)
  assert(identity.sdk)
  return identity
}

function waitForReply(page, id, reply) {
  return page.waitForFunction(async (id, reply) => {
    const api = window.agentDesk
    return (await api.listSessions()).find(s => s.id === id)?.status === 'idle' &&
      (await api.getTranscript(id)).some(t => t.event.kind === 'assistant-message' && JSON.stringify(t.event.blocks).includes(reply))
  }, { timeout: 15000, polling: 100 }, id, reply)
}

async function snapshot(page, identity) {
  return page.evaluate(async ({ identity, markers }) => {
    const api = window.agentDesk
    const all = await api.listSessions()
    const meta = all.find(s => s.id === identity.id)
    const transcript = (await api.getTranscript(identity.id)).map(t => t.event)
    const messages = JSON.stringify(transcript.filter(e => e.kind === 'assistant-message' || e.kind === 'user-message'))
    const text = document.querySelector('.chat-scroll')?.innerText || ''
    const notices = [...document.querySelectorAll('.message-revision-error,.notice-error,.notice-info,[role=alert]')]
      .filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
    const edits = [...document.querySelectorAll('[data-message-action=edit]')].map(n => n.closest('.msg-user')?.innerText)
    return {
      same: all.every(entry => entry.id === identity.id || entry.id === identity.peerId) &&
        meta?.sdkSessionId === identity.sdk && meta?.createdAt === identity.at,
      status: meta?.status, turns: transcript.filter(e => e.kind === 'turn-result').map(e => e.isError ? 'error' : 'ok'),
      rollback: transcript.filter(e => e.kind === 'checkpoint-restore' && e.revertedRevision).length,
      readback: markers.map(word => messages.split(word).length - 1).join(''),
      visible: markers.map(word => Number(text.includes(word))).join(''),
      questions: document.querySelectorAll('.msg-user').length,
      originalEditable: edits.some(value => value?.includes(markers[2])),
      draftInComposer: Boolean(document.querySelector('.composer-input')?.value.includes(markers[4])),
      recoveredNotice: notices.some(node => node.innerText.includes('已恢复原对话')),
      interruptionCount: transcript.filter(e => e.kind === 'checkpoint-restore' && e.revertedRevision && e.interruptedRevision).length,
      interruptionNotice: notices.some(node => ['已恢复原对话', '取回改稿', '可能已计费', '未自动重发']
        .every(part => node.innerText.includes(part))),
      events: (window.egObserved || []).map(e => e.status || e.kind)
    }
  }, { identity, markers })
}

async function openEdit(page, text = markers[2]) {
  const opened = await page.evaluate(text => {
    const row = [...document.querySelectorAll('.msg-user')].find(n => n.innerText.includes(text))
    const action = row?.querySelector('[data-message-action=edit]')
    if (!action || action.disabled) return false
    action.click()
    return true
  }, text)
  assert(opened, 'Message edit action unavailable')
  await element(page, editor)
  assert.equal(await page.$eval(editor, node => node.value), text, 'Editor must start with the original question')
}

async function replaceInput(page, selector, value) {
  await page.$eval(selector, node => { node.focus(); node.select() })
  await page.keyboard.sendCharacter(value)
  await page.waitForFunction((css, text) => document.querySelector(css)?.value === text, ready, selector, value)
}

async function cancelEdit(page) {
  await page.focus(editor)
  await page.keyboard.press('Escape')
  await page.waitForFunction(css => !document.querySelector(css), ready, editor)
}

async function sendRevision(page, id, run, action) {
  await observe(page, id)
  run.intent = action
  await click(page, sendEdit)
  try {
    run.stage = action + '-receipt'
    await page.waitForFunction(() => window.egObserved.some(e => e.kind === 'turn-result') &&
      ['idle', 'error'].includes(window.egObserved.filter(e => e.kind === 'status').at(-1)?.status),
    { timeout: 20000, polling: 100 })
    run.stage = action + '-editable'
    await element(page, '[data-message-action=edit]')
  } catch (error) {
    run.timeoutView = await page.evaluate(async id => ({
      events: window.egObserved.map(e => e.status || e.kind),
      live: (await window.agentDesk.listSessions()).find(item => item.id === id)?.status,
      controls: document.querySelectorAll('[data-message-action=edit]').length,
      messages: document.querySelectorAll('.msg-user').length,
      running: Boolean(document.querySelector('.composer [data-composer-action=stop]')),
      displayedStatus: document.querySelector('.workbench-task-status')?.classList[1]
    }), id).catch(() => ({}))
    throw error
  }
  await pause(250)
  assert.equal(run.intent, undefined, 'Edit did not reach the loopback provider')
}

async function checkpoints(page, id) {
  const keys = await page.evaluate(async id => (await window.agentDesk.getTranscript(id))
    .filter(entry => entry.event.kind === 'checkpoint').map(entry => entry.event.messageId), id)
  assert.equal(keys.length, 2)
  assert(keys.every(Boolean) && keys[0] !== keys[1])
  return keys
}

async function draftMatches(page, id, key, expected) {
  return page.evaluate(async (id, key, expected) =>
    await window.agentDesk.getRevisionDraft(id, key) === expected, id, key, expected)
}

async function noDraft(page, id, key, original) {
  await openEdit(page, original)
  assert(await draftMatches(page, id, key, null), 'Another message or a successful edit returned a draft')
  await pause(120)
  assert.equal(await page.$(recovery), null, 'Unexpected draft recovery button')
  await cancelEdit(page)
  return true
}

async function openRecovery(page) {
  await openEdit(page)
  await element(page, recovery)
  const control = await page.$$eval(recovery, nodes => nodes.length === 1 && nodes[0].type === 'button' &&
    !nodes[0].disabled && (nodes[0].innerText + ' ' + nodes[0].getAttribute('aria-label')).includes('取回改稿'))
  assert(control, 'Expected one accessible, non-submitting recovery button')
  assert.equal(await page.$eval(editor, node => node.value), markers[2], 'Draft loaded without confirmation')
}

async function takeDraft(page) {
  await openRecovery(page)
  const composerBefore = await page.$eval('.composer-input', node => node.value)
  await click(page, recovery)
  await page.waitForFunction((css, text) => document.querySelector(css)?.value === text, ready, editor, editDraft)
  assert.equal(await page.$eval('.composer-input', node => node.value), composerBefore, 'Recovery overwrote the composer')
}

async function protectNewText(page) {
  await openRecovery(page)
  await replaceInput(page, editor, newDraft)
  const state = await page.evaluate(css => {
    const button = document.querySelector(css)
    if (!button) return 'absent'
    if (!button.disabled) return 'enabled'
    button.click()
    return 'disabled'
  }, recovery)
  assert.notEqual(state, 'enabled', 'Draft recovery can overwrite a later edit')
  assert.equal(await page.$eval(editor, node => node.value), newDraft)
  return state
}

async function checkRestoredEdit(page, identity, keys) {
  const id = identity.id
  assert.deepEqual(await checkpoints(page, id), keys, 'Original checkpoint changed across recovery')
  const allowed = await page.evaluate(async (id, key) => {
    const preview = await window.agentDesk.restoreCheckpoint(id, key, 'chat', true)
    return Boolean(preview.canRewind && preview.previewToken && !preview.applied)
  }, id, keys[1])
  assert(allowed)
  const otherMessageBlocked = await noDraft(page, id, keys[0], markers[0])
  await takeDraft(page)
  await cancelEdit(page)
  const availableAfterCancel = await draftMatches(page, id, keys[1], editDraft)
  assert(availableAfterCancel, 'Cancelling the editor lost the failed draft')
  const protectedInput = await protectNewText(page)
  await cancelEdit(page)
  const state = await snapshot(page, identity)
  assert.equal(state.readback, before)
  assert.equal(state.visible, before)
  assert.equal(state.draftInComposer, false)
  return { allowed, otherMessageBlocked, originalShownFirst: true, exactDraft: true,
    availableAfterCancel, protectedInput, unchangedAfterCancel: true }
}

async function attachTask(browser, primary, id, hasHistory = true) {
  const existing = new Set(browser.targets())
  await primary.evaluate(id => window.agentDesk.openTaskWindow(id), id)
  const target = await browser.waitForTarget(t => !existing.has(t) && t.type() === 'page' && t.url().startsWith('file:'),
    { timeout: 12000 })
  const page = await target.page()
  await element(page, '[data-task-window-session="' + id + '"] .composer-input')
  assert.equal(await page.evaluate(() => window.agentDesk.taskWindowSessionId), id)
  if (hasHistory) await element(page, '[data-message-action=edit]')
  return page
}

async function selectSession(page, id) {
  const card = '[data-session-id="' + id + '"] .session-card-open'
  await element(page, card)
  await click(page, card)
  await element(page, '.composer-input')
  await element(page, '[data-message-action=edit]')
  await pause(350)
}

async function checkOtherSession(browser, page, identity, key) {
  const other = await page.evaluate(async id => {
    const api = window.agentDesk
    const origin = (await api.listSessions()).find(item => item.id === id)
    const meta = await api.createSession({
      cwd: origin.cwd, providerId: origin.providerId, engine: origin.engine, model: origin.model,
      routingScope: 'fixed', taskStrategy: 'view', title: 'Separate draft check', unassigned: true
    })
    return meta.id
  }, identity.id)
  assert(other && other !== identity.id)
  await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
    ready, other)
  identity.peerId = other
  assert(await draftMatches(page, other, key, null), 'A different session could retrieve this edit')
  const peer = await attachTask(browser, page, other, false)
  assert(await draftMatches(peer, identity.id, key, null), 'A task window bound to another session read this draft')
  assert(await draftMatches(page, identity.id, key, editDraft), 'Original draft no longer available')
  return true
}

async function manualRetry(browser, primary, identity, keys, run) {
  const id = identity.id
  const task = await attachTask(browser, primary, id)
  run.stage = 'window-interleave'
  await replaceInput(primary, '.composer-input', newQuestion)
  const guarded = await protectNewText(primary)
  await takeDraft(task)
  await cancelEdit(task)
  assert.equal(await primary.$eval(editor, node => node.value), newDraft)
  assert.equal(await primary.$eval('.composer-input', node => node.value), newQuestion)
  await cancelEdit(primary)
  run.stage = 'cross-session'
  const isolated = await checkOtherSession(browser, primary, identity, keys[1])
  run.stage = 'explicit-retry'
  await takeDraft(task)
  assert.equal(await primary.$eval('.composer-input', node => node.value), newQuestion)
  const count = run.requests.length
  assert.equal(count, 3, 'Reopening, taking or cancelling a draft automatically sent a model request')
  await sendRevision(task, id, run, 'retry')
  await waitForReply(primary, id, markers[5])
  const views = await Promise.all([primary, task].map(async page => {
    await page.waitForFunction(text => document.querySelector('.chat-scroll')?.innerText.includes(text), ready, markers[5])
    return snapshot(page, identity)
  }))
  assert(views.every(view => view.same && view.visible === updated && view.readback === updated && view.status === 'idle'))
  assert.equal(run.requests.length, count + 1)
  assert(await draftMatches(primary, id, keys[1], null), 'Old draft still accessible after a successful retry')
  const retryKeys = await checkpoints(task, id)
  assert.notEqual(retryKeys[1], keys[1])
  await noDraft(task, id, retryKeys[1], editDraft)
  return { guarded, otherWindowUnchanged: true, separateSessionBlocked: isolated, peerWindowBlocked: true, consumedOnSuccess: true,
    beforeExplicitRetry: count, afterExplicitRetry: run.requests.length, views }
}

async function ordinaryFollowup(page, identity, run) {
  run.stage = 'followup'
  await replaceInput(page, '.composer-input', markers[7])
  const button = '.composer [data-composer-action=send]:not(:disabled)'
  await element(page, button)
  run.intent = 'next'
  await click(page, button)
  await waitForReply(page, identity.id, markers[8])
  await page.waitForFunction(reply => document.querySelector('.chat-scroll')?.innerText.includes(reply), ready, markers[8])
  run.last = await snapshot(page, identity)
}

async function ledger(profile, sdk) {
  const SQL = await require('sql.js')()
  const db = new SQL.Database(fs.readFileSync(path.join(profile, 'task-snapshots.db')))
  try {
    const [rows] = db.exec(
      'SELECT g.generation, s.current_generation = g.generation AS current, g.rewrite_reason, group_concat(e.payload) ' +
      'FROM conversation_ledger_generations g JOIN conversation_ledger_streams s USING(sdk_session_id) ' +
      'JOIN conversation_ledger_events e USING(sdk_session_id, generation) ' +
      "WHERE g.sdk_session_id = ? AND e.kind IN ('assistant-message', 'user-message') " +
      'GROUP BY g.generation ORDER BY g.generation', [sdk])
    return rows.values.map(([generation, current, reason, payload]) => ({
      generation, current: Boolean(current), reason, seen: markers.map(word => payload.split(word).length - 1).join('')
    }))
  } finally {
    db.close()
  }
}

function validate(run) {
  const failed = run.mode !== 'ok'
  const current = failed ? before : updated
  const final = run.retry ? updated : current
  assert.deepEqual(run.exits, run.retry ? [0, 0, 0] : [0, 0])
  assert.equal(run.unexpected, 0)
  assert.equal(run.onRestart, 0, 'Restart replayed a model request')
  assert.equal(run.beforeRestart, 3)
  const expected = ['keep', 'replace', 'edit', ...(run.retry ? ['retry'] : []), 'next']
  assert.deepEqual(run.requests.map(item => item.target), expected)
  assert(run.requests.every(item => item.stream && item.authMatches && item.expected && !item.privateInputSent))
  const [first, second, edit] = run.requests
  const followup = run.requests.at(-1)
  assert.equal(first.seen, '100000000')
  assert.equal(first.previous, 'none')
  if (run.protocol === 'responses' && second.previous === 'keep') assert.equal(second.seen, '001000000')
  else {
    assert.equal(second.previous, 'none')
    assert.equal(second.seen, '111000000')
  }
  for (const request of run.retry ? [edit, run.requests[3]] : [edit]) {
    assert.equal(request.previous, 'none', 'Edit continued an obsolete upstream conversation')
    assert.equal(request.seen, '110010000', 'Edit request must contain its own prefix and no superseded text')
    assert(request.exactEdit, 'Edited text did not reach the provider intact')
  }
  assert.equal(edit.status, run.mode === '503' ? 503 : 200)
  if (run.retry) {
    assert.equal(run.requests[3].status, 200)
    assert.equal(run.afterRetryRestart, 0)
    assert(run.manual.separateSessionBlocked && run.manual.otherWindowUnchanged && run.manual.consumedOnSuccess)
    assert.equal(run.manual.afterExplicitRetry - run.manual.beforeExplicitRetry, 1)
    assert(run.successDraftAbsent && run.retiredDraftAbsent)
  }
  if (run.protocol === 'responses' && final === updated && followup.previous === (run.retry ? 'retry' : 'edit')) {
    assert.equal(followup.seen, '000000010')
  } else {
    assert.equal(followup.previous, 'none')
    assert.equal(followup.seen, final.slice(0, 7) + '10', 'Follow-up context diverged from visible history')
  }
  const states = [['before', before, false], ['initial', current, failed], ['restored', current, failed]]
  if (run.retry) states.push(['afterRetry', updated, false])
  states.push(['last', final.slice(0, 7) + '11', failed && !run.retry])
  for (const [stage, expectedText, rolledBack] of states) {
    const state = run[stage]
    assert(state.same, stage + ' changed session identity')
    assert.equal(state.readback, expectedText, stage + ' transcript')
    assert.equal(state.visible, expectedText, stage + ' renderer')
    assert.equal(state.questions, stage === 'last' ? 3 : 2)
    assert.equal(state.rollback, Number(rolledBack))
    assert.equal(state.draftInComposer, false)
    const turns = rolledBack ? ['ok', 'ok', 'error'] : ['ok', 'ok']
    assert.deepEqual(state.turns, stage === 'last' ? [...turns, 'ok'] : turns)
  }
  assert.equal(run.initial.status, failed ? 'error' : 'idle')
  assert.equal(run.last.status, 'idle')
  assert.equal(run.initial.events.includes('text-delta'), run.mode !== '503')
  if (failed) {
    assert(run.initial.recoveredNotice && run.restored.recoveredNotice, 'Missing recovery notice')
    assert(run.initial.originalEditable && run.restored.originalEditable, 'Original question is not editable')
    assert(run.immediateDraft && run.reopened.allowed && run.reopened.originalShownFirst && run.reopened.exactDraft)
    assert(run.reopened.otherMessageBlocked && run.reopened.availableAfterCancel && run.reopened.unchangedAfterCancel)
  } else {
    assert(run.successDraftAbsent && run.retiredDraftAbsent)
    assert(!run.initial.recoveredNotice && !run.restored.recoveredNotice)
  }
  const live = run.ledger.filter(row => row.current)
  assert.equal(live.length, 1)
  assert.equal(run.ledger[0].seen, before)
  assert.equal(live[0].seen, run.last.readback)
  assert.equal(run.ledger.some(row => !row.current && row.seen[4] === '1'), failed)
}

async function checkSuccess(page, identity, oldKeys, run) {
  const keys = await checkpoints(page, identity.id)
  assert.notEqual(keys[1], oldKeys[1])
  run.retiredDraftAbsent = await draftMatches(page, identity.id, oldKeys[1], null)
  assert(run.retiredDraftAbsent, 'A superseded checkpoint still returned a draft')
  run.successDraftAbsent = await noDraft(page, identity.id, keys[1], editDraft)
}

async function runCase(name, output) {
  const [protocol, scenario] = name.split('-')
  const retry = scenario === 'retry'
  const mode = retry ? retryFailures[protocol] : scenario
  const sample = protocol === 'anthropic' ? randomUUID() : undefined
  const run = { protocol, mode, retry, passed: false, stage: 'setup', requests: [], unexpected: 0, exits: [] }
  const server = provider(run, sample)
  let identity, oldKeys
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-revision-')), port)
    await withDesktop(env, run, async (browser, primary) => {
      run.stage = 'seed'
      identity = await seed(primary, { port, protocol, sample, model, cwd: path.join(env.USERPROFILE, 'Documents') }, run)
      run.stage = 'task-window'
      const task = await attachTask(browser, primary, identity.id)
      oldKeys = await checkpoints(task, identity.id)
      run.before = await snapshot(task, identity)
      run.stage = 'edit'
      await openEdit(task)
      await replaceInput(task, editor, editDraft)
      await sendRevision(task, identity.id, run, 'edit')
      run.stage = 'first-view'
      run.initial = await snapshot(task, identity)
      if (mode === 'ok') await checkSuccess(task, identity, oldKeys, run)
      else {
        run.stage = 'immediate-draft'
        await openRecovery(task)
        run.immediateDraft = await draftMatches(task, identity.id, oldKeys[1], editDraft)
        await cancelEdit(task)
      }
      run.stage = 'first-quit'
    })
    run.beforeRestart = run.requests.length
    run.stage = 'restart'
    await withDesktop(env, run, async (browser, primary) => {
      await selectSession(primary, identity.id)
      run.stage = 'restore'
      run.restored = await snapshot(primary, identity)
      if (mode === 'ok') await checkSuccess(primary, identity, oldKeys, run)
      else {
        run.stage = 'reopen-edit'
        run.reopened = await checkRestoredEdit(primary, identity, oldKeys)
      }
      run.onRestart = run.requests.length - run.beforeRestart
      if (retry) run.manual = await manualRetry(browser, primary, identity, oldKeys, run)
      else await ordinaryFollowup(primary, identity, run)
      run.stage = 'second-quit'
    })
    if (retry) {
      run.stage = 'restart-after-retry'
      const count = run.requests.length
      await withDesktop(env, run, async (_browser, primary) => {
        await selectSession(primary, identity.id)
        run.afterRetry = await snapshot(primary, identity)
        await checkSuccess(primary, identity, oldKeys, run)
        run.afterRetryRestart = run.requests.length - count
        await ordinaryFollowup(primary, identity, run)
        run.stage = 'third-quit'
      })
    }
    run.stage = 'ledger'
    run.ledger = await ledger(env.CAOGEN_USER_DATA_DIR, identity.sdk)
    run.stage = 'validate'
    validate(run)
    run.passed = true
    run.stage = 'complete'
  } catch (error) {
    run.error = error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0].slice(0, 130) : error.name
    process.exitCode = 1
  } finally {
    delete run.windows
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(run, null, 2) + '\n', { flag: 'wx' })
    console.log(run.passed ? 'PASS' : 'FAIL', name, run.stage, run.requests.map(x => x.seen).join(' '), run.error || '')
  }
}

async function main() {
  const requested = process.argv[2] || 'all'
  const names = requested === 'all' ? cases : requested.split(',')
  assert(names.every(name => cases.includes(name)) && new Set(names).size === names.length, 'Invalid or duplicate case')
  const output = process.argv[3] || fs.mkdtempSync(path.join(os.tmpdir(), 'eg-revision-results-'))
  fs.mkdirSync(output, { recursive: true })
  const assets = fs.readdirSync(path.join(root, 'out/renderer/assets')).filter(name => /^index-/.test(name))
  const files = ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html', ...assets.map(name => 'out/renderer/assets/' + name),
    'src/main/protocol-adapters/openai-compatible-stream.ts', 'src/main/protocol-adapters/openai-sse.ts',
    'src/main/openaiEngine.ts', 'src/main/anthropicEngine.ts', 'src/main/provider-chat-checkpoint.ts',
    'src/main/transcript.ts', 'src/main/task/conversation-ledger-store.ts', 'src/main/openai-text-history.ts',
    'src/main/task/conversation-ledger-archive.ts', 'src/renderer/src/store.ts',
    'src/main/sessionManager.ts', 'src/main/ipc/interactive-mutation-handlers.ts', 'src/main/task/effect-entry-inventory.ts',
    'src/preload/index.ts', 'src/shared/types.ts', 'src/renderer/src/i18n.ts',
    'src/renderer/src/components/MessageItem.tsx', 'src/renderer/src/components/ChatView.tsx',
    'scripts/session-restart-loopback-required.cjs', 'scripts/chat-revision-failure-loopback-required.cjs']
  const manifest = { markers, names, node: process.version, electron: require('electron/package.json').version,
    sha256: Object.fromEntries(files.map(name => [name, sha256(name)])) }
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  for (const name of names) await runCase(name, output)
  console.log('Evidence:', output)
}

if (require.main === module) main().catch(error => { console.error(error.name, error.code); process.exitCode = 1 })
else module.exports = { model, editDraft, markers, editor, sendEdit, sha256, before, provider, configureFixture, seed, attachTask,
  checkpoints, openEdit, replaceInput, snapshot, draftMatches, takeDraft, cancelEdit, ordinaryFollowup, ledger }
