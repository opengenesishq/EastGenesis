import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'
import { translated } from './verify-r404-discovery-translated.mjs'

assert.equal(process.argv[2], join(dirname(process.env.HOME), 'evidence'))
assert.match(basename(realpathSync(process.env.EG_CHROME)), /^chrome-headless-shell(?:\.exe)?$/i)
const baseline = process.argv[4] === '--baseline' ? '35bf3d6bed863d156edeca05fb42afaf7f6540ac' : null
const replaced = []
const plugin = {
  name: 'isolated-discovery',
  setup(build) {
    if (baseline) build.onLoad({ filter: /[\\/]components[\\/](conversation-find|InlineVisualization)\.tsx$/ }, args => {
      const path = 'src/renderer/src/components/' + basename(args.path)
      replaced.push(path)
      return { loader: 'tsx', contents: execFileSync('git', ['show', baseline + ':' + path], {
        windowsHide: true, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
      }) }
    })
    build.onLoad({ filter: /\.js$/ }, args => args.suffix === '?url&no-inline'
      ? { contents: readFileSync(args.path), loader: 'dataurl' } : undefined)
    build.onResolve({ filter: /\?worker$/ }, args => ({ path: args.path, namespace: 'unopened' }))
    build.onLoad({ filter: /.*/, namespace: 'unopened' }, () => ({
      contents: "export default class NoWorker { constructor(){ throw Error('unexpected worker') } }"
    }))
  }
}

async function filters({ page, report, settle, shot, check }) {
  report.scope = 'Real App, welcome draft, settings and provider filters. Browser page only. No Electron, provider, send or system input.'
  report.samples = []
  const entry = '.welcome-composer-input'
  const connect = '.welcome-send[data-composer-action="connect"]'
  const group = '.provider-preset-filters'
  const visible = selector => page.waitForSelector(selector, { visible: true })
  const click = async selector => { await page.click(selector); await settle() }
  const key = async value => { await page.keyboard.press(value); await settle() }
  const state = () => page.evaluate(selector => {
    const node = document.querySelector(selector)
    return { draft: node?.value, saved: window.example.draft(), focused: node === document.activeElement }
  }, entry)
  const back = async () => {
    for (const button of ['.provider-editor-back', '.settings-directory-back', '.settings-page-back']) {
      if (await page.evaluate(s => !!document.querySelector(s)?.getClientRects().length, button)) await click(button)
    }
    await visible(entry)
    await settle()
  }
  const filterState = () => page.evaluate(selector => {
    const node = document.querySelector(selector)
    const count = document.querySelector('.provider-preset-catalog-count[role="status"]')
    return {
      accessible: node.getAttribute('aria-label'), count: count?.textContent, overflow: node.scrollWidth - node.clientWidth,
      buttons: [...node.querySelectorAll('button')].map(button => {
        const { left, right, top, bottom } = button.getBoundingClientRect()
        return { label: button.textContent.trim(), hit: button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
          entire: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
          clipped: [button, ...button.children].some(child => child.scrollWidth > child.clientWidth + 1),
          selected: button.getAttribute('aria-pressed') === 'true', focused: button === document.activeElement }
      })
    }
  }, group)
  await page.setViewport({ width: 360, height: 540 })
  for (const language of ['zh', 'en']) for (const [theme, density] of [['dark', 'compact'], ['light', 'comfortable']]) {
    const sample = { language, theme, density, checks: [] }
    report.samples.push(sample)
    const note = (ok, name) => sample.checks.push({ ok: !!ok, name })
    const cfg = { language, theme, density }
    const labels = language === 'en' ? ['All', 'Official', 'Aggregators', 'Gateways', 'Local'] : ['全部', '官方', '聚合平台', '网关', '本地']
    const draft = (language === 'zh'
      ? ['对比这两段代码', '重点看输入与输出', '检查边界情况', '只列出主要差异']
      : ['Compare these two functions', 'Look at inputs and outputs', 'Check the boundary cases', 'List the main differences only']).join('\n')
    await page.evaluate(config => window.example.welcome(config), cfg)
    await visible(entry)
    await visible(connect)
    await settle()
    if (await page.$('.first-launch-onboarding')) await key('Escape')
    await page.waitForSelector('.first-launch-onboarding', { hidden: true })
    note(await page.evaluate(({ language, theme, density }) => {
      const doc = document.documentElement
      return doc.lang.startsWith(language) && doc.dataset.theme === theme && doc.dataset.density === density
    }, cfg), 'correct language, density and theme')
    const height = () => page.$eval(entry, el => el.getBoundingClientRect().height)
    const initialHeight = await height()
    note(await page.$eval(connect, el => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), 'connect action receives pointer input')
    await click(entry)
    await key('Enter')
    note((await state()).draft === '' && !await page.$(group), 'empty Enter ignored')
    const lines = draft.split('\n')
    for (let i = 0; i < lines.length; i++) {
      if (i) {
        await page.keyboard.down('Shift')
        await page.keyboard.press('Enter')
        await page.keyboard.up('Shift')
      }
      await page.keyboard.sendCharacter(lines[i])
    }
    await settle()
    const home = await state()
    note((await height()) > initialHeight, 'composer expands for multiple lines')
    note(home.draft === draft && home.saved === draft, 'four lines retained in the input and saved draft')
    await click(connect)
    await visible(group)
    await settle()
    const first = sample.initial = await filterState()
    await shot('filters-' + language + '-' + density)
    note(first.buttons.length === 5 && first.buttons.every((b, i) => b.label === labels[i]) && first.accessible && first.count, 'five named categories and live count')
    note(first.overflow === 0 && first.buttons.every(b => b.hit && b.entire && !b.clipped), 'all categories visible immediately without scrolling')
    for (const method of ['pointer', 'keyboard']) {
      if (method === 'keyboard') await click('.provider-preset-search')
      for (let index = 0; index < 5; index++) {
        if (method === 'pointer') await click(group + ' > button:nth-child(' + (index + 1) + ')')
        else {
          await key('Tab')
          note((await filterState()).buttons[index].focused, 'Tab reaches ' + labels[index])
          await key('Enter')
        }
        const after = await filterState()
        note(after.overflow === 0 && after.buttons.every((b, i) => b.selected === (i === index)) && after.buttons[index].hit, method + ' selects ' + labels[index])
      }
    }
    note((await state()).saved === draft, 'filters do not change the saved draft')
    await back()
    const returned = await state()
    note(returned.draft === draft && returned.saved === draft && returned.focused, 'back restores draft and focus')
    await key('Enter')
    await visible(group)
    note((await state()).saved === draft, 'Enter opens providers and keeps the draft')
    await back()
    const keyboard = await state()
    note(keyboard.draft === draft && keyboard.saved === draft && keyboard.focused, 'back after Enter restores draft and focus')
    await page.evaluate(config => window.example.welcome({ ...config, preserve: true }), cfg)
    await visible(entry)
    await settle()
    const restored = await state()
    note(restored.draft === draft && restored.saved === draft, 'real persisted draft reloaded on remount')
    note(await page.evaluate(() => window.forbidden.length === 0), 'no system, model, send or approval calls')
  }
  for (const sample of report.samples) for (const item of sample.checks) check(item.ok, [sample.language, sample.density, item.name].join(' '))
}

const jobs = { filters, translated }
const job = process.argv[3]
assert.ok(Object.hasOwn(jobs, job))
await checkRenderer('../verify-r404-discovery.jsx', async context => {
  try {
    context.report.baseline = baseline
    context.report.replaced = replaced
    if (baseline) assert.equal(new Set(replaced).size, 2)
    await jobs[job](context)
  } finally {
    const observations = context.report.samples?.flatMap(sample => sample.checks) ?? []
    context.report.observations = { passed: observations.filter(item => item.ok).length, total: observations.length }
    context.report.trace = await context.page.evaluate(() => ({
      blocked: window.forbidden, reads: window.reads, copies: window.copies.length,
      focused: document.activeElement?.className
    }))
  }
}, [plugin])
