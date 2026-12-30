// Run the archived rotated-handle control independently of the normal 100
// assertions, followed by real component transitions in a second fresh profile.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
assert.ok(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell executable')
assert.match(basename(realpathSync(process.env.EG_CHROME)), /^chrome-headless-shell(?:\.exe)?$/i)
const { checkRenderer } = await import('./fixtures/desktop-renderer.mjs')
const plugin = {
  name: 'desktop-assist-memory',
  setup(build) {
    build.onResolve({ filter: /^(?:\.\.\/)+store$/ }, () => ({ path: 'store', namespace: 'desktop-fixture' }))
    build.onResolve({ filter: /practice-frames\.js\?url&no-inline$/ }, () => ({ path: 'audio', namespace: 'desktop-fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'desktop-fixture' }, ({ path }) => ({
      contents: path === 'store'
        ? 'export const useStore = Object.assign(pick => pick(window.assistStore), {getState:()=>window.assistStore})'
        : "export default 'about:blank'",
      loader: 'js'
    }))
  }
}
async function transitions({ page, settle, check, report }) {
  report.scope = 'Headless shell only. Real portal, modal and panel. Simulated task, settings and IPC. No desktop or provider.'
  report.transitions = []
  report.afterExpiry = []
  const launcher = '[data-desktop-assist-open]'
  const target = '[data-desktop-target]'
  const control = '[data-assist-ref]'
  const refresh = '[data-assist-refresh]'
  const back = '[data-assist-back]'
  const list = '[data-assist-list]'
  const recover = '[data-assist-recover]'
  const cancel = '[data-assist-cancel]'
  const review = '[data-assist-review]'
  const start = '[data-assist-start]'
  const draft = '[data-assist-instruction]'
  const panel = '.desktop-assist-shell'
  const scenario = async (name, ...args) => {
    await page.evaluate((name, args) => window.scenario[name](...args), name, args)
    await settle()
  }
  const has = selector => page.evaluate(s => !!document.querySelector(s), selector)
  const active = selector => page.evaluate(s => document.activeElement.matches(s), selector)
  const press = async key => { await page.keyboard.press(key); await settle() }
  const tabTo = async selector => {
    for (let n = 0; n < 36; n++) {
      if (await active(selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error('Tab could not reach ' + selector)
  }
  const activate = async (selector, key = 'Enter') => { await tabTo(selector); await press(key) }
  const pending = () => page.waitForFunction(() => window.scenario.pending())
  const open = async () => { await activate(launcher); await page.waitForSelector(list); await settle() }
  const close = async () => { await press('Escape'); assert.ok(!await has(panel)) }
  const inspect = async () => { await activate(target); await page.waitForSelector(control); await settle() }
  const clean = async () => !await has([control, target, start, review, draft, '.da-picture', '[data-assist-point]'].join(','))
  const top = () => page.evaluate(() => !!document.activeElement.closest('[role=dialog]')?.querySelector('[data-front-action]'))
  const approve = async () => {
    await activate(control, 'Space')
    await activate('[data-assist-restrict]', 'Space')
    await tabTo(draft)
    await page.keyboard.type('manual draft')
    await activate(review, 'Space')
    await tabTo(start)
    assert.ok(await has(start + ':enabled'))
  }
  for (const [lang, theme, width] of [['zh', 'light', 360], ['en', 'dark', 1080]]) {
    const note = (label, ok) => report.transitions.push({ label: lang + ' ' + label, ok: Boolean(ok) })
    await page.setViewport({ width, height: 820 })
    const reset = settings => scenario('reset', lang, theme, settings)
    await reset()
    await open()
    await scenario('wait', 'read')
    await activate(target)
    await pending()
    await tabTo(cancel)
    await scenario('overlay', true)
    await tabTo('[data-front-action]')
    await press('Tab')
    note('Tab stays in upper dialog', await top())
    await page.keyboard.down('Shift')
    await page.keyboard.press('Tab')
    await page.keyboard.up('Shift')
    note('reverse Tab wraps inside upper dialog', await active('[data-front-action]'))
    await scenario('resume')
    note('late read respects deliberate focus in another dialog', await top() && await has(control))
    await press('Escape')
    note('Escape closes only the upper dialog and restores focus', await active(cancel) && !await has('[data-front-action]'))
    await close()
    note('closing the panel restores the original task launcher', await active(launcher))

    await reset()
    await open()
    await scenario('wait', 'read')
    await activate(target)
    await pending()
    await scenario('overlay', true)
    await tabTo('[data-front-action]')
    await scenario('overlay', 'busy')
    await scenario('resume')
    note('a disabled upper control does not give a pending preview focus',
      await page.evaluate(() => !document.activeElement.closest('.desktop-assist-shell')))
    await press('Tab')
    note('upper layer retains keyboard navigation', await top())
    await scenario('changeTask')
    note('switching tasks removes only the prior panel', !await has(panel) && await top())
    await press('Escape')
    note('detached launcher cannot be restored in the new task', !await has('[role=dialog]'))

    await reset()
    await open()
    await scenario('wait', 'read')
    await activate(target)
    await pending()
    await scenario('changeTask')
    note('switching tasks releases pending read and unmounts the dialog',
      !await has(panel) && await page.evaluate(() => window.trace.releases.length === 1))
    await open()
    await inspect()
    await tabTo(draft)
    await page.keyboard.type('beta draft')
    await scenario('resume')
    note('late reply cannot overwrite the next task preview', await page.$eval(control, el => el.textContent.includes('beta-2')))
    note('late reply leaves the next draft and focus alone',
      await active(draft) && await page.$eval(draft, el => el.value === 'beta draft'))
    await close()

    await reset()
    await open()
    await inspect()
    await approve()
    await scenario('settings', { language: lang === 'zh' ? 'en' : 'zh' })
    await scenario('settings', { language: lang })
    note('round trip language change cannot restore consent', await has(review + ':not(:checked)') && await has(start + ':disabled'))
    await activate(review, 'Space')
    await tabTo(start)
    await scenario('settings', { guiAutomationEnabled: false })
    note('revocation removes preview, controls and approved action', await clean() && await has(recover))
    note('revocation retains keyboard recovery inside the visible panel',
      await page.evaluate(() => !!document.activeElement.closest('.desktop-assist-shell')))
    await scenario('settings', { guiAutomationEnabled: true })
    note('re-enabling does not re-read the window or resurrect a grant',
      await clean() && await page.evaluate(() => window.trace.lists === 1 && window.trace.reads.length === 1))
    if (await has(list + ':enabled')) {
      await activate(list)
      await inspect()
    }
    note('an explicit new choice preserves only the draft and empty restricted scope',
      await has(draft) && await page.$eval(draft, el => el.value === 'manual draft') &&
      await has('[data-assist-restrict]:checked') && !await has('[data-share-ref]:checked') &&
      await has(review + ':not(:checked)') && await has(start + ':disabled') &&
      await page.evaluate(() => window.trace.lists === 2 && window.trace.reads.length === 2))
    await close()

    await reset()
    await open()
    await scenario('wait', 'read')
    await activate(target)
    await pending()
    await scenario('settings', { sandboxMode: 'disabled' })
    await scenario('resume')
    note('blocked policy discards a late read and disables refresh', await clean() && await has(list + ':disabled'))
    await scenario('settings', { sandboxMode: 'host' })
    note('restoring policy requires explicit list refresh', await clean() && await has(list + ':enabled'))
    await close()

    await reset()
    await open()
    await inspect()
    await scenario('wait', 'poll')
    await activate('[data-assist-follow]', 'Space')
    await pending()
    await scenario('settings', { driveMode: 'spark' })
    await scenario('resume')
    note('an in-flight follow response cannot restore a revoked preview', await clean() && await has(list + ':disabled'))
    await close()

    await reset()
    await open()
    await inspect()
    await tabTo(draft)
    await scenario('expire')
    note('expiration offers the focused refresh action', await active(refresh))
    await activate(refresh)
    note('keyboard refresh after expiry returns to control search', await active('.da-review input[type=search]'))
    await scenario('expire')
    await activate(back)
    report.afterExpiry.push(await page.evaluate(() => ({
      tag: document.activeElement.tagName,
      attributes: [...document.activeElement.attributes].map(attr => attr.name),
      targets: [...document.querySelectorAll('[data-desktop-target]')].map(el => el.dataset.desktopTarget),
      lists: window.trace.lists
    })))
    note('keyboard re-selection after expiry returns to search with rotated identifiers',
      await active('.da-choose input[type=search]') && await has('[data-desktop-target="alpha-2"]'))
    await press('Enter')
    note('a repeated Enter after returning does not refresh again or select a new target',
      await page.evaluate(() => window.trace.lists === 2 && window.trace.reads.length === 2))
    await close()

    await reset({ sandboxMode: 'disabled' })
    await open()
    note('blocked policy at mount never requests a native window list',
      await clean() && await has(list + ':disabled') && await page.evaluate(() => !window.trace.lists))
    await close()
    await reset({ guiAutomationEnabled: false })
    await open()
    await inspect()
    note('initial local preview still requires enabling collaboration before sharing',
      await has('[data-assist-enable]:not(:checked)') && await has(start + ':disabled') && !await has(review))
    await close()
    note('no model, desktop action or voice request', await page.evaluate(() => window.forbidden.length === 0))
  }
  assert.equal(report.transitions.length, 54)
  for (const transition of report.transitions) check(transition.ok, transition.label)
}

if (process.argv[2]) {
  await checkRenderer('desktop-assist-transitions.jsx', transitions, [plugin])
} else {
  execFileSync(process.execPath, [join(root, 'scripts/verify-r404-browser.mjs'), 'rotate', 'transitions'],
    { cwd: root, windowsHide: true, stdio: 'inherit' })
}
