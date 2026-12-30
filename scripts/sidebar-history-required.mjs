#!/usr/bin/env node
// Wires the public Sidebar React component to its real renderer store in a
// hidden, offline Electron window. Only the main process bridge is synthetic.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)
const root = mkdtempSync(join(tmpdir(), 'eg-sidebar-history-'))
const profile = join(root, 'profile')
const file = join(root, 'checks.json')
const reportPath = resolve('test-results/sidebar-history/latest.json')
const report = {
  schemaVersion: 1, status: 'failed', startedAt: new Date().toISOString(), releaseClaim: false,
  scope: 'Hidden Electron window, mounted Sidebar and real renderer store. Synthetic IPC. No real session, external network or Provider.',
  checks: []
}

const fixture = `
  import { createRoot } from 'react-dom/client'
  import { flushSync } from 'react-dom'
  import { useStore } from './src/renderer/src/store'
  import Sidebar from './src/renderer/src/components/Sidebar'

  const waitUntil = async predicate => {
    const until = performance.now() + 5000
    while (!predicate()) {
      if (performance.now() > until) throw new Error('Sidebar did not finish navigation')
      await new Promise(done => setTimeout(done, 10))
    }
  }
  const noop = () => {}
  const empty = async () => []
  const base = useStore.getState()
  const entry = (id, sdkSessionId = 'sdk', status = 'idle') => ({
    id, sdkSessionId, title: 'History ' + id, updatedAt: 1, createdAt: 1, status,
    cwd: '/fixture', engine: 'openai', taskStrategy: 'execute', permissionMode: 'acceptEdits',
    model: 'offline', providerId: 'fixture', businessLineId: 'assistant',
    costUsd: 0, contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
  })

  window.runHistory = async () => {
    const checks = []
    const check = async (scenario, live) => {
      const actions = [], created = [], synced = []
      let reads = 0, release
      const held = new Promise(resolve => { release = resolve })
      const mount = document.getElementById('root')
      const root = createRoot(mount)
      const history = [entry('old', scenario === 'missing-id' ? '' : 'sdk')]
      if (scenario === 'last-click') history.push(entry('second', 'second-sdk'))
      window.agentDesk = {
        onTaskActivityChanged: () => noop,
        listTaskActivity: async () => ({ items: [], unreadCount: 0 }),
        listSessions: async () => {
          reads++
          if (scenario === 'lookup-failed') throw new Error('Synthetic lookup failed')
          if (reads === 1 && (scenario === 'double-click' || scenario === 'last-click')) await held
          return live
        },
        setBrowserContextVisible: empty, listPendingPermissions: empty, getTranscript: empty,
        listHistory: empty, listProjects: empty, listProjectWorkspaces: empty, listTaskSnapshots: empty,
        listModelAttemptReconciliations: empty, listProjectWorkItems: empty, listSupervisorRuns: empty,
        createSession: async options => {
          created.push(options.resumeSdkSessionId)
          return entry('resumed', options.resumeSdkSessionId)
        }
      }
      useStore.setState({
        ...base, history, activeId: null, sessions: {}, order: [], showNewSession: true,
        settings: { ...base.settings, language: 'zh', layout: { ...base.settings.layout, sidebarCollapsed: false } },
        syncSession: async id => {
          const ok = await base.syncSession(id)
          if (ok) synced.push(id)
          return ok
        },
        selectSession: id => {
          const syncedFirst = synced.includes(id) && useStore.getState().sessions[id]
          actions.push((syncedFirst ? 'select-synced:' : 'select-missing:') + id)
          base.selectSession(id)
        },
        resumeFromHistory: async (record, isCurrent) => {
          actions.push('resume:' + record.id)
          return base.resumeFromHistory(record, isCurrent)
        }
      }, true)
      try {
        flushSync(() => root.render(<Sidebar experienceMode="assistant" language="zh" onExperienceModeChange={noop} />))
        const click = id => {
          const target = mount.querySelector('.history-card[data-session-id="' + id + '"] .session-card-open')
          if (!target || target.disabled || !target.getClientRects().length) throw new Error('Missing history entry ' + id)
          target.click()
        }
        click('old')
        if (scenario === 'double-click') click('old')
        if (scenario === 'last-click') {
          click('second')
          await waitUntil(() => useStore.getState().activeId === 'second')
        }
        release()
        // Let the delayed IPC turn finish even if the newer choice is already visible.
        await new Promise(done => setTimeout(done, 0))
        await waitUntil(() => mount.querySelector('.sidebar-empty[role="status"], .session-card-open[aria-current="page"]'))
        const message = mount.querySelector('.sidebar-empty[role="status"]')?.textContent?.trim()
        if (message) actions.push('message')
        const state = useStore.getState()
        const selected = mount.querySelector('.session-card-open[aria-current="page"]')?.closest('[data-session-id]')?.dataset.sessionId
        checks.push({ id: 'history-' + scenario, actual: actions, reads, created, synced, activeId: state.activeId, selected: selected ?? null })
      } finally {
        release()
        root.unmount()
      }
    }
    await check('absent', [])
    await check('exact', [entry('old')])
    await check('unique', [entry('new')])
    await check('ambiguous', [entry('new'), entry('other')])
    await check('exact-first', [entry('new'), entry('old')])
    await check('closed-exact', [entry('old', 'sdk', 'closed'), entry('new')])
    await check('closed-only', [entry('old', 'sdk', 'closed')])
    await check('double-click', [])
    await check('last-click', [entry('old'), entry('second', 'second-sdk')])
    await check('lookup-failed', [])
    await check('missing-id', [])
    return checks
  }
`

const runner = `
  const { app, BrowserWindow, session } = require('electron')
  const { writeFileSync } = require('node:fs')
  const [profile, html, file] = process.argv.slice(2)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.whenReady().then(async () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_request, cb) => cb({ cancel: true }))
    const win = new BrowserWindow({ show: false, webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false
    } })
    const errors = []
    win.webContents.on('console-message', event => {
      if (event.level === 'error') errors.push(event.message)
    })
    await win.loadFile(html)
    const checks = await win.webContents.executeJavaScript('window.runHistory()')
    writeFileSync(file, JSON.stringify({ checks, errors, electron: process.versions.electron }))
    app.exit(0)
  }).catch(error => { console.error(error); app.exit(1) })
`

try {
  const main = join(root, 'run.cjs'), html = join(root, 'index.html')
  mkdirSync(profile)
  buildSync({ stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, outfile: join(root, 'fixture.js'), platform: 'browser', jsx: 'automatic',
    loader: { '.png': 'dataurl' }, define: { 'process.env.NODE_ENV': '"development"' } })
  writeFileSync(main, runner)
  writeFileSync(html, '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="./fixture.css"><main id="root"></main><script src="./fixture.js"></script>')
  const env = { ...process.env, CAOGEN_USER_DATA_DIR: profile, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile }
  delete env.ELECTRON_RUN_AS_NODE
  execFileSync(require('electron'), [main, profile, html, file], { cwd: root, env, timeout: 30000, windowsHide: true })
  const result = JSON.parse(readFileSync(file, 'utf8'))
  report.electron = result.electron
  report.checks = result.checks
  assert.deepEqual(result.errors, [])
  const expected = {
    absent: ['resume:old'], exact: ['select-synced:old'], unique: ['select-synced:new'], ambiguous: ['message'],
    'exact-first': ['select-synced:old'], 'closed-exact': ['select-synced:new'], 'closed-only': ['resume:old'],
    'double-click': ['resume:old'], 'last-click': ['select-synced:second'], 'lookup-failed': ['message'],
    'missing-id': ['resume:old', 'message']
  }
  assert.deepEqual(report.checks.map(row => row.id), Object.keys(expected).map(id => 'history-' + id))
  for (const check of report.checks) {
    check.expected = expected[check.id.slice('history-'.length)]
    assert.deepEqual(check.actual, check.expected, check.id)
    const action = check.expected[0]
    const id = check.expected.includes('message') ? null : action === 'resume:old' ? 'resumed' : action.split(':')[1]
    assert.equal(check.activeId, id, check.id)
    assert.equal(check.selected, id, check.id)
    assert.deepEqual(check.created, id === 'resumed' ? ['sdk'] : [], check.id)
    if (check.id === 'history-double-click') assert.equal(check.reads, 1)
    if (check.id === 'history-last-click') assert.deepEqual(check.synced, ['second'])
    check.matched = true
    console.log('PASS ' + check.id)
  }
  report.status = 'passed'
} finally {
  report.finishedAt = new Date().toISOString()
  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}
