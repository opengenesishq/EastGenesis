// node scripts/desktop-button-controls-required.mjs [new-report.json]
// Offline button regression using the application's React components and CSS.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'

const icons = {
  more: 16, refresh: 14, copy: 14, check: 14, edit: 14, run: 14, stop: 14, loading: 14, close: 15, closePanel: 15, remove: 14,
  add: 14, download: 14, scan: 14, rollback: 14
}
const fixture = `
  import { createRoot } from 'react-dom/client'
  import { EGActionIcon, EGButton } from './src/renderer/src/design-system'
  import { PanelClose } from './src/renderer/src/components/workbench/PanelHeader'
  window.clicks = []
  const track = event => window.clicks.push(event.currentTarget.id)
  createRoot(document.getElementById('root')).render(
    <section className="desktop-settings">
      <div className="provider-webdav-head">
        <EGButton id="cancel" variant="ghost" size="sm" className="btn btn-sm btn-ghost">取消</EGButton>
      </div>
      <EGButton id="clean" variant="ghost" size="sm">取消</EGButton>
      <EGButton id="danger" variant="danger" size="sm" className="btn btn-sm btn-danger">删除</EGButton>
      <EGButton id="plain" bare className="btn btn-sm">取消</EGButton>
      <button id="native" type="button" className="btn btn-sm">取消</button>
      {Object.keys(${JSON.stringify(icons)}).map(name =>
        <EGButton key={name} id={name} variant="text" className={name === 'copy' ? 'copy-button' : name === 'edit' ? 'message-action-button' : 'icon-btn'}
          size={name === 'closePanel' ? 'md' : 'sm'} aria-label={name}
          icon={<EGActionIcon name={name} />} onClick={track} />)}
      <EGButton id="busy" size="sm" variant="ghost" loading onClick={track}>等待</EGButton>
      <EGButton id="locked" disabled onClick={track}>禁用</EGButton>
      <EGButton id="inactive" aria-disabled="true" onClick={track}>不可用</EGButton>
      <PanelClose label="Close panel" onClick={track} />
    </section>
  )
`
const bundle = async contents => (await build({
  stdin: { contents, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, jsx: 'automatic', outfile: 'buttons.js', write: false, define: { 'process.env.NODE_ENV': '"development"' }
})).outputFiles
const product = await bundle(fixture)
const sheets = await bundle(`
  import './src/renderer/src/styles.css'
  import './src/renderer/src/components/codex-desktop-shell.css'
  import './src/renderer/src/components/settings/desktop-settings.css'
  import './src/renderer/src/components/settings/settings-layout.css'
  import './src/renderer/src/components/routines/routine-editor.css'
`)
const css = files => files.find(f => f.path.endsWith('.css')).text
const browser = await puppeteer.launch({
  ...(process.env.EG_CHROME ? { executablePath: process.env.EG_CHROME } : { channel: 'chrome' }),
  headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND']
})
const report = { browser: await browser.version(), cases: [], errors: [] }
try {
  for (const designFirst of [false, true]) {
    const page = await browser.newPage()
    await page.setOfflineMode(true)
    page.on('pageerror', error => report.errors.push(error.message))
    page.on('console', msg => { if (['warning', 'error'].includes(msg.type())) report.errors.push(msg.text()) })
    await page.setContent('<!doctype html><html lang="zh-CN"><body><main id="root" class="caogen-desktop-shell"></main></body></html>')
    for (const files of designFirst ? [product, sheets] : [sheets, product]) await page.addStyleTag({ content: css(files) })
    await page.addStyleTag({ content: '#root, #root section { display:block; padding:16px } #root button { transition:none }' })
    await page.addScriptTag({ content: product.find(f => f.path.endsWith('.js')).text })
    await page.waitForSelector('#cancel')
    const cdp = await page.createCDPSession()
    const emulate = (motion, colors) => cdp.send('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: motion }, { name: 'forced-colors', value: colors }
    ] })
    const sample = selector => page.$eval(selector, el => {
      const box = el.getBoundingClientRect(), style = getComputedStyle(el)
      const label = getComputedStyle(el.querySelector('.eg-btn__label') || el)
      // A rotating loader's transformed bounding box grows as it turns. Measure its CSS viewport.
      const svg = el.querySelector('svg')
      const viewport = svg && getComputedStyle(svg)
      return {
        width: box.width, height: box.height, radius: style.borderRadius, color: label.color,
        size: label.fontSize, background: style.backgroundColor, border: style.border,
        icon: viewport && [parseFloat(viewport.width), parseFloat(viewport.height), viewport.strokeWidth],
        outline: style.outlineStyle, shadow: style.boxShadow, disabled: el.disabled
      }
    })
    for (const theme of ['light', 'dark']) for (const density of ['comfortable', 'compact']) {
      await emulate('no-preference', 'none')
      await page.mouse.move(1, 1)
      await page.evaluate(({ theme, density }) => {
        Object.assign(document.documentElement.dataset, { theme, density })
        window.clicks = []
        document.activeElement.blur()
      }, { theme, density })
      const sizes = {}
      for (const [name, pixels] of Object.entries(icons)) {
        const s = await sample('#' + name)
        const side = name === 'closePanel' && density === 'comfortable' ? 32 : 28
        assert.deepEqual([s.width, s.height, s.radius, ...s.icon], [side, side, '8px', pixels, pixels, '2px'], name)
        sizes[name] = [side, pixels]
      }
      assert.deepEqual(await sample('#plain'), await sample('#native'))
      // Keep the generic medium button check above, and exercise the real small PanelClose.
      const panel = '[aria-label="Close panel"]'
      assert.deepEqual(await sample(panel), await sample('#close'))
      assert.deepEqual(await sample('#cancel'), await sample('#clean'))
      await page.hover('#clean')
      const hover = await sample('#clean')
      await page.hover('#cancel')
      assert.deepEqual(await sample('#cancel'), hover)
      await page.hover('#danger')
      const danger = await sample('#danger')
      assert.equal(danger.color, 'rgb(255, 255, 255)')
      assert.equal(danger.height, 28)
      await page.hover('#more')
      const more = await sample('#more')
      for (const action of ['close', 'closePanel', 'edit', 'copy']) {
        await page.hover('#' + action)
        assert.equal((await sample('#' + action)).background, more.background)
      }
      await page.hover(panel)
      assert.equal((await sample(panel)).background, more.background)
      assert.notEqual(more.background, 'rgba(0, 0, 0, 0)')
      await page.click('#more')
      for (const id of ['busy', 'locked', 'inactive']) {
        assert.equal((await sample('#' + id)).disabled, true)
        await page.click('#' + id)
      }
      assert.deepEqual(await page.evaluate(() => window.clicks), ['more'])
      await page.focus('#clean')
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.activeElement.id), 'danger')
      const focus = await sample('#danger')
      assert.equal(focus.outline, 'none')
      assert.notEqual(focus.shadow, 'none')
      const animation = () => page.$eval('#loading svg', icon => getComputedStyle(icon).animationName)
      assert.notEqual(await animation(), 'none')
      await emulate('reduce', 'active')
      assert.equal(await animation(), 'none')
      const forced = await sample('#danger')
      assert.equal(forced.outline, 'solid')
      assert.equal(forced.shadow, 'none')
      report.cases.push({ designFirst, theme, density, sizes, hover, danger, more, focus, forced })
    }
    await page.close()
  }
  assert.deepEqual(report.errors, [])
  if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log('PASS', report.cases.length, 'theme/density/cascade cases,', Object.keys(icons).length, 'actions, disabled, focus, forced colors and reduced motion')
} finally {
  await browser.close()
}
