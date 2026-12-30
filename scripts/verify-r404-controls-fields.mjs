// Dynamic fields omitted from the original 68-select sample stay a separate check.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { constants, setPriority } from 'node:os'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const shell = realpathSync(process.env.EG_CHROME ?? '.')
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i, 'Set EG_CHROME to a local chrome-headless-shell')
const sha = text => createHash('sha256').update(text).digest('hex')
const original = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const fixture = 'desktop-settings-sections.jsx'
const changes = {
  'ProviderProfileManager.tsx': 'profile', 'BrowserPreferences.tsx': 'browser'
}
const longName = 'Client-' + 'long'.repeat(18)
const origin = 'https://' + 'service'.repeat(8) + '.invalid'
const names = {
  zh: {
    profile: ['已有配置来源', '选择要导入的厂商', 'Demo 的导入动作', 'Demo profile 的导入动作'],
    browser: ['搜索浏览历史', '保留时间', '下载目录', '未列出的站点', '站点地址', '站点访问', origin + ' 访问', origin + ' 下载']
  },
  en: {
    profile: ['Existing configuration source', 'Select a provider to import', 'Import action for Demo', 'Import action for Demo profile'],
    browser: ['Search browser history', 'Retention', 'Download directory', 'Unlisted sites', 'Site origin', 'Site access', origin + ' access', origin + ' downloads']
  }
}
const sites = [], sources = {}
const inputs = baseline => ({
  name: 'dynamic-preferences',
  setup(build) {
    build.onLoad({ filter: /[/\\]desktop-settings-sections\.jsx$/ }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      assert.equal(sha(source), '3cc7f6da81dae73b7c155c08af1b5f85eb951986078e2f874d78008f29c41249')
      // Only supply data previously absent from the settings fixture. Two
      // candidates reveal the guarded native selector. A nonempty import
      // reveals the separate per-item action. No apply operation is exposed.
      const contents = source
        .replace('resolve([sample])', "resolve([{ ...sample, sourceLabel: 'Local' }, { ...sample, sourceLabel: 'Alternate', previewId: 'another', providerName: 'Client-' + 'long'.repeat(18) }])")
        .replace("fileName: 'demo', items: []", "fileName: 'demo', items: [{ ...sample, name: 'Demo profile', conflict: 'none' }]")
        .replace("origin: 'https://fixture.invalid'", "origin: 'https://' + 'service'.repeat(8) + '.invalid'") +
        "\nimport { previewDesktopTheme } from '../../src/renderer/src/theme'\nwindow.previewColors = previewDesktopTheme\n"
      sources[fixture] = { original: sha(source), fixtureData: sha(contents) }
      return { contents, loader: 'jsx' }
    })
    build.onLoad({ filter: /[/\\](BrowserPreferences\.tsx|ProviderProfileManager\.tsx|settings-layout\.css|browser-preferences\.css|styles\.css)$/ }, ({ path }) => {
      const file = relative(root, path).replaceAll('\\', '/')
      if (file !== 'src/renderer/src/styles.css' && !file.startsWith('src/renderer/src/components/settings/')) return
      let contents = baseline ? execFileSync('git', ['show', original + ':' + file], {
        encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
      }) : readFileSync(path, 'utf8')
      sources[file] = sha(contents)
      if (file.endsWith('.css')) return { contents, loader: 'css' }
      const ast = ts.createSourceFile(path, contents, ts.ScriptTarget.Latest, true)
      const insertions = []
      function visit(node) {
        if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ['EGInput', 'EGSelect'].includes(node.tagName.getText())) {
          const id = changes[basename(path)] + '-' + (insertions.length + 1)
          insertions.push([node.tagName.end, id])
          sites.push({ id, file, line: ast.getLineAndCharacterOfPosition(node.getStart()).line + 1 })
        }
        ts.forEachChild(node, visit)
      }
      visit(ast)
      for (const [point, id] of insertions.reverse()) contents = contents.slice(0, point) + ' data-field-source="' + id + '"' + contents.slice(point)
      return { contents, loader: 'tsx' }
    })
  }
})

async function worker(baseline) {
  await checkRenderer(fixture, async ({ page, check, settle, report }) => {
    report.sources = sources
    report.baseline = baseline
    report.sites = sites
    assert.equal(sites.length, 12)
    assert.equal(Object.keys(sources).length, 6)
    const samples = report.samples = [], observations = report.observations = []
    const differential = report.differential = []
    const observe = (label, ok) => observations.push({ label, ok: !!ok })
    const click = async selector => { await page.click(selector); await settle() }
    const cancel = '.browser-history .notice .eg-btn--ghost'
    const clear = '.browser-history .browser-management-row:first-child button:last-child'
    const scan = '[data-provider-native-scan]'
    const file = '.provider-profile-actions button:nth-of-type(2)'
    const nativeClose = '.provider-native-preview-head button'
    const candidate = '[data-field-source="profile-2"]'
    const focused = el => document.activeElement === el
    const layouts = [
      ['light', 'comfortable', 'zh'], ['dark', 'compact', 'en'],
      ['light', 'compact', 'en'], ['dark', 'comfortable', 'zh']
    ]
    for (const [theme, density, language] of layouts) {
      for (const scene of ['profile', 'browser']) {
        await page.setViewport({ width: 1280, height: 800 })
        await page.evaluate(args => window.mount(...args), [scene, theme, density, language])
        await settle()
        if (scene === 'profile') {
          await click(scan)
          await page.evaluate(() => window.revealPreview())
          await settle()
          await click(file)
        } else {
          await page.evaluate(() => window.revealBrowser())
          await settle()
        }
        const ids = sites.filter(s => s.id.startsWith(scene)).map(s => s.id)
        check(ids.length === (scene === 'profile' ? 4 : 8), scene + ' source coverage')
        for (const [width, height] of [[1280, 800], [360, 520], [320, 420]]) {
          const group = [theme, density, language, scene, width].join('/')
          await page.setViewport({ width, height })
          await settle()
          for (const id of ids) {
            const item = await page.$('[data-field-source="' + id + '"]')
            assert.ok(item, id + ' did not mount')
            const ax = await page.accessibility.snapshot({ root: item, interestingOnly: false })
            const initial = await item.evaluate(el => {
              el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
              const pane = el.closest('.settings-pane').getBoundingClientRect()
              const r = el.getBoundingClientRect(), style = getComputedStyle(el)
              return {
                tag: el.localName, width: r.width, height: r.height, radius: style.borderRadius,
                size: style.fontSize, color: style.color, background: style.backgroundColor, readOnly: !!el.readOnly,
                classes: [...el.classList], overflow: el.closest('.settings-pane').scrollWidth - el.closest('.settings-pane').clientWidth,
                inside: r.left >= Math.max(0, pane.left) - 1 && r.right <= Math.min(innerWidth, pane.right) + 1,
                hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
              }
            })
            await item.focus()
            await page.keyboard.press('Tab')
            await page.keyboard.down('Shift')
            await page.keyboard.press('Tab')
            await page.keyboard.up('Shift')
            await settle()
            const keyboard = await item.evaluate(el => {
              const r = el.getBoundingClientRect(), s = getComputedStyle(el)
              return document.activeElement === el && el.matches(':focus-visible') &&
                (s.boxShadow !== 'none' || s.outlineStyle !== 'none') &&
                el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            })
            await item.dispose()
            samples.push({ group, id, name: ax?.name, role: ax?.role, ...initial, keyboard })
            const key = group + ' ' + id
            const name = names[language][scene][Number(id.split('-')[1]) - 1]
            observe(key + ' named role', ax?.name === name && ax.role === (initial.tag === 'select' ? 'combobox' : 'textbox') &&
              initial.readOnly === (id === 'browser-3'))
            observe(key + ' standard field', initial.height === (density === 'compact' ? 28 : 32) && initial.size === '13px' && initial.radius === '8px')
            observe(key + ' visible and reachable', initial.width > 0 && initial.inside && initial.hit)
            observe(key + ' Tab and reverse focus', keyboard)
          }
          observe(group + ' no horizontal overflow', samples.filter(s => s.group === group).every(s => s.overflow <= 1))
          // After measuring unmodified controls, compare the legacy class in
          // this fixture only. Restore every class before interacting again.
          const measureClasses = () => page.$$eval('[data-field-source]', els => {
            const styles = el => {
              const s = getComputedStyle(el), r = el.getBoundingClientRect()
              return [r.width, r.height, s.color, s.backgroundColor, s.border, s.borderRadius, s.fontSize, s.padding, s.boxShadow]
            }
            const before = els.map(styles), original = els.map(el => el.className)
            try {
              for (const el of els) el.classList.remove('input', 'select')
              for (const anim of document.getAnimations()) if (anim.effect.getTiming().iterations !== Infinity) anim.finish()
              return els.map((el, i) => ({ id: el.dataset.fieldSource, original: original[i], before: before[i], without: styles(el) }))
            } finally {
              els.forEach((el, i) => { el.className = original[i] })
            }
          })
          const ordinary = await measureClasses()
          await page.evaluate(theme => {
            window.restoreColors = window.previewColors(theme, {
              light: { accent: '#0a4d50', background: '#ecfaf6', foreground: '#152c27' },
              dark: { accent: '#96dcd5', background: '#111d25', foreground: '#eef9fa' }
            })
          }, theme)
          await settle()
          check(await page.evaluate(() => document.documentElement.dataset.customColors === 'true'), group + ' in-memory custom colors')
          const custom = await measureClasses()
          await page.evaluate(() => window.restoreColors())
          await settle()
          differential.push({ group, ordinary, custom })
          if (scene === 'browser') {
            await click(clear)
            observe(group + ' initial focus is safe', await page.$eval(cancel, focused))
            observe(group + ' accessible confirmation context', await page.$eval(clear, el => {
              const prompt = document.getElementById(el.getAttribute('aria-controls'))
              const question = document.getElementById(prompt?.getAttribute('aria-labelledby'))
              return el.getAttribute('aria-expanded') === 'true' && prompt?.getAttribute('role') === 'group' && question?.textContent.includes('1')
            }))
            await page.focus('.browser-history .notice .eg-btn--danger')
            await page.evaluate(() => {
              for (const flags of [{ isComposing: true }, { repeat: true }]) {
                document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...flags }))
              }
            })
            await settle()
            observe(group + ' IME and held Escape preserve confirmation', !!await page.$(cancel))
            await page.keyboard.press('Escape')
            await settle()
            observe(group + ' Esc closes only clear prompt', !await page.$(cancel))
            observe(group + ' Esc returns to clear trigger', await page.$eval(clear, el => document.activeElement === el))
            if (await page.$(cancel)) await click(cancel)
            await click(clear)
            await click(cancel)
            observe(group + ' cancel returns to clear trigger', await page.$eval(clear, el => document.activeElement === el))
            await click(clear)
            await page.focus('.browser-history input')
            await page.keyboard.press('x')
            await settle()
            observe(group + ' new query withdraws stale prompt without moving focus', !await page.$(cancel) &&
              await page.$eval('.browser-history input', focused))
            await page.keyboard.press('Backspace')
            await settle()
          } else {
            await page.select(candidate, 'another')
            await settle()
            const changed = await page.$eval('[data-field-source="profile-3"]', el => el.getAttribute('aria-label'))
            observe(group + ' selected candidate controls own import action', changed.includes(longName) &&
              await page.$eval(candidate, el => el.value === 'another'))
            observe(group + ' close remains reachable with long name', await page.$eval(nativeClose, el => {
              el.closest('.settings-pane').scrollLeft = 0
              el.closest('.provider-native-preview-head').scrollIntoView({ block: 'center', inline: 'start', behavior: 'instant' })
              const r = el.getBoundingClientRect()
              return r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
            }))
            await page.select(candidate, 'fixture')
            await settle()
            observe(group + ' restoring candidate preserves separate profile', await page.evaluate(() =>
              document.querySelector('[data-field-source="profile-3"]').getAttribute('aria-label').includes('Demo') &&
              document.querySelector('[data-field-source="profile-4"]').getAttribute('aria-label').includes('Demo profile')))
          }
        }
        if (scene === 'profile') {
          await click('.provider-profile-preview-head button')
          observe(theme + '/' + density + ' profile cancel returns focus', await page.$eval(file, focused) && !await page.$('.provider-profile-preview'))
          await click(nativeClose)
          observe(theme + '/' + density + ' native cancel returns focus', await page.$eval(scan, focused) && !await page.$('.provider-native-preview'))
        }
        check(await page.evaluate(() => window.forbidden.length === 0 && !window.confirmations.length), scene + ' no writes or native confirmations')
      }
    }
    report.score = { matched: observations.filter(s => s.ok).length, total: observations.length }
    assert.equal(samples.length, 144)
    assert.equal(observations.length, 728)
    check(samples.every(s => s.classes.some(c => c === 'input' || c === 'select') === baseline), 'expected field class inventory')
    if (!baseline) check(observations.every(s => s.ok), observations.filter(s => !s.ok).map(s => s.label).slice(0, 8).join(', ') || 'dynamic settings controls')
  }, [inputs(baseline)])
}

function run(work, mode) {
  const output = join(work, 'evidence')
  const temp = join(work, 'temp')
  mkdirSync(temp, { recursive: true })
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), output, 'worker', mode], {
    cwd: root, timeout: 180000, windowsHide: true, stdio: 'inherit',
    env: { ...process.env, GOMAXPROCS: '1', HOME: temp, USERPROFILE: temp, TEMP: temp, TMP: temp,
      TMPDIR: temp, PUPPETEER_TMP_DIR: temp, APPDATA: temp, LOCALAPPDATA: temp, ELECTRON_OVERRIDE_DIST_PATH: temp,
      EG_CHROME: shell, EG_RENDERER_DEADLINE_MS: String(Date.now() + 180000) }
  })
  const r = JSON.parse(readFileSync(join(output, 'results.json'), 'utf8'))
  assert.ok(r.passed && r.shutdown.owned && r.shutdown.exited && !r.shutdown.forced && r.shutdown.exitCode === 0)
  writeFileSync(join(work, 'summary.json'), JSON.stringify({ baseline: r.baseline, ...r.score, samples: r.samples.length }, null, 2) + '\n', { flag: 'wx' })
  console.log({ baseline: r.baseline, ...r.score, samples: r.samples.length })
  return r
}

function compare(before, after) {
  assert.deepEqual(before.sources[fixture], after.sources[fixture])
  const differences = []
  let pairs = 0
  for (const group of before.differential) {
    const next = after.differential.find(row => row.group === group.group)
    for (const mode of ['ordinary', 'custom']) {
      for (const source of group[mode]) {
        const old = source.before, current = next[mode].find(item => item.id === source.id).before
        pairs++
        if (JSON.stringify(old) === JSON.stringify(current)) continue
        const expected = source.id === 'profile-2' && !group.group.endsWith('/1280') &&
          old[0] > current[0] && JSON.stringify(old.slice(1)) === JSON.stringify(current.slice(1))
        differences.push({ group: group.group, mode, id: source.id, old, current, expected })
      }
    }
  }
  return { pairs, differences }
}

if (process.argv[3] === 'worker') {
  await worker(process.argv[4] === 'original')
} else {
  const mode = process.argv[2] ?? 'workspace'
  assert.ok(['workspace', 'original', 'compare'].includes(mode))
  setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL)
  const tmp = join(root, 'tmp/r404')
  mkdirSync(tmp, { recursive: true })
  const work = mkdtempSync(join(tmp, 'control-fields-'))
  console.log('Evidence', work)
  if (mode === 'compare') {
    const before = run(join(work, 'original'), 'original')
    const after = run(join(work, 'workspace'), 'workspace')
    const result = compare(before, after)
    writeFileSync(join(work, 'comparison.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
    assert.equal(result.pairs, 288)
    assert.ok(result.differences.every(row => row.expected), 'Unexpected styling differences in comparison.json')
    console.log({ pairs: result.pairs, narrower: result.differences.length })
  } else run(work, mode)
}
