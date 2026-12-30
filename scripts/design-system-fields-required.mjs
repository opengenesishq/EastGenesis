// Local React/Chromium check. Run from the repository root with an optional new evidence directory.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'

const evidence = process.argv[2]
if (evidence) mkdirSync(evidence)
const fixture = `
  import { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import ComponentShowcase from './src/renderer/src/design-system/ComponentShowcase'
  import { EGButton, EGCheck, EGField, EGInput, EGRadio, EGSelect, EGSwitch, EGTextarea } from './src/renderer/src/design-system'
  import { desktopThemeTokens } from './src/shared/desktop-personalization'
  window.pick = []
  window.toggles = []
  window.radioClicks = 0
  function Controlled() {
    const [active, setActive] = useState(false)
    return <EGSwitch id="controlled" aria-label="受控" checked={active} onChange={setActive}/>
  }
  window.applyPreference = (mode, accent) => {
    const root = document.documentElement
    root.dataset.theme = mode
    root.dataset.customColors = 'true'
    root.style.setProperty('--desktop-interface-font', 'Arial')
    root.style.setProperty('--mono', 'Consolas')
    for (const [key, value] of Object.entries(desktopThemeTokens(mode, {accent}))) {
      root.style.setProperty(key, value)
      root.style.setProperty('--desktop-theme-' + key.slice(2), value)
    }
  }
  createRoot(document.getElementById('root')).render(<>
    <ComponentShowcase/>
    <form style={{padding:12}} id="fields">
      <span id="outside">已有说明</span>
      <EGField label="现有说明" hint="附加说明">
        <EGInput id="desc" required aria-describedby="outside outside" aria-invalid="true" inputClassName="inner"/>
      </EGField>
      <EGField label="无提示" controlId="plain"><EGInput/></EGField>
      <EGField label="追问"><EGTextarea id="message"/></EGField>
      <EGField label="分组" controlId="choices" required error hint="需要选择">
        <div>
          <EGRadio name="test" id="one" type="text" label="第一项"/>
          <EGRadio name="test" id="two" label="第二项"/>
        </div>
      </EGField>
      <EGCheck type="text" label="复选" id="check"/>
      <EGSwitch type="text" aria-label="开关" id="switch" defaultChecked onChange={v => window.toggles.push(v)}/>
      <Controlled/>
      <EGRadio checked id="legacy" label="旧式单选" onClick={() => window.radioClicks++}/>
      <EGField label="未受控数字">
        <EGSelect id="numbers" defaultValue={2} placeholder="选择"
          options={[{value:0,label:'零'},{value:2,label:'二'}]} onChange={x=>window.pick.push([x,typeof x])}/>
      </EGField>
      <EGButton id="main" variant="primary">普通操作</EGButton>
      <EGButton id="reset" type="reset">重置表单</EGButton>
    </form>
  </>)
`
const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, jsx: 'automatic', platform: 'browser', outfile: 'fields.js', write: false,
  define: { 'process.env.NODE_ENV': '"development"' }
})
const browser = await puppeteer.launch({
  ...process.env.EG_CHROME ? { executablePath: process.env.EG_CHROME } : { channel: 'chrome' },
  headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run']
})
const report = { browser: await browser.version(), frames: [], preferences: [], errors: [] }
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  await page.setOfflineMode(true)
  page.on('pageerror', error => report.errors.push(error.message))
  page.on('console', msg => {
    if (['error', 'warning', 'warn'].includes(msg.type())) report.errors.push(msg.text())
  })
  await page.setContent('<!doctype html><html lang="zh-CN" data-theme="dark"><div id="root" style="height:auto"></div></html>')
  await page.addStyleTag({ content: outputFiles.find(f => f.path.endsWith('.css')).text })
  await page.addScriptTag({ content: outputFiles.find(f => f.path.endsWith('.js')).text })
  await page.waitForSelector('.eg-ds-root')
  report.fields = await page.evaluate(() => {
    const q = s => document.querySelector(s)
    const all = s => [...document.querySelectorAll(s)]
    const ids = all('[id]').map(e => e.id)
    const refs = e => (e.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
    const group = q('#choices')
    const radios = [...group.querySelectorAll('input')]
    return {
      unique: ids.length === new Set(ids).size,
      validRefs: all('[aria-describedby]').every(e => refs(e).every(id => document.getElementById(id))),
      bound: all('.eg-field__label label').every(e => !!e.control),
      named: all('input, textarea, select').every(e => e.labels?.length || e.hasAttribute('aria-label')),
      groups: all('.eg-ds-root fieldset > legend').length,
      preserved: refs(q('#desc')).map(id => document.getElementById(id)?.textContent),
      invalid: q('#desc').getAttribute('aria-invalid'),
      star: !!q('#desc.inner').closest('.eg-field').querySelector('.eg-req'),
      noHint: !q('#plain').hasAttribute('aria-describedby'),
      group: group.tagName === 'FIELDSET' && !!group.querySelector('legend') && !group.querySelector('div[required]') &&
        radios.every(r => r.required && r.getAttribute('aria-invalid') === 'true' && refs(r).length === 1),
      types: [q('#one').type, q('#check').type, q('#switch').type],
      selected: q('#numbers').value
    }
  })
  for (const [key, value] of Object.entries(report.fields)) {
    const expected = { groups: 3, preserved: ['已有说明', '附加说明'], invalid: 'true',
      types: ['radio', 'checkbox', 'checkbox'], selected: '2' }[key] ?? true
    assert.deepEqual(value, expected, key)
  }
  await page.click('label[for=plain]')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'plain')
  await page.select('#numbers', '0')
  assert.deepEqual(await page.evaluate(() => [window.pick, document.querySelector('#numbers').value]), [[[0, 'number']], '0'])
  await page.click('#one')
  await page.keyboard.press('ArrowRight')
  await page.click('#check')
  await page.click('#switch')
  const checked = () => page.$$eval('#one, #two, #check, #switch', all => all.map(e => e.checked))
  assert.deepEqual(await checked(), [false, true, true, false])
  await page.keyboard.press('Space')
  assert.deepEqual(await checked(), [false, true, true, true])
  await page.keyboard.press('Space')
  await page.click('#legacy')
  await page.click('#controlled')
  await page.click('#reset')
  await page.waitForSelector('.eg-switch.eg-on #switch:checked')
  await page.waitForSelector('.eg-switch.eg-on #controlled:checked')
  report.reset = await page.evaluate(() => [window.toggles, window.radioClicks, document.querySelector('#numbers').value])
  assert.deepEqual(report.reset, [[false, true, false], 1, '2'])
  await page.evaluate(() => scrollTo(0, 0))
  // 深浅主题和偏好色都有过渡，等界面完成绘制再量最终颜色。持续旋转的加载动画不参与等待。
  const waitForTheme = () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const transitions = document.getAnimations().filter(animation => animation instanceof CSSTransition)
    await Promise.all(transitions.map(animation => animation.finished))
  })
  for (const base of ['dark', 'light']) {
    await page.evaluate(mode => { document.documentElement.dataset.theme = mode }, base)
    for (const theme of ['dark', 'light']) for (const density of ['comfortable', 'compact']) {
      await page.click('.eg-ds-root header button:nth-child(' + (theme === 'dark' ? 1 : 2) + ')')
      await page.click('.eg-ds-root header button:nth-child(' + (density === 'comfortable' ? 3 : 4) + ')')
      await page.mouse.move(1, 1)
      await waitForTheme()
      for (const width of [1320, 1024, 800, 600, 360]) {
        await page.setViewport({ width, height: width > 800 ? 860 : 520 })
        const frame = await page.$eval('.eg-ds-root', el => {
          const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
          const rgba = color => {
            ctx.clearRect(0, 0, 1, 1)
            ctx.fillStyle = color
            ctx.fillRect(0, 0, 1, 1)
            return [...ctx.getImageData(0, 0, 1, 1).data]
          }
          const luminance = rgb => rgb.slice(0, 3).map(v => v / 255)
            .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], .05)
          const ratio = selector => {
            const target = el.querySelector(selector)
            let bg = [255, 255, 255]
            const layers = []
            for (let node = target; node; node = node.parentElement) layers.push(rgba(getComputedStyle(node).backgroundColor))
            for (const layer of layers.reverse()) bg = bg.map((v, i) => Math.round(v + (layer[i] - v) * layer[3] / 255))
            const contrast = luminance(rgba(getComputedStyle(target).color)) / luminance(bg)
            return Number(Math.max(contrast, 1 / contrast).toFixed(2))
          }
          const sizes = [...el.querySelectorAll('section:first-of-type .eg-btn--primary')].slice(1, 4)
          return {
            base: document.documentElement.dataset.theme, theme: el.dataset.theme, density: el.dataset.density, width: innerWidth,
            overflow: el.scrollWidth - el.clientWidth, heights: sizes.map(b => b.offsetHeight),
            namedHeights: sizes.every(b => b.innerText.includes(b.offsetHeight + 'px')),
            legend: el.querySelector('section:last-of-type .eg-card').innerText,
            ratios: Object.fromEntries(['.eg-req', '.eg-field__hint.eg-err', '.eg-field__hint.eg-ok', '.eg-badge--gold',
              '.eg-btn--danger', '.eg-btn--primary', '.eg-approval code'].map(s => [s, ratio(s)]))
          }
        })
        report.frames.push(frame)
        assert.deepEqual([frame.base, frame.theme, frame.density, frame.width], [base, theme, density, width])
        assert.deepEqual(frame.heights, density === 'compact' ? [28, 28, 34] : [28, 32, 40])
        assert.ok(frame.namedHeights && frame.legend.includes(frame.heights.join(' · ')))
        assert.equal(frame.overflow, 0)
        assert.ok(Object.values(frame.ratios).every(value => value >= 4.5), JSON.stringify(frame.ratios))
        if (evidence && theme !== base && width === 360 && density === 'compact') {
          await page.screenshot({ path: join(evidence, theme + '-360.png'), fullPage: true })
        }
      }
    }
  }
  for (const [mode, accent, fg] of [['dark', '#a290ec', 'rgb(0, 0, 0)'], ['light', '#604fbf', 'rgb(255, 255, 255)']]) {
    await page.evaluate((mode, accent) => window.applyPreference(mode, accent), mode, accent)
    await waitForTheme()
    const actual = await page.$eval('#main', button => {
      const style = getComputedStyle(button)
      const font = selector => getComputedStyle(document.querySelector(selector)).fontFamily
      return [style.getPropertyValue('--eg-accent').trim(), style.backgroundColor, style.color, style.fontFamily,
        font('#plain'), font('#message'), font('.eg-ds-root textarea')]
    })
    report.preferences.push(actual)
    const rgb = 'rgb(' + accent.slice(1).match(/../g).map(hex => parseInt(hex, 16)).join(', ') + ')'
    assert.deepEqual(actual, [accent, rgb, fg, 'Arial', 'Arial', 'Arial', 'Consolas'])
  }
  assert.deepEqual(report.errors, [])
  report.passed = true
  console.log('PASS', report.frames.length, 'theme/density/width combinations, control labels, keyboard, typed values and preference pairs')
} finally {
  if (evidence) writeFileSync(join(evidence, 'fields.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  await browser.close()
}
