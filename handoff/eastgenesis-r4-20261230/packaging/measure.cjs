'use strict'
// One isolated launch, using the R3 timing landmarks. Only measure.py supplies
// the temporary directory, pinned application copy and verified fixture code.
const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: pause } = require('node:timers/promises')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')

const [flag, root, mode, factor, exeHash, asarHash] = process.argv.slice(2)
assert.equal(flag, '--isolated-launch')
const scale = Number(factor)
const iteration = [1, 1.25, 1.5, 2].indexOf(scale) + 1
assert(iteration && ['empty', 'provider', 'global'].includes(mode))
const work = process.cwd()
const exe = path.resolve(work, '../app/EastGenesis.exe')
function hash(file) {
  const h = createHash('sha256')
  const block = Buffer.alloc(1024 * 1024)
  const fd = fs.openSync(file, 'r')
  try {
    let n
    while ((n = fs.readSync(fd, block, 0, block.length, null))) h.update(block.subarray(0, n))
    return h.digest('hex')
  } finally { fs.closeSync(fd) }
}
assert.equal(hash(exe), exeHash)
assert.equal(hash(path.resolve(work, '../app/resources/app.asar')), asarHash)
const req = createRequire(path.resolve(root, 'package.json'))
const { profileEnvironment, listen } = req('./scripts/session-restart-loopback-required.cjs')
const pp = req('puppeteer-core')
const row = {mode, scale, iteration, stage: 'profile'}

async function measure() {
  const env = profileEnvironment(path.resolve(work, 'p'), 1)
  Object.assign(env, {HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: '127.0.0.1,localhost'})
  const server = net.createServer()
  const port = await listen(server)
  await new Promise(resolve => server.close(resolve))
  const url = 'http://127.0.0.1:' + port
  const args = [
    '--disable-gpu', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=localhost;127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=' + port,
    '--force-device-scale-factor=' + scale, '--user-data-dir=' + env.CAOGEN_USER_DATA_DIR
  ]
  row.stage = 'launch'
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const child = spawn(exe, args, {cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
  child.stdout.pipe(process.stdout, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  const exit = once(child, 'exit').catch(() => [])
  const limit = setTimeout(() => { if (child.exitCode === null) child.kill() }, 90000)
  let browser
  try {
    let ready = false
    while (elapsed() < 24000 && child.exitCode === null) {
      try {
        if ((await fetch(url + '/json/version', {signal: AbortSignal.timeout(1000)})).ok) {
          ready = true
          break
        }
      } catch {}
      await pause(75)
    }
    assert(ready)
    row.debugReadyMs = elapsed()
    row.stage = 'onboarding'
    browser = await pp.connect({browserURL: url, defaultViewport: null, protocolTimeout: 18000})
    const target = await browser.waitForTarget(t => t.type() === 'page' && t.url().startsWith('file:'), {timeout: 14000})
    const main = await target.page()
    main.setDefaultTimeout(14000)
    await main.waitForSelector('.first-launch-onboarding', {visible: true})
    row.firstRunReadyMs = elapsed()
    row.layout = await main.evaluate(() => ({width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      paint: performance.getEntriesByType('paint').map(p => [p.name, Math.round(p.startTime)]),
      overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth)}))
    assert.equal(row.layout.dpr, scale)
    assert.equal(row.layout.overflow, 0)
    row.stage = 'empty'
    assert.deepEqual(await main.evaluate(async () => [(await window.agentDesk.listProviders()).length,
      (await window.agentDesk.listSessions()).length]), [0, 0])
    row.fresh = true
    await main.click('.first-launch-onboarding button.btn-ghost')
    await main.waitForSelector('.first-launch-onboarding', {hidden: true})
    await main.waitForSelector('[data-composer-action="connect"]', {visible: true})
    const settingsAt = elapsed()
    row.stage = 'settings'
    await main.click('[data-composer-action="connect"]')
    await main.waitForSelector('.settings-page', {visible: true})
    row.settingsMs = elapsed() - settingsAt
    if (mode !== 'empty') {
      row.stage = 'configure'
      const count = await main.evaluate(async mode => {
        const api = window.agentDesk, ids = []
        for (let i = 0; i < (mode === 'global' ? 2 : 1); i++) {
          const p = await api.createProvider({name: 'Test ' + i, baseUrl: 'http://127.0.0.1:' + (i + 1) + '/v1',
            engine: 'openai', authMode: 'none', openaiProtocol: 'chat', models: ['local-model-' + i]})
          if (!p.ready || p.hasToken) throw Error('fixture config')
          ids.push(p.id)
        }
        await api.updateSettings({defaultProviderId: ids[0], defaultModel: 'auto'})
        return ids.length
      }, mode)
      assert.equal(count, mode === 'global' ? 2 : 1)
    }
    await main.click('.settings-page-back')
    await main.waitForSelector('.welcome-composer-input', {visible: true})
    if (mode === 'empty') {
      row.stage = 'plan'
      await main.click('[data-welcome-choose-plan]')
      await main.waitForSelector('[data-welcome-local-note]', {visible: true})
      row.observed = 'offline plan'
    } else {
      row.stage = 'scope'
      const selector = '[data-welcome-scope="' + mode + '"]'
      await main.waitForSelector(selector + ':enabled')
      await main.click('.welcome-model-menu > summary')
      await main.click(selector)
      await main.waitForSelector(selector + '[aria-pressed=true]')
      row.observed = await main.$eval('[data-welcome-scope][aria-pressed=true]', e => e.dataset.welcomeScope)
      assert.equal(row.observed, mode)
      await main.keyboard.press('Escape')
    }
    assert.equal(await main.evaluate(async () => (await window.agentDesk.listSessions()).length), 0)
    if (mode !== 'empty') {
      row.stage = 'task window'
      const id = await main.evaluate(async ({cwd, mode}) => {
        const api = window.agentDesk, p = (await api.listProviders())[0]
        return (await api.createSession({cwd, providerId: p.id, engine: 'openai', model: p.models[0],
          title: 'Local window check', unassigned: true, routingScope: mode, taskStrategy: 'view'})).id
      }, {cwd: env.USERPROFILE, mode})
      assert(id)
      const existing = new Set(browser.targets())
      const openedAt = elapsed()
      await main.evaluate(id => window.agentDesk.openTaskWindow(id), id)
      const second = await browser.waitForTarget(t => !existing.has(t) && t.type() === 'page' &&
        t.url().startsWith('file:'), {timeout: 15000})
      const sub = await second.page()
      await sub.waitForSelector('[data-task-window-session] .composer-input', {visible: true, timeout: 15000})
      row.windowMs = elapsed() - openedAt
      row.independent = await sub.evaluate(id => ({correctTask: window.agentDesk.taskWindowSessionId === id,
        dpr: devicePixelRatio, width: innerWidth, height: innerHeight,
        overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth)}), id)
      assert(row.independent.correctTask)
      assert.equal(row.independent.overflow, 0)
      assert.equal(row.independent.dpr, scale)
      await sub.close({runBeforeUnload: true})
    }
    row.stage = 'working set'
    // The executable lives in a fresh directory specific to this measurement.
    // Count only exact-path matches. Private bytes are distinct from working set.
    const inspect = [
      "$ErrorActionPreference='Stop'",
      '$main=Get-Process -Id ' + child.pid,
      '$rss=$main.WorkingSet64',
      '$file=$main.Path',
      'if (!$file -or $file -ne $env:EG_MEASURE_FILE) {throw "wrong path"}',
      '$all=@(Get-Process -Name $main.ProcessName -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $file })',
      'if ($all.Id -notcontains $main.Id) {throw "missing primary"}',
      '$bytes=($all | Measure-Object -Property PrivateMemorySize64 -Sum).Sum',
      '[pscustomobject]@{rss=$rss;privateBytes=$bytes;count=$all.Count} | ConvertTo-Json -Compress'
    ].join('; ')
    const mem = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', inspect],
      {env: {...env, EG_MEASURE_FILE: exe}, windowsHide: true, encoding: 'utf8', timeout: 12000}))
    row.mainRssMiB = Math.round(mem.rss / 1048576)
    row.sameExeProcesses = mem.count
    row.sameExePrivateMiB = Math.round(mem.privateBytes / 1048576)
    assert(Number.isSafeInteger(row.mainRssMiB) && row.mainRssMiB > 0)
    assert(Number.isSafeInteger(row.sameExeProcesses) && row.sameExeProcesses > 0)
    assert(Number.isSafeInteger(row.sameExePrivateMiB) && row.sameExePrivateMiB > 0)
    row.stage = 'close'
    const closing = elapsed()
    await main.close({runBeforeUnload: true})
    const [code] = await Promise.race([exit, pause(11000, [], {ref: false})])
    row.exitMs = elapsed() - closing
    row.code = code
    assert.equal(code, 0)
    row.stage = 'complete'
  } finally {
    clearTimeout(limit)
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await exit
    }
    await browser?.disconnect().catch(() => {})
  }
}
measure().catch(() => { process.exitCode = 1 }).finally(() => {
  fs.writeFileSync('sample.json', JSON.stringify(row), {flag: 'wx'})
})
