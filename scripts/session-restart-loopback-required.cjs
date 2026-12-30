#!/usr/bin/env node
'use strict'

// Run after electron-vite build, from the repository root.
// node scripts/session-restart-loopback-required.cjs [click|enter|closed]
// Only synthetic messages, a fresh app directory and a credential-free loopback
// provider. The test intentionally never grants a tool or reads a real profile.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const { createServer } = require('node:http')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const root = path.resolve(__dirname, '..')
const entry = path.join(root, 'out/main/index.js')
const marks = ['FIRST-599', 'TRACE-599', 'ASK-431', 'REPLY-431']

// This branch runs inside the isolated Electron process. Preserve production
// main/preload/renderer code and use the normal app.quit lifecycle.
function desktop({showAssistIndicators=false} = {}) {
  const { app, session } = require('electron')
  const ports = [Number(process.env.EG_LOOPBACK_PORT)]
  if (process.env.EG_SECONDARY_LOOPBACK_PORT) ports.push(Number(process.env.EG_SECONDARY_LOOPBACK_PORT))
  assert(ports.every(port => Number.isInteger(port) && port > 0 && port <= 65535) && process.env.CAOGEN_USER_DATA_DIR)
  const origins = ports.map(port => 'http://127.0.0.1:' + port)
  const connect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0]
    const remotePort = typeof options === 'number' ? options : options?.port
    const host = typeof options === 'number' ? args[1] : options?.host
    if (remotePort != null && (host !== '127.0.0.1' || !ports.includes(Number(remotePort)))) {
      throw new Error('Only the local test provider is enabled')
    }
    return connect.apply(this, args)
  }
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const url = new URL(details.url)
      done({ cancel: !['file:', 'data:', 'blob:', 'devtools:'].includes(url.protocol) &&
        !origins.includes(url.origin) })
    })
  })
  app.on('browser-window-created', (_event, window) => {
    if (showAssistIndicators && !window.isFocusable() && window.isAlwaysOnTop()) return
    if (showAssistIndicators) {
      window.setOpacity(0)
      window.setFocusable(false)
      window.setIgnoreMouseEvents(true)
      window.webContents.setBackgroundThrottling(false)
      return
    }
    window.hide()
    window.on('show', () => window.hide())
  })
  process.on('message', message => { if (message === 'exit-test') app.quit() })
  require(entry)
}

function profileEnvironment(dir, port, secondaryPort) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(key)))
  for (const key of ['TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_MEMORY_DIR']) {
    env[key] = path.join(dir, key === 'HOME' ? 'USERPROFILE' : key)
    fs.mkdirSync(env[key], { recursive: true })
  }
  for (const name of ['Documents', 'Desktop', 'Downloads', 'Pictures', 'Videos', 'Music', 'AppData/Local', 'AppData/Roaming']) {
    fs.mkdirSync(path.join(env.USERPROFILE, name), { recursive: true })
  }
  if (secondaryPort !== undefined) env.EG_SECONDARY_LOOPBACK_PORT = String(secondaryPort)
  return { ...env, CAOGEN_DISABLE_GPU: '1', EG_LOOPBACK_PORT: String(port), ELECTRON_NO_ATTACH_CONSOLE: '1' }
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

// Forced termination is opt-in and limited to the child created below. Other
// suites always exercise app.quit and retain the clean-exit assertion.
async function withDesktop(env, result, operation, entrypoint = __filename, forceExit = false) {
  const puppeteer = require('puppeteer-core')
  const address = net.createServer()
  const debug = await listen(address)
  await new Promise(resolve => address.close(resolve))
  const child = spawn(require('electron'), [
    ...(env.EG_SILENT_TEST === '1' ? ['--mute-audio','--use-fake-device-for-media-stream'] : []),
    ...(env.EG_DESK_RENDER === '1' ? ['--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-features=CalculateNativeWinOcclusion'] : []),
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-gpu', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + debug,
    '--user-data-dir=' + env.CAOGEN_USER_DATA_DIR, '--force-device-scale-factor=1', entrypoint
  ], { env: { ...env, EG_DESKTOP_SCRIPT: path.resolve(entrypoint) }, cwd: env.USERPROFILE,
    windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  const exited = once(child, 'exit')
  let browser
  try {
    const base = 'http://127.0.0.1:' + debug
    const deadline = Date.now() + 20000
    while (true) {
      if (child.exitCode !== null) throw new Error('Electron exited before connection')
      if (Date.now() > deadline) throw new Error('Electron did not start')
      try { if ((await fetch(base + '/json/version')).ok) break } catch {}
      await pause(100)
    }
    browser = await puppeteer.connect({ browserURL: base, defaultViewport: null })
    const target = await browser.waitForTarget(candidate => candidate.type() === 'page' &&
      candidate.url().startsWith('file:'), { timeout: 20000 })
    const page = await target.page()
    await element(page, '.app')
    try {
      await operation(browser, page, child)
    } catch (error) {
      result.windows = await Promise.all((await browser.pages()).map(page => page.evaluate(() => ({
        taskWindow: Boolean(window.agentDesk?.taskWindowSessionId),
        taskView: Boolean(document.querySelector('[data-task-window-session]')),
        composer: Boolean(document.querySelector('.composer-input')),
        prior: Boolean(document.querySelector('.chat-scroll')?.innerText.includes('TRACE-599')),
        reply: Boolean(document.querySelector('.chat-scroll')?.innerText.includes('REPLY-431')),
        alert: document.querySelector('.task-window-empty,[role="alert"]')?.innerText.slice(0, 130),
        events: window.egObserved?.map(e => e.status || e.kind)
      })).catch(() => ({}))))
      throw error
    }
  } finally {
    await browser?.disconnect()
    if (forceExit) assert(child.kill('SIGKILL'), 'test process already exited')
    else if (child.connected) child.send('exit-test')
    const timer = setTimeout(() => { if (child.exitCode === null) child.kill() }, 15000)
    const [code] = await exited
    clearTimeout(timer)
    result.exits.push(code)
    if (forceExit) assert.notEqual(code, 0, 'expected an abnormal exit')
    else assert.equal(code, 0, 'Electron did not exit cleanly')
  }
}

// In a hidden native window requestAnimationFrame and IntersectionObserver
// can pause. Poll DOM readiness, then use Chromium's actual mouse input.
async function element(page, selector) {
  await page.waitForFunction(css => {
    const node = document.querySelector(css)
    return Boolean(node && node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
  }, { timeout: 12000, polling: 100 }, selector)
}

async function click(page, selector) {
  const { x, y, hit } = await page.$eval(selector, node => {
    node.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = node.getBoundingClientRect()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    return { x, y, hit: node.contains(document.elementFromPoint(x, y)) }
  })
  assert(hit, 'Click target was obscured')
  await page.mouse.click(x, y)
}

function loopback(result) {
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/v1/models') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ data: [{ id: 'eg-local-only', object: 'model' }] }))
      return
    }
    if (request.method !== 'POST' || request.url !== '/v1/chat/completions') {
      result.unexpectedRequests++
      response.writeHead(404).end()
      return
    }
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const text = JSON.stringify(body.messages)
    const positions = marks.slice(0, 3).map(mark => text.indexOf(mark))
    result.requests.push({
      first: positions[0] >= 0, answer: positions[1] > positions[0], followup: positions[2] > positions[1],
      followupCount: text.split(marks[2]).length - 1,
      authHeader: Boolean(request.headers.authorization || request.headers['x-api-key'])
    })
    const content = positions[2] >= 0 ? marks[3] : marks[1]
    const send = (delta, finish_reason, usage) => response.write('data: ' + JSON.stringify({
      id: 'chatcmpl-eg-' + result.requests.length, object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason }], usage
    }) + '\n\n')
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache' })
    send({ role: 'assistant', content }, null)
    send({}, 'stop', { prompt_tokens: 18, completion_tokens: 10, total_tokens: 28 })
    response.end('data: [DONE]\n\n')
  })
}

async function observe(page, id) {
  await page.evaluate(sessionId => {
    window.egObserved = []
    window.agentDesk.onSessionEvent((sid, event, seq, eventId) => {
      if (sid === sessionId) window.egObserved.push({ seq, eventId, kind: event.kind, status: event.status })
    })
  }, id)
}

async function view(page, marks) {
  return page.evaluate(tokens => {
    const chat = document.querySelector('.chat-scroll')
    const input = document.querySelector('.composer-input')
    return {
      visible: tokens.map(token => chat?.innerText.includes(token) ?? false),
      inputAvailable: Boolean(input && input.getClientRects().length && !input.disabled && !input.readOnly),
      idle: !document.querySelector('.composer [data-composer-action="stop"]'),
      events: window.egObserved || []
    }
  }, marks)
}

// Never log or persist a live preview token. The same session ID survives
// restart, but a preview from its previous Engine must not cross that boundary.
async function firstCheckpointPreview(page, id) {
  const value = await page.evaluate(async sid => {
    const api = window.agentDesk
    const key = (await api.getTranscript(sid)).find(e => e.event.kind === 'checkpoint')?.event.messageId
    if (!key) throw Error('Missing test checkpoint')
    const result = await api.restoreCheckpoint(sid, key, 'chat', true)
    if (!result.canRewind || !result.previewToken) throw Error('Missing preview receipt')
    return { key, token: result.previewToken, count: result.chatRemovedEntries }
  }, id)
  assert(value.count > 0)
  return value
}

async function rejectsStalePreview(page, id, { key, token }) {
  const check = await page.evaluate(async (sid, key, token) => {
    const api = window.agentDesk
    const before = JSON.stringify(await api.getTranscript(sid))
    const outcome = await api.restoreCheckpoint(sid, key, 'chat', false, token)
    return outcome.applied === false && outcome.canRewind === false && /重新预览/.test(outcome.error) &&
      before === JSON.stringify(await api.getTranscript(sid))
  }, id, key, token)
  assert.equal(check, true, 'Invalid preview changed the transcript or lacked a retry prompt')
  return check
}

async function run(mode) {
  const result = {
    mode, passed: false, stage: 'initialization', scope: 'Electron built main, preload, renderer, hidden windows, synthetic loopback provider',
    mainSha256: createHash('sha256').update(fs.readFileSync(entry)).digest('hex'),
    requests: [], unexpectedRequests: 0, exits: []
  }
  const server = loopback(result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-session-restart-')), port)
    let identity, retiredPreview
    result.stage = 'first-start'
    await withDesktop(env, result, async (_browser, page) => {
      result.stage = 'create-test-session'
      const created = await page.evaluate(async ({ port, cwd }) => {
        const api = window.agentDesk
        if ((await api.listSessions()).length || (await api.listProviders()).length) throw new Error('Expected empty profile')
        const provider = await api.createProvider({ name: 'Local fixture', baseUrl: 'http://127.0.0.1:' + port + '/v1',
          authMode: 'none', engine: 'openai', openaiProtocol: 'chat', models: ['eg-local-only'] })
        if (!provider.ready || provider.hasToken) throw new Error('Invalid local profile')
        const meta = await api.createSession({ cwd, model: 'eg-local-only', providerId: provider.id,
          routingScope: 'fixed', engine: 'openai', taskStrategy: 'view', title: 'Restart example', unassigned: true })
        return meta.id
      }, { port, cwd: path.join(env.USERPROFILE, 'Documents') })
      result.stage = 'wait-for-session'
      await page.waitForFunction(async id => (await window.agentDesk.listSessions()).find(s => s.id === id)?.status === 'idle',
        { timeout: 12000, polling: 100 }, created)
      result.stage = 'rejected-plan'
      result.rejectedPlan = await page.evaluate(async id => {
        const api = window.agentDesk
        const objective = 'Do not record this rejected draft'
        let rejected = false
        try { await api.generateTaskPlan(id, { objective }) } catch { rejected = true }
        const transcript = await api.getTranscript(id)
        return {
          rejected, recorded: transcript.some(e => e.event.kind === 'user-message' && e.event.text === objective),
          plan: Boolean((await api.getTaskPlan(id)).currentVersion)
        }
      }, created)
      assert.deepEqual(result.rejectedPlan, { rejected: true, recorded: false, plan: false })
      assert.equal(result.requests.length, 0)
      result.stage = 'first-send'
      const sent = await page.evaluate((id, token) => window.agentDesk.sendMessage(id, token), created, marks[0])
      assert.equal(sent, true, 'The first IPC send was rejected')
      await page.waitForFunction(async (id, text) => {
        const api = window.agentDesk
        return (await api.listSessions()).find(s => s.id === id)?.status === 'idle' &&
          (await api.getTranscript(id)).some(e => e.event.kind === 'assistant-message' && JSON.stringify(e.event).includes(text))
      }, { timeout: 15000, polling: 100 }, created, marks[1])
      identity = await page.evaluate(async id => {
        const meta = (await window.agentDesk.listSessions()).find(s => s.id === id)
        return { id, sdk: meta.sdkSessionId, at: meta.createdAt }
      }, created)
      assert(identity.sdk)
      assert.equal(result.requests.length, 1)
      assert.equal(result.requests[0].first, true)
      assert.equal(result.requests[0].authHeader, false)
      if (mode === 'click') {
        result.stage = 'first-checkpoint-preview'
        retiredPreview = await firstCheckpointPreview(page, created)
      }
      if (mode === 'closed') await page.evaluate(id => window.agentDesk.closeSession(id), created)
      result.stage = 'first-exit'
    })
    const { id } = identity
    result.stage = 'second-start'
    await withDesktop(env, result, async (browser, primary) => {
      result.stage = 'open-' + mode
      const card = '[data-session-id="' + id + '"] .session-card-open'
      await element(primary, card)
      result.openedFrom = await primary.$eval(card, button => button.closest('.history-card') ? 'history' : 'active')
      assert.equal(result.openedFrom, mode === 'closed' ? 'history' : 'active')
      if (mode === 'enter') {
        await primary.focus(card)
        assert(await primary.$eval(card, button => document.activeElement === button))
        await primary.keyboard.press('Enter')
      } else await click(primary, card)
      result.stage = 'old-turn'
      await element(primary, '.composer-input')
      result.sameTask = await primary.evaluate(async original => {
        const all = await window.agentDesk.listSessions()
        return all.length === 1 && all[0].id === original.id && all[0].sdkSessionId === original.sdk &&
          all[0].createdAt === original.at && all[0].status === 'idle'
      }, identity)
      assert.equal(result.sameTask, true)
      result.stage = 'open-task-window'
      await primary.evaluate(id => window.agentDesk.openTaskWindow(id), id)
      const target = await browser.waitForTarget(candidate => candidate.type() === 'page' && candidate !== primary.target() &&
        candidate.url().startsWith('file:'), { timeout: 12000 })
      const task = await target.page()
      result.stage = 'task-input'
      await element(task, '[data-task-window-session="' + id + '"] .composer-input')
      const pages = [primary, task]
      result.before = await Promise.all(pages.map(async page => (await view(page, marks.slice(0, 2))).visible))
      let taskPreview
      if (mode === 'click') {
        result.stage = 'checkpoint-after-restart'
        result.checkpoint = {
          previousEngineRejected: await rejectsStalePreview(primary, id, retiredPreview),
          missingPreviewRejected: await rejectsStalePreview(primary, id, { key: retiredPreview.key })
        }
        taskPreview = await firstCheckpointPreview(task, id)
      }
      result.stage = 'followup-send'
      assert.equal(result.requests.length, 1, 'Reopening must not replay a provider request')
      await Promise.all(pages.map(page => observe(page, id)))
      const sender = mode === 'enter' ? task : primary
      await sender.type('.composer-input', marks[2])
      const button = '.composer [data-composer-action="send"]:not(:disabled)'
      await element(sender, button)
      await click(sender, button)
      result.stage = 'followup-events'
      await Promise.all(pages.map(page => page.waitForFunction(() =>
        window.egObserved.some(e => e.kind === 'turn-result') &&
        window.egObserved.filter(e => e.kind === 'status').at(-1)?.status === 'idle', { timeout: 15000, polling: 100 })))
      result.stage = 'followup-render'
      await Promise.all(pages.map(page => page.waitForFunction(reply =>
        document.querySelector('.chat-scroll')?.innerText.includes(reply), { timeout: 8000, polling: 100 }, marks[3])))
      const views = await Promise.all(pages.map(page => view(page, marks)))
      const events = views[0].events
      result.sameEvents = JSON.stringify(events) === JSON.stringify(views[1].events)
      result.uniqueEvents = new Set(events.map(e => e.eventId)).size === events.length &&
        events.every((e, i) => e.eventId && (i === 0 || e.seq > events[i - 1].seq))
      result.after = views.map(({ events, ...value }) => ({ ...value, kinds: events.map(e => e.status || e.kind) }))
      result.transcript = await primary.evaluate(async (id, token) => {
        const api = window.agentDesk
        const all = await api.listSessions()
        const items = await api.getTranscript(id)
        return {
          idle: all.length === 1 && all[0].id === id && all[0].status === 'idle',
          followups: items.filter(e => e.event.kind === 'user-message' && e.event.text === token).length,
          replies: items.filter(e => e.event.kind === 'assistant-message').length
        }
      }, id, marks[2])
      assert.equal(result.requests.length, 2)
      assert.deepEqual(result.requests[1], { first: true, answer: true, followup: true, followupCount: 1, authHeader: false })
      assert.equal(result.unexpectedRequests, 0)
      assert.deepEqual(result.transcript, { idle: true, followups: 1, replies: 2 })
      assert(result.before.flat().every(Boolean), 'Both old messages must be visible before the follow-up')
      assert(views.every(v => v.inputAvailable && v.idle && v.visible.every(Boolean)), 'Both windows must display both turns')
      assert(result.sameEvents && result.uniqueEvents, 'Window event streams diverged or lost identity')
      if (taskPreview) {
        result.stage = 'checkpoint-after-another-window-sent'
        result.checkpoint.oldPreviewRejected = await rejectsStalePreview(task, id, taskPreview)
        const updated = await firstCheckpointPreview(task, id)
        assert.equal(updated.key, taskPreview.key)
        assert.notEqual(updated.token, taskPreview.token)
        assert(updated.count > taskPreview.count)
        result.checkpoint.removalCounts = [taskPreview.count, updated.count]
        result.checkpoint.bothTurnsRetained = (await Promise.all(pages.map(page => view(page, marks))))
          .every(v => v.visible.every(Boolean))
        assert(result.checkpoint.bothTurnsRetained)
        assert.equal(result.requests.length, 2)
      }
      result.stage = 'local-plan'
      result.plan = await primary.evaluate(async id => {
        const api = window.agentDesk
        await api.setTaskStrategy(id, 'plan')
        const objective = 'Write a short summary of the local fixture'
        const first = await api.generateTaskPlan(id, { objective })
        const again = await api.generateTaskPlan(id, { objective })
        let conflict = false
        try { await api.generateTaskPlan(id, { objective: 'Conflicting objective' }) } catch { conflict = true }
        const items = (await api.getTranscript(id)).filter(e => e.event.kind === 'user-message')
        return {
          reused: Boolean(first.currentVersion?.digest) && first.currentVersion.digest === again.currentVersion?.digest,
          recorded: items.filter(e => e.event.text === objective).length, conflict,
          totalUserMessages: items.length
        }
      }, id)
      assert.deepEqual(result.plan, { reused: true, recorded: 1, conflict: true, totalUserMessages: 3 })
      assert.equal(result.requests.length, 2)
      if (mode === 'closed') {
        result.stage = 'detach-current-engine'
        await primary.evaluate(id => window.agentDesk.closeSession(id), id)
        await element(task, '.task-window-empty')
        assert.equal(await task.evaluate(async () => (await window.agentDesk.getTaskWindowState()).available), false)
        result.stage = 'reattach-original-window'
        const restored = await primary.evaluate(async id => {
          const api = window.agentDesk
          const old = (await api.listHistory()).find(entry => entry.id === id)
          if (!old?.sdkSessionId) throw new Error('No matching closed turn')
          const next = await api.createSession({
            cwd: old.cwd, model: old.model, providerId: old.providerId, routingScope: old.routingScope,
            engine: old.engine, taskStrategy: old.taskStrategy, title: old.title, unassigned: true,
            resumeSdkSessionId: old.sdkSessionId
          })
          return (await api.openTaskWindow(next.id)).sessionId
        }, id)
        assert.equal(restored, id)
        await element(task, '.composer-input')
        await task.waitForFunction(text => document.querySelector('.chat-scroll')?.innerText.includes(text),
          { timeout: 8000, polling: 100 }, marks[3])
        const reopened = await view(task, marks)
        result.reattached = reopened.inputAvailable && reopened.visible.every(Boolean)
        assert.equal(result.reattached, true)
        assert.equal(result.requests.length, 2)
      }
      result.stage = 'second-exit'
    })
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    result.error = String(error.message).replaceAll(root, '<root>').replaceAll(os.tmpdir(), '<temp>').split('\n')[0].slice(0, 200)
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log(JSON.stringify(result, null, 2))
  }
}

// Electron loads the entry script through its default app, so require.main
// can point to the loader rather than this file.
if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT === __filename) desktop()
else if (require.main !== module) {
  module.exports = { desktop, profileEnvironment, listen, withDesktop, element, click, observe, view }
} else {
  const modes = process.argv[2] ? [process.argv[2]] : ['click', 'enter', 'closed']
  assert(modes.every(mode => ['click', 'enter', 'closed'].includes(mode)))
  ;(async () => { for (const mode of modes) await run(mode) })().catch(error => { console.error(error); process.exitCode = 1 })
}
