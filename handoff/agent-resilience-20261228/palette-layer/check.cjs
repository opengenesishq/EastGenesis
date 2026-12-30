#!/usr/bin/env node
// Run from an EastGenesis checkout with local dependencies already present.
// The original renderer is copied to a fresh temporary directory. Nothing is installed.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const save = (file, data) => fs.writeFileSync(file, data, { flag: 'wx' })
const json = value => JSON.stringify(value, null, 2) + '\n'

const fixture = String.raw`
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import App from './src/renderer/src/App'
  import { useStore } from './src/renderer/src/store'
  import { FIRST_LAUNCH_PROVIDER_ONBOARDING_STORAGE_KEY as onboardingKey } from './src/renderer/src/components/experience/FirstLaunchProviderOnboarding'

  const state = useStore.getState
  const base = state()
  const home = { ...base.welcomeDraft, text: '本地草稿，请保留。', draftVersion: 3 }
  const entry = {
    id: 'layer-fixture', sdkSessionId: 'sdk-fixture', providerId: 'synthetic', title: '校对三月简报',
    cwd: '/fixture', engine: 'openai', model: 'offline', businessLineId: 'assistant',
    updatedAt: 1, createdAt: 1, permissionMode: 'acceptEdits', taskStrategy: 'execute'
  }
  const draft = '请保留原稿，另列出两项建议。'
  const noop = () => {}
  const calls = { list: 0, resume: 0, read: 0, writes: 0, unexpected: [] }
  const errors = [], clicks = []
  const surface = node => node?.closest('[data-offline-history]') ? 'history' :
    node?.closest('.command-palette') ? 'palette' : node?.closest('.first-launch-onboarding') ? 'onboarding' : 'other'
  window.addEventListener('unhandledrejection', () => errors.push('unhandledrejection'))
  window.addEventListener('error', () => errors.push('error'))
  document.addEventListener('click', event => clicks.push({
    trusted: event.isTrusted, x: event.clientX, y: event.clientY,
    target: surface(event.target), summary: !!event.target.closest('[data-offline-draft] summary')
  }), true)
  window.agentDesk = new Proxy({
    onTaskActivityChanged: () => noop, onMenuCommand: () => noop,
    listTaskActivity: async () => ({ unreadCount: 0, items: [] }),
    activateLocalCompute: async () => ({ status: 'unavailable', reason: 'runtime-stopped', checkedAt: 1 }),
    getStudioResultSnapshot: async () => ({ state: 'empty', artifacts: [], acceptances: [] }),
    listSessions: async () => { calls.list++; return [] },
    createSession: async options => {
      if (options.resumeSdkSessionId !== entry.sdkSessionId) calls.unexpected.push('different session')
      calls.resume++
      throw Error('Synthetic connection unavailable')
    },
    readOfflineHistory: async id => {
      calls.read++
      if (id !== entry.id) { calls.unexpected.push('different record'); return null }
      return { sessionId: id, sdkSessionId: entry.sdkSessionId, providerId: entry.providerId,
        providerName: '演示连接', title: entry.title, pendingReview: true, truncated: false,
        messages: [{ role: 'user', text: '请帮我校对三月简报。', revisionDraft: draft },
          { role: 'assistant', text: '已核对日期和标题。' }] }
    },
    taskWindowSessionId: null
  }, { get(target, key) {
    if (key in target) return target[key]
    if (typeof key !== 'string' || key === 'then') return undefined
    if (key.startsWith('on')) return () => noop
    if (key.startsWith('list')) return async () => []
    return async () => { calls.writes++; calls.unexpected.push(key); throw Error('Unexpected operation') }
  } })
  useStore.setState({
    ...base, hydrated: true, init: async () => {}, order: [], sessions: {}, activeId: null, history: [entry],
    providers: [], providersLoaded: true, projectsLoaded: true, showNewSession: true, welcomeDraft: home,
    showSettings: false, showCommandPalette: false, showTaskRecovery: false,
    workbench: { ...base.workbench, pluginRegistry: { items: [] } },
    settings: { ...base.settings, language: 'zh', theme: innerWidth < 900 ? 'dark' : 'light',
      layout: { ...base.settings.layout, sidebarCollapsed: true } }
  }, true)
  createRoot(document.getElementById('root')).render(<App/>)
  let original, originalFocus, detached = false
  window.captureOrigin = () => {
    original = document.querySelector('.first-launch-onboarding')
    originalFocus = document.activeElement
    new MutationObserver(records => {
      for (const record of records) for (const node of record.removedNodes)
        if (node === original || node.contains(original)) detached = true
    }).observe(document.body, { childList: true, subtree: true })
    return original.contains(originalFocus) && localStorage.getItem(onboardingKey) === null
  }
  window.inspect = () => ({
    width: innerWidth, height: innerHeight,
    onboarding: !detached && original.isConnected && original === document.querySelector('.first-launch-onboarding'),
    unchangedStorage: localStorage.getItem(onboardingKey) === null,
    focus: surface(document.activeElement), originalFocus: document.activeElement === originalFocus,
    searchFocused: !!document.activeElement.closest('.command-palette-input'),
    closeFocused: !!document.activeElement.closest('[data-offline-history] .eg-dialog__close'),
    settingsFocused: !!document.activeElement.closest('[data-offline-settings]'),
    historyCount: document.querySelectorAll('[data-offline-history]').length,
    paletteCount: document.querySelectorAll('.command-palette').length,
    draftOpen: !!document.querySelector('[data-offline-draft][open]'),
    draftVisible: !!document.querySelector('[data-offline-history]')?.innerText.includes(draft),
    homeIntact: state().welcomeDraft === home && state().showNewSession && !state().order.length &&
      !state().activeId && !state().showSettings && !state().showTaskRecovery,
    clicks, calls, errors
  })
  window.hit = (selector, fraction = 0.5) => {
    const el = document.querySelector(selector), r = el.getBoundingClientRect()
    const x = Math.floor(r.left + r.width * fraction), y = Math.floor(r.top + r.height / 2)
    const receiver = document.elementFromPoint(x, y)
    return { x, y, owner: surface(receiver), hit: el.contains(receiver),
      safe: !receiver?.closest('button, a, input, [role=button], textarea, select') }
  }
`

async function prepare() {
  const repo = path.resolve(__dirname, '../../..')
  const label = process.argv[2] || 'rerun-' + Date.now()
  assert(/^[a-z0-9-]+$/.test(label), 'Use a unique lowercase label')
  const out = path.join(__dirname, label)
  assert(!fs.existsSync(out), 'This evidence directory already exists')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-layer-check-'))
  for (const name of ['src/renderer/src', 'src/shared', 'resources/icon.png',
    'node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon',
    'resources/eastgenesis/splash-dark.png', 'resources/eastgenesis/splash-light.png']) {
    fs.cpSync(path.join(repo, name), path.join(root, name), { recursive: true, force: false, errorOnExist: true })
  }
  const runner = path.join(root, 'run.cjs')
  fs.copyFileSync(__filename, runner, fs.constants.COPYFILE_EXCL)
  const result = await require('esbuild').build({
    absWorkingDir: root, nodePaths: [path.join(repo, 'node_modules')],
    bundle: true, write: false, minify: false, jsx: 'automatic', platform: 'browser', outfile: 'fixture.js',
    stdin: { resolveDir: root, loader: 'tsx', contents: fixture },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    loader: Object.fromEntries(['.png', '.svg', '.jpg', '.gif', '.webp', '.woff2', '.ttf'].map(ext => [ext, 'dataurl'])),
    plugins: [{ name: 'no-workers', setup(ctx) {
      ctx.onResolve({ filter: /\?worker$/ }, args => ({ path: args.path, namespace: 'unused' }))
      ctx.onLoad({ filter: /.*/, namespace: 'unused' }, () => ({ contents: "export default class { constructor(){ throw Error('Unused editor worker') } }" }))
    } }]
  })
  const js = result.outputFiles.find(file => file.path.endsWith('.js')).contents
  const css = result.outputFiles.find(file => file.path.endsWith('.css')).text
  const rule = /(\.offline-history-layer\s*\{[^}]*?z-index:\s*)140\b/g
  assert.equal([...css.matchAll(rule)].length, 1, 'Expected exactly one 140 rule for the history portal')
  const old = css.replace(rule, (_, prefix) => prefix + '110')
  assert.equal(old.replace(/(\.offline-history-layer\s*\{[^}]*?z-index:\s*)110\b/, (_, p) => p + '140'), css)
  save(path.join(root, 'fixture.js'), js)
  for (const z of [110, 140]) {
    save(path.join(root, z + '.css'), z === 140 ? css : old)
    save(path.join(root, z + '.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="' + z +
      '.css"><body><div id="root"></div><script src="fixture.js"></script></body></html>')
  }
  const profile = path.join(root, 'profile')
  fs.mkdirSync(profile)
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(systemroot|windir|path|display|wayland_display|xdg_runtime_dir|xauthority)$/i.test(key)))
  for (const name of ['APPDATA', 'LOCALAPPDATA', 'HOME', 'USERPROFILE', 'CAOGEN_USER_DATA_DIR', 'CAOGEN_MEMORY_DIR',
    'TEMP', 'TMP', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']) env[name] = profile
  execFileSync(require('electron'), [runner], { cwd: root, env, timeout: 90000, windowsHide: true, stdio: 'inherit' })
  const report = JSON.parse(fs.readFileSync(path.join(root, 'checks.json'), 'utf8'))
  assert.equal(report.cases.length, 4)
  const names = ['App.tsx', 'styles.css', 'store.ts', 'hooks/use-focus-trap.ts',
    'components/experience/FirstLaunchProviderOnboarding.tsx', 'components/codex-desktop-shell.css',
    'components/CommandPalette.tsx', 'components/Sidebar.tsx', 'components/task-palette-items.ts',
    'components/useHistoryNavigation.tsx', 'components/OfflineHistoryDialog.tsx', 'components/offline-history.css']
  report.sources = {}
  for (const name of names) {
    const file = 'src/renderer/src/' + name
    const hash = sha(fs.readFileSync(path.join(root, file)))
    assert.equal(hash, sha(fs.readFileSync(path.join(repo, file))), 'Source changed while validating ' + file)
    report.sources[file] = hash
  }
  report.harness = sha(fs.readFileSync(runner))
  report.bundles = { renderer: sha(js), originalCSS: sha(css), simulated110CSS: sha(old), onlyDifference: 'offline-history-layer z-index 140 vs 110' }
  report.node = process.versions.node
  report.esbuild = require('esbuild').version
  report.status = 'passed'
  fs.mkdirSync(out)
  for (const item of report.cases) for (const file of item.screens) {
    const bytes = fs.readFileSync(path.join(root, file))
    save(path.join(out, file), bytes)
    report.screens[file] = sha(bytes)
  }
  save(path.join(out, 'result.json'), json(report))
  console.log('Verified', report.cases.length, 'isolated comparisons in', label)
}

async function run() {
  const { app, BrowserWindow, session } = require('electron')
  const profile = path.join(__dirname, 'profile')
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-component-update')
  app.commandLine.appendSwitch('disable-sync')
  app.on('window-all-closed', () => {})
  await app.whenReady()
  const report = { checkedAt: new Date().toISOString(), electron: process.versions.electron, chromium: process.versions.chrome,
    scope: 'Isolated App, CommandPalette, first launch and offline dialog. Synthetic IPC. No external service.',
    releaseClaim: false, externalRequests: 0, cases: [], screens: {} }
  const sleep = ms => new Promise(done => setTimeout(done, ms))
  for (const [width, height] of [[1200, 800], [480, 680]]) for (const z of [110, 140]) {
    const name = 'z' + z + '-' + width
    console.log('Checking', name)
    const partition = session.fromPartition(name)
    partition.setPermissionRequestHandler((_c, _p, reply) => reply(false))
    partition.webRequest.onBeforeRequest((request, reply) => {
      const external = !/^(file|data|blob|about):/.test(request.url)
      if (external) report.externalRequests++
      reply({ cancel: external })
    })
    const win = new BrowserWindow({ show: false, useContentSize: true, width, height, webPreferences: {
      session: partition, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false,
      offscreen: true
    } })
    const item = { name, width, height, expectedHistoryZ: z, screens: [], consoleErrors: 0 }
    const wc = win.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('console-message', event => { if (event.level === 'error') item.consoleErrors++ })
    wc.debugger.attach('1.3')
    const send = (method, args) => wc.debugger.sendCommand(method, args)
    const evaluate = (fn, ...args) => wc.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
    const read = () => evaluate(() => window.inspect())
    const wait = async (fn, message) => {
      const deadline = Date.now() + 5000
      while (!await evaluate(fn)) {
        if (Date.now() > deadline) throw Error(name + ' ' + message)
        await sleep(25)
      }
    }
    const key = async (key, code, virtual, modifiers = 0) => {
      const fields = { key, code, windowsVirtualKeyCode: virtual, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...fields })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...fields })
      await sleep(55)
    }
    const click = async ({ x, y }) => {
      await send('Input.dispatchMouseEvent', { x, y, type: 'mouseMoved' })
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { x, y, type, button: 'left', clickCount: 1 })
      }
      await sleep(100)
    }
    const shot = async stage => {
      await sleep(180)
      const file = name + '-' + stage + '.png'
      // A hidden window can return its previous frame on the first capture.
      // Ask Chromium for a new compositor frame and sample again after paint.
      await wc.capturePage()
      await sleep(100)
      await wc.capturePage()
      await sleep(100)
      const image = await wc.capturePage()
      assert(!image.isEmpty())
      save(path.join(__dirname, file), image.toPNG())
      item.screens.push(file)
    }
    await win.loadFile(path.join(__dirname, z + '.html'))
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await wait(() => document.activeElement?.closest('.first-launch-onboarding') != null, 'Initial focus did not enter onboarding')
    assert(await evaluate(() => window.captureOrigin()))
    await key('k', 'KeyK', 75, 2)
    await wait(() => document.activeElement?.matches('.command-palette-input'), 'Ctrl+K did not focus search')
    await send('Input.insertText', { text: '三月简报' })
    await wait(() => document.querySelectorAll('[data-command-id]').length === 1 &&
      !!document.querySelector('[data-command-id="history:layer-fixture"]'), 'Search did not isolate the record')
    item.layerZ = await evaluate(() => ({
      onboarding: Number(getComputedStyle(document.querySelector('.first-launch-onboarding')).zIndex),
      palette: Number(getComputedStyle(document.querySelector('.command-palette-backdrop')).zIndex)
    }))
    assert.deepEqual(item.layerZ, { onboarding: 130, palette: 140 })
    item.paletteHit = await evaluate(() => window.hit('[data-command-id="history:layer-fixture"]'))
    assert(item.paletteHit.hit)
    if (z === 140) await shot('palette')
    await click(item.paletteHit)
    await wait(() => document.querySelector('[data-offline-history]')?.contains(document.activeElement), 'History did not take focus')
    await sleep(220)
    item.layerZ.history = await evaluate(() => Number(getComputedStyle(document.querySelector('[data-offline-history]')).zIndex))
    assert.equal(item.layerZ.history, z)
    const first = await read()
    assert(first.onboarding && first.homeIntact && first.closeFocused)
    assert.equal(first.paletteCount, 0)
    assert.equal(first.historyCount, 1)
    assert.equal(first.draftOpen, false)
    assert.equal(first.clicks.length, 1)
    assert(first.clicks[0].trusted && first.clicks[0].target === 'palette')
    item.hitTests = await evaluate(() => Object.fromEntries(Object.entries({
      close: '[data-offline-history] .eg-dialog__close', summary: '[data-offline-draft] summary',
      review: '[data-offline-review]', retry: '[data-offline-retry]', settings: '[data-offline-settings]'
    }).map(([name, selector]) => [name, window.hit(selector)])))
    for (const hit of Object.values(item.hitTests)) {
      assert(hit.x >= 0 && hit.x < first.width && hit.y >= 0 && hit.y < first.height)
      assert.equal(hit.hit, z === 140, name + ' incorrect hit ' + JSON.stringify(hit))
      assert.equal(hit.owner, z === 140 ? 'history' : 'onboarding')
    }
    await shot('history')
    await key('Tab', 'Tab', 9, 8)
    const reverse = await read()
    await key('Tab', 'Tab', 9)
    const forward = await read()
    assert(reverse.settingsFocused && forward.closeFocused)
    item.keyboard = { initialClose: first.closeFocused, reverseToSettings: reverse.settingsFocused,
      forwardToClose: forward.closeFocused, keptInHistory: [first, reverse, forward].every(s => s.focus === 'history') }
    const point = await evaluate(() => [0.5, 0.15, 0.85].map(f => window.hit('[data-offline-draft] summary', f))
      .find(p => p.safe))
    assert(point, 'No non-mutating probe coordinate')
    await click(point)
    const after = await read()
    assert.equal(after.clicks.length, 2)
    assert(after.clicks[1].trusted)
    assert.equal(after.clicks[1].target, point.owner)
    assert.equal(after.clicks[1].summary, z === 140)
    assert.equal(after.draftOpen, z === 140)
    assert.equal(after.draftVisible, z === 140)
    item.pointer = { point, actualClick: after.clicks[1], draftExpanded: after.draftOpen,
      draftVisible: after.draftVisible, focusAfterClick: after.focus }
    if (z === 140) {
      assert.equal(after.focus, 'history')
      await shot('expanded')
    }
    await key('Escape', 'Escape', 27)
    await wait(() => document.activeElement?.matches('.command-palette-input'), 'Escape did not return to search')
    const back = await read()
    assert(back.onboarding && back.searchFocused && back.historyCount === 0 && back.paletteCount === 1)
    assert(await evaluate(() => document.querySelector('.command-palette-input').value === '三月简报'))
    await key('Escape', 'Escape', 27)
    await wait(() => !document.querySelector('.command-palette') && window.inspect().originalFocus, 'Focus not returned to the original onboarding control')
    const final = await read()
    assert(final.onboarding && final.unchangedStorage && final.focus === 'onboarding' && final.originalFocus)
    assert(final.homeIntact && !final.historyCount && !final.paletteCount)
    assert.deepEqual(final.calls, { list: 1, resume: 1, read: 1, writes: 0, unexpected: [] })
    assert.deepEqual(final.errors, [])
    assert.equal(item.consoleErrors, 0)
    assert.equal(report.externalRequests, 0)
    item.afterEscape = { focusedSearch: back.searchFocused, queryRetained: true, onboardingNeverRemoved: final.onboarding,
      originalFocus: final.originalFocus, onboardingStorageUntouched: final.unchangedStorage, draftPreserved: final.homeIntact }
    item.syntheticIPC = final.calls
    item.errorEvents = final.errors
    item.matched = true
    report.cases.push(item)
    console.log('PASS', name, 'pointer', item.pointer.actualClick.target, 'expanded', item.pointer.draftExpanded)
    wc.debugger.detach()
    win.destroy()
  }
  save(path.join(__dirname, 'checks.json'), json(report))
}
if (process.versions.electron) {
  run().then(() => require('electron').app.exit(0)).catch(error => { console.error(error); require('electron').app.exit(1) })
} else {
  prepare().catch(error => { console.error(error.message); process.exitCode = 1 })
}
