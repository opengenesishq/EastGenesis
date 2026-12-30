// Verify settings controls on actual sections. Instrument only the test bundle
// with source site numbers, so conditional buttons can't silently leave the sample.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import ts from 'typescript'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const files = { ProviderAdvancedConfigEditor: 'advanced', ProviderProfileManager: 'profile', BrowserPreferences: 'browser', ProviderSetupModelCapabilities: 'capabilities' }
const sites = []
const sitePlugin = {
  name: 'settings-sites',
  setup(builder) {
    builder.onLoad({ filter: /[/\\](ProviderAdvancedConfigEditor|ProviderProfileManager|BrowserPreferences|ProviderSetupModelCapabilities)\.tsx$/ }, ({ path }) => {
      let code = readFileSync(path, 'utf8')
      const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true)
      const insertions = []
      function visit(node) {
        if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'EGButton') {
          const scene = files[basename(path, '.tsx')]
          const id = scene + '-' + (insertions.length + 1)
          sites.push({ id, scene, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 })
          insertions.push([node.tagName.end, id])
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
      for (const [point, id] of insertions.reverse()) code = code.slice(0, point) + ' data-fixture-site="' + id + '"' + code.slice(point)
      return { contents: code, loader: 'tsx' }
    })
  }
}
const requested = { general: 4, appearance: 6, voice: 2, usage: 5, providers: 1, routing: 1, models: 2,
  permissions: 1, notifications: 1, browser: 3, environment: 1, terminal: 3, control: 4 }
await checkRenderer('desktop-settings-sections.jsx', async ({ page, settle, check, shot, report }) => {
  report.sites = sites
  report.buttons = []
  report.selects = []
  const launch = async (...args) => { await page.evaluate(args => window.mount(...args), args); await settle() }
  const click = async selector => { await page.click(selector); await settle() }
  for (const theme of ['light', 'dark']) {
    await launch('settings', theme, 'comfortable')
    for (const [tab, count] of Object.entries(requested)) {
      await click('[data-settings-tab="' + tab + '"]')
      const fields = await page.$$eval('.settings-pane select', elements => elements.flatMap(el => {
        const s = getComputedStyle(el), r = el.getBoundingClientRect()
        if (!r.height || !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return []
        const id = el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.getAttribute('aria-labelledby')
        return [{ named: !!id, height: r.height, radius: s.borderRadius, size: s.fontSize, color: s.color,
          border: s.border, background: s.backgroundColor, disabled: el.disabled }]
      }))
      report.selects.push({ tab, theme, fields })
      check(fields.length >= count, theme + '/' + tab + ' found ' + fields.length + ' of at least ' + count + ' initial selects')
      check(fields.every(s => s.named && s.height === 32 && s.size === '13px' && s.radius === '8px'), theme + '/' + tab + ' select names and geometry')
      if (['general', 'routing', 'browser'].includes(tab)) await shot(theme + '-' + tab)
    }
    const fields = report.selects.filter(group => group.theme === theme).flatMap(group => group.fields)
    check(fields.length >= 34 && new Set(fields.map(s => [s.color, s.background, s.border].join('|'))).size === 1,
      theme + ' all initial selects use matching colors and borders')
    for (const density of ['comfortable', 'compact']) {
      const seen = new Map()
      const measure = async () => {
        await page.mouse.move(0, 0)
        await page.evaluate(() => document.activeElement.blur())
        await settle()
        const data = await page.$$eval('[data-fixture-site]', elements => elements.map(el => {
          const s = getComputedStyle(el), r = el.getBoundingClientRect(), svg = el.querySelector('svg')
          const text = getComputedStyle(el.querySelector('.eg-btn__label') ?? el)
          return { id: el.dataset.fixtureSite, name: el.getAttribute('aria-label') || el.innerText.trim(),
            old: [...el.classList].filter(item => /^btn($|-)/.test(item)),
            variant: [...el.classList].find(item => /^eg-btn--(danger|ghost|primary)$/.test(item)),
            small: el.classList.contains('eg-btn--sm'), width: r.width, height: r.height, radius: s.borderRadius,
            background: s.backgroundColor, color: text.color, border: s.border, size: text.fontSize,
            gap: s.gap, iconOnly: el.classList.contains('eg-btn--icon'), disabled: el.disabled,
            icon: svg && { width: getComputedStyle(svg).width, height: getComputedStyle(svg).height, stroke: getComputedStyle(svg).strokeWidth,
              shared: svg.classList.contains('eg-action-icon') && !!svg.closest('.eg-btn__icon'), close: svg.classList.contains('lucide-x') } }
        }))
        for (const row of data) if (!seen.has(row.id)) seen.set(row.id, row)
      }
      const group = theme + '/' + density
      await launch('capabilities', theme, density)
      await measure()
      await launch('advanced', theme, density)
      await measure()
      await shot('advanced-' + theme + '-' + density)
      await click('[data-provider-billing-query] button')
      await measure()
      await launch('profile', theme, density)
      await measure()
      const scan = '[data-provider-native-scan]'
      await page.focus('[data-provider-native-client]')
      await page.keyboard.press('Tab')
      await settle()
      check(await page.$eval(scan, el => el.matches(':focus-visible') && getComputedStyle(el).boxShadow !== 'none'), group + ' scan button gets keyboard focus ring')
      await page.hover(scan)
      await settle()
      check(await page.$eval(scan, el => getComputedStyle(el).backgroundColor) !== seen.get('profile-2').background, group + ' hover changes fill')
      await click('[data-provider-native-scan]')
      check(await page.$eval(scan, el => el.disabled && el.querySelector('.eg-btn__spinner') && el.getAttribute('aria-disabled') === 'true'),
        group + ' busy control disables itself and shows spinner')
      await click(scan)
      await page.evaluate(() => window.revealPreview())
      await settle()
      check(await page.evaluate(() => window.reads.filter(name => name === 'previewNativeProviderImports').length) === report.buttons.length + 1,
        group + ' extra click while busy does not scan twice')
      check(await page.$eval('[data-provider-native-apply]', el => !el.disabled), group + ' native apply available after preview')
      await measure()
      await click('[data-fixture-site="profile-3"]')
      await measure()
      check(await page.$eval('[data-fixture-site="profile-10"]', el => el.disabled), group + ' empty import cannot apply')
      await click('.provider-profile-backups button')
      await measure()
      await shot('profile-' + theme + '-' + density)
      for (const id of [8, 14]) await click('[data-fixture-site="profile-' + id + '"]')
      check(await page.evaluate(() => window.confirmations.splice(0).length) === 2, group + ' both rollbacks ask for confirmation, cancel submits nothing')
      await click('[data-provider-backup-close]')
      check(!await page.$('.provider-profile-version-preview'), group + ' backup preview closes')
      await launch('browser', theme, density)
      await measure()
      await page.evaluate(() => window.revealBrowser())
      await settle()
      await measure()
      await click('[data-fixture-site="browser-9"]')
      await click('[data-fixture-site="browser-5"]')
      await measure()
      await shot('browser-' + theme + '-' + density)
      const buttons = [...seen.values()]
      report.buttons.push({ theme, density, buttons })
      const missing = sites.filter(site => !seen.has(site.id)).map(site => site.id)
      check(sites.length >= 43 && !missing.length, group + ' all buttons reached, missing ' + missing.join(','))
      check(buttons.every(b => b.name && b.variant && b.width > 0 && b.height >= 28 && b.radius === '8px'),
        theme + '/' + density + ' all buttons carry names, public variants and visible hit areas')
      check(buttons.every(b => !b.old.length && b.gap === '8px' && b.height === (b.small || density === 'compact' ? 28 : 32)
        && b.size === (b.small ? '12px' : '14px') && (!b.iconOnly || b.width === b.height)), group + ' no legacy overrides of size, label, spacing or icon hit area')
      check(buttons.every(({ icon }) => !icon || (icon.shared && icon.width === (icon.close ? '15px' : '14px')
        && icon.width === icon.height && icon.stroke === '2px')), group + ' icons use the shared slot, viewport and stroke')
      check(['profile-8', 'profile-14', 'browser-6', 'advanced-10'].every(id => seen.get(id).variant === 'eg-btn--danger'),
        group + ' destructive actions use danger')
      for (const variant of ['eg-btn--ghost', 'eg-btn--danger', 'eg-btn--primary']) {
        const matches = buttons.filter(b => b.variant === variant)
        check(matches.length > 1 && new Set(matches.map(b => [b.background, b.color, b.border].join('|'))).size === 1,
          group + ' consistent border, fill and text color for ' + variant)
      }
    }
  }
  report.reads = await page.evaluate(() => [...new Set(window.reads)])
}, [sitePlugin])
