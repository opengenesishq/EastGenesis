'use strict'

// Copy this probe into scripts/ in the isolated source copy. Simulate exactly
// one failed inventory read and one failed revoke, prior to business handling.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { desktop, profileEnvironment, listen, withDesktop, element, click } =
  require('./session-restart-loopback-required.cjs')
const { wait, sha, send, provider, setup, select, detach, readCard, finished, fileState } =
  require('./approval-window-loopback-required.cjs')

function controlledFailure() {
  const { ipcMain } = require('electron')
  const register = ipcMain.handle.bind(ipcMain)
  const armed = path.join(process.env.TEMP, 'test-armed')
  const attempts = new Set()
  ipcMain.handle = (name, handler) => {
    if (!['permissions:grants:list', 'permissions:grants:revoke'].includes(name)) return register(name, handler)
    return register(name, async (...args) => {
      if (fs.existsSync(armed) && !attempts.has(name)) {
        attempts.add(name)
        throw new Error('Fixture-only transport failure')
      }
      return handler(...args)
    })
  }
  desktop()
}

async function run() {
  const result = { mode: 'retry', passed: false, stage: 'start', exits: [], posts: [], authority: [],
    modes: [], unexpected: 0, mainSha256: sha(fs.readFileSync(path.join(__dirname, '../out/main/index.js'))) }
  const server = provider(result)
  try {
    const port = await listen(server)
    const env = profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(), 'eg-grant-retry-')), port)
    await withDesktop(env, result, async (browser, main) => {
      const t = { key: 'B', cwd: path.join(env.USERPROFILE, 'Documents', 'b') }
      await setup(main, port, [t], result)
      await select(main, t)
      await detach(browser, main, t)
      const pages = [main, t.page]
      assert(await send(t.page, t.id, 'B'))
      await readCard(pages, t, 'B')
      await click(t.page, '.permission-card .permission-actions button:nth-child(2)')
      await finished(pages, t, 'B')
      await click(main, '[data-sidebar-action="settings"]')
      await element(main, '[data-settings-tab="permissions"]')
      fs.writeFileSync(path.join(env.TEMP, 'test-armed'), '1', { flag: 'wx' })
      const state = () => main.evaluate(async () => ({
        rows: document.querySelectorAll('.gui-grant-row').length,
        retry: document.querySelectorAll('.gui-grant-heading[role="alert"] button:enabled').length,
        authoritative: (await window.agentDesk.listToolCapabilityGrants()).length,
        diagnosticLeaked: document.body.innerText.includes('Fixture-only transport failure')
      }))
      result.stage = 'read-failed'
      await click(main, '[data-settings-tab="permissions"]')
      const retry = '.gui-grant-heading[role="alert"] button:enabled'
      await element(main, retry)
      result.readFailure = await state()
      assert.deepEqual(result.readFailure, { rows: 0, retry: 1, authoritative: 1, diagnosticLeaked: false })
      result.stage = 'read-retry'
      await click(main, retry)
      await element(main, '.gui-grant-row button:enabled')
      result.reread = await state()
      assert.deepEqual(result.reread, { rows: 1, retry: 0, authoritative: 1, diagnosticLeaked: false })
      result.stage = 'revoke-failed'
      await click(main, '.gui-grant-row button:enabled')
      await element(main, retry)
      result.revokeFailure = await state()
      assert.deepEqual(result.revokeFailure, { rows: 1, retry: 1, authoritative: 1, diagnosticLeaked: false })
      result.stage = 'manual-revoke'
      await click(main, '.gui-grant-row button:enabled')
      await main.waitForFunction(() => !document.querySelector('.gui-grant-row'), wait)
      await t.page.waitForFunction(() => !document.querySelector('.task-temporary-permissions-list li'), wait)
      result.after = await state()
      assert.deepEqual(result.after, { rows: 0, retry: 0, authoritative: 0, diagnosticLeaked: false })
      result.file = fileState(t, 'B', true)
    }, __filename)
    assert(result.posts.every(p => p.fileTool && !p.auth))
    assert.equal(result.unexpected, 0)
    result.stage = 'complete'
    result.passed = true
  } catch (error) {
    delete result.windows
    result.failure = { type: error.name, line: error.stack?.match(/retry-probe\.cjs:(\d+)/)?.[1] }
    process.exitCode = 1
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    console.log(JSON.stringify(result, null, 2))
  }
}
if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT === __filename) controlledFailure()
else run().catch(() => { process.exitCode = 1 })
