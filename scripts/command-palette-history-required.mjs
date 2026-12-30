#!/usr/bin/env node
// Hidden Electron renderer, real React components and store, synthetic IPC only.
// Optional first argument is a new JSON file. Never replace an existing report.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSync } from 'esbuild'

const fixture = `
  import { createRoot } from 'react-dom/client'
  import { flushSync } from 'react-dom'
  import './src/renderer/src/styles.css'
  import { useStore } from './src/renderer/src/store'
  import { readComposerDraft, writeComposerDraft } from './src/renderer/src/store/composer-draft-persistence'
  import CommandPalette from './src/renderer/src/components/CommandPalette'
  import Sidebar from './src/renderer/src/components/Sidebar'

  const errors = []
  window.addEventListener('unhandledrejection', () => errors.push('unhandled rejection'))
  window.addEventListener('error', () => errors.push('uncaught exception'))
  const noop = () => {}
  const empty = async () => []
  const state = useStore.getState
  const base = state()
  const find = selector => document.querySelector(selector)
  const need = (ok, message) => { if (!ok) throw new Error(message) }
  const tick = () => new Promise(resolve => setTimeout(resolve, 10))
  const wait = async (predicate, message) => {
    const until = performance.now() + 3000
    while (!predicate()) {
      need(performance.now() < until, message)
      await tick()
    }
  }
  const click = selector => {
    const node = find(selector)
    need(node && !node.disabled && node.getClientRects().length, 'Unavailable ' + selector)
    flushSync(() => node.click())
  }
  const key = (node, key) => flushSync(() =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  const row = id => '[data-command-id="history:' + id + '"]'
  const error = '.command-palette [role="alert"]'
  const modal = '[data-offline-history="old"]'
  const entry = (id, sdkSessionId = 'sdk', status = 'idle') => ({
    id, sdkSessionId, title: 'Record ' + id, status, cwd: '/fixture', engine: 'openai',
    providerId: 'fixture', model: 'synthetic', businessLineId: 'assistant', taskStrategy: 'execute',
    permissionMode: 'acceptEdits', updatedAt: 1, createdAt: 1, costUsd: 0, contextTokens: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  })
  const draft = 'Revised\\ntext'
  const view = {
    sessionId: 'old', sdkSessionId: 'sdk', title: 'Record old', providerId: 'fixture',
    providerName: 'Synthetic', pendingReview: true, truncated: false,
    messages: [{ role: 'user', text: 'Original', revisionDraft: draft }, { role: 'assistant', text: 'Reply' }]
  }
  function Surface({ sidebar }) {
    const show = useStore(s => s.showCommandPalette)
    return <div className="app">
      {sidebar && <Sidebar language="zh" experienceMode="assistant" onExperienceModeChange={noop}/>}
      {show && <CommandPalette/>}
    </div>
  }

  window.checkPalette = async () => {
    const checks = []
    async function run(name, options, check) {
      const root = createRoot(find('#root'))
      const calls = { lookups: 0, created: [], read: [], synced: [], selected: [], sent: 0 }
      let release
      const held = new Promise(done => { release = done })
      const history = options.history ?? [entry('old'), entry('next', 'next-sdk')]
      window.agentDesk = {
        onTaskActivityChanged: () => noop, listTaskActivity: async () => ({ items: [], unreadCount: 0 }),
        listSessions: async () => {
          calls.lookups++
          if (options.hold === 'lookup' && calls.lookups === 1) await held
          if (options.failLookup) throw Error('private bridge detail')
          return options.live ?? []
        },
        createSession: async opts => {
          calls.created.push(opts.resumeSdkSessionId)
          if (options.hold === 'create') await held
          if (options.offline) throw Error('private bridge detail')
          return entry('resumed', opts.resumeSdkSessionId)
        },
        readOfflineHistory: async id => {
          calls.read.push(id)
          if (options.hold === 'read') await held
          if (options.failRead) throw Error('private bridge detail')
          return options.view ?? view
        },
        listProviders: async () => options.providers ?? [{ id: 'fixture' }],
        sendMessage: async () => { calls.sent++ },
        listPendingPermissions: empty, getTranscript: empty, listProjects: empty, listProjectWorkspaces: empty,
        setBrowserContextVisible: empty, listHistory: empty, listTaskSnapshots: empty,
        listModelAttemptReconciliations: empty, listProjectWorkItems: empty, listSupervisorRuns: empty
      }
      const home = { ...base.welcomeDraft, text: 'Unsent at home', draftVersion: 7 }
      writeComposerDraft(localStorage, 'old', 'Unsent in chat')
      useStore.setState({
        ...base, history, activeId: null, sessions: {}, order: [], showNewSession: true,
        showCommandPalette: !options.fromSidebar, showSettings: !!options.settings, welcomeDraft: home,
        settings: { ...base.settings, language: 'zh', layout: { ...base.settings.layout, sidebarCollapsed: !options.fromSidebar } },
        workbench: { ...base.workbench, pluginRegistry: { items: [] } },
        syncSession: async id => {
          const ok = await base.syncSession(id)
          if (ok) calls.synced.push(id)
          return ok
        },
        selectSession: id => {
          need(calls.synced.includes(id) && state().sessions[id], 'Selection before sync')
          calls.selected.push(id)
          base.selectSession(id)
        }
      }, true)
      try {
        flushSync(() => root.render(<Surface sidebar={options.sidebar || options.fromSidebar}/>))
        await check(calls, release, options)
        release()
        await tick()
        need(calls.sent === 0, 'Unexpected message sent')
        need(state().welcomeDraft === (options.editedDraft ?? home) &&
          readComposerDraft(localStorage, 'old') === 'Unsent in chat', 'Draft changed')
        need(!document.body.innerText.includes('private bridge detail'), 'Internal error exposed')
        need(!errors.length, 'Uncaught renderer error')
        checks.push({ name, ...calls, activeId: state().activeId })
      } catch (cause) { throw Error(name + ': ' + cause.message) }
      finally { release(); root.unmount() }
    }

    for (const [name, live, target] of [
      ['exact first', [entry('alias'), entry('old')], 'old'],
      ['unique live SDK', [entry('old', 'sdk', 'closed'), entry('alias')], 'alias'],
      ['closed only', [entry('old', 'sdk', 'closed')], 'resumed']
    ]) await run(name, { live, settings: true }, async calls => {
      click(row('old'))
      await wait(() => !find('.command-palette'), 'Palette did not close')
      need(state().activeId === target && !state().showSettings && !calls.read.length, 'Wrong task')
      need(target === 'resumed' ? calls.created.join() === 'sdk' :
        !calls.created.length && calls.synced.join() === target && calls.selected.join() === target, 'Wrong open strategy')
    })
    for (const [name, options] of [
      ['ambiguous live SDK', { live: [entry('first'), entry('second')] }],
      ['list failed', { failLookup: true }],
      ['offline read rejected', { offline: true, failRead: true }],
      ['offline wrong owner', { offline: true, view: { ...view, providerId: 'other' } }],
      ['offline ambiguous source', { offline: true, history: [entry('old'), entry('other')] }]
    ]) await run(name, { ...options, sidebar: true }, async calls => {
      click(row('old'))
      await wait(() => find(error), 'No visible error')
      need(find(error).getClientRects().length && !state().activeId && !find(modal), 'Unsafe fallback')
      need(!calls.selected.length && (options.offline ? calls.read.join() === 'old' :
        !calls.read.length && !calls.created.length), 'Unexpected fallback')
    })
    await run('collapsed sidebar, keyboard, draft and retry', { sidebar: true, offline: true }, async (calls, _, options) => {
      need(find('.sidebar-collapsed'), 'Sidebar must be collapsed')
      const input = find('.command-palette-input')
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Record old')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      key(input, 'Enter')
      await wait(() => find(modal), 'Missing read-only dialog')
      need(!find('.command-palette') && find(modal).contains(document.activeElement), 'Competing dialogs')
      need(!state().activeId && state().showNewSession && !find(modal + ' textarea'), 'Live editor opened')
      need(!find('[data-offline-draft]').open && !find(modal).innerText.includes(draft), 'Draft revealed')
      click('[data-offline-draft] summary')
      need(find('[data-offline-draft-text]').innerText === draft, 'Wrong draft')
      click('[data-offline-retry]')
      await wait(() => find('.offline-history-alert')?.innerText.includes('未发送'), 'Missing retry notice')
      need(calls.read.join() === 'old,old' && !calls.sent, 'Unexpected retry')
      options.offline = false
      click('[data-offline-retry]')
      await wait(() => state().activeId === 'resumed' && !find(modal), 'Recovery failed')
      need(!state().showCommandPalette && calls.created.join() === 'sdk,sdk,sdk', 'Wrong history retry')
    })
    await run('grouped history to original settings', {
      offline: true, history: [entry('old'), entry('next', 'next-sdk')].map(item => ({ ...item, workItemId: 'group' }))
    }, async calls => {
      click('[data-command-id$=":executions"]')
      need(find('.command-palette-task-scope') && !calls.lookups, 'Opening a group ran a command')
      click(row('old'))
      await wait(() => find(modal), 'Missing grouped record')
      click('[data-offline-settings]')
      await wait(() => state().showSettings, 'No settings')
      need(state().settingsContext === 'offline-history:fixture' && !state().showCommandPalette, 'Wrong provider')
    })
    await run('pending review from settings', { offline: true, settings: true }, async () => {
      click(row('old'))
      await wait(() => find(modal), 'Missing pending review')
      click('[data-offline-review]')
      need(state().showTaskRecovery && !state().showSettings && !state().showCommandPalette, 'Review hidden')
    })
    await run('double click', { hold: 'lookup' }, async (calls, release) => {
      click(row('old')); click(row('old')); release()
      await wait(() => state().activeId === 'resumed', 'Not resumed')
      need(calls.lookups === 1 && calls.created.join() === 'sdk', 'Recreated twice')
    })
    for (const fromSidebar of [false, true]) await run(fromSidebar ? 'sidebar then palette' : 'newer palette selection',
      { hold: 'lookup', fromSidebar, live: [entry('old'), entry('next', 'next-sdk')] }, async (calls, release) => {
        if (fromSidebar) {
          click('[data-session-id="old"] .session-card-open')
          flushSync(() => state().setShowCommandPalette(true))
        } else click(row('old'))
        click(row('next'))
        await wait(() => state().activeId === 'next', 'Newer task not selected')
        release()
        await tick()
        need(state().activeId === 'next' && calls.selected.join() === 'next' && !calls.created.length, 'Stale navigation')
      })
    for (const hold of ['lookup', 'create', 'read']) await run('Escape during ' + hold,
      { hold, offline: hold === 'read' }, async (calls, release) => {
        click(row('old'))
        await wait(() => hold === 'lookup' ? calls.lookups : hold === 'create' ? calls.created.length : calls.read.length, 'IPC not reached')
        key(document.activeElement, 'Escape')
        release()
        await tick()
        need(!state().activeId && state().showNewSession && !state().showCommandPalette && !find(modal), 'Stale reopen')
        if (hold === 'lookup') need(!calls.created.length, 'Cancelled lookup resumed')
      })
    await run('record replaced during lookup', { hold: 'lookup' }, async (calls, release) => {
      click(row('old'))
      flushSync(() => useStore.setState({ history: [entry('old', 'replaced')] }))
      release()
      await wait(() => find(error), 'Changed record not reported')
      need(!calls.created.length && !calls.read.length && !state().activeId, 'Replaced record opened')
    })
    await run('session changed during offline read', { hold: 'read', offline: true }, async (calls, release) => {
      click(row('old'))
      await wait(() => calls.read.length, 'Read not reached')
      flushSync(() => useStore.setState({ activeId: 'newer-selection' }))
      release()
      await tick()
      need(!find(modal) && !find(error) && state().activeId === 'newer-selection', 'Stale feedback or navigation')
    })
    await run('welcome draft edited during restore', { hold: 'create' }, async (calls, release, options) => {
      click(row('old'))
      await wait(() => calls.created.length, 'Restore not reached')
      options.editedDraft = { ...state().welcomeDraft, text: 'Newer unsent draft', draftVersion: 8 }
      flushSync(() => useStore.setState({ welcomeDraft: options.editedDraft }))
      release()
      await wait(() => state().sessions.resumed, 'Session registration not observed')
      need(!state().activeId && state().showNewSession && !find(error), 'Restore replaced the draft editor')
    })
    return { checks, errors }
  }
`

const runner = `
  const { app, BrowserWindow, session } = require('electron')
  const { writeFileSync } = require('node:fs')
  const [profile, html, output] = process.argv.slice(2)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.whenReady().then(async () => {
    const errors = []
    session.defaultSession.webRequest.onBeforeRequest((request, reply) => {
      const external = !/^(file|data):/.test(request.url)
      if (external) errors.push('Unexpected external request')
      reply({ cancel: external })
    })
    const win = new BrowserWindow({ show: false, width: 1024, height: 760, webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false
    } })
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    await win.loadFile(html)
    const result = await win.webContents.executeJavaScript('window.checkPalette()')
    writeFileSync(output, JSON.stringify({ ...result, errors: errors.concat(result.errors) }), { flag: 'wx' })
    app.exit(0)
  }).catch(error => { console.error(error); app.exit(1) })
`

const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-palette-history-'))
const profile = join(root, 'profile')
mkdirSync(profile)
const main = join(root, 'main.cjs'), html = join(root, 'index.html'), output = join(root, 'result.json')
buildSync({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' },
  platform: 'browser', jsx: 'automatic', bundle: true, outfile: join(root, 'fixture.js'),
  loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"development"' } })
writeFileSync(main, runner, { flag: 'wx' })
writeFileSync(html, '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"><main id="root"></main><script src="fixture.js"></script>', { flag: 'wx' })
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([key]) => /^(systemroot|windir|path|display|wayland_display|xdg_runtime_dir|xauthority)$/i.test(key)))
for (const key of ['CAOGEN_USER_DATA_DIR', 'CAOGEN_MEMORY_DIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) env[key] = profile
execFileSync(require('electron'), [main, profile, html, output], { cwd: root, env, timeout: 45000, windowsHide: true })
const report = JSON.parse(readFileSync(output, 'utf8'))
assert.deepEqual(report.errors, [])
assert.equal(report.checks.length, 20)
for (const check of report.checks) console.log('PASS ' + check.name)
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
