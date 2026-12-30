import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { basename, relative } from 'node:path'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const baseline = process.argv[3] === 'original'
assert.match(basename(realpathSync(process.env.EG_CHROME)), /^chrome-headless-shell(?:\.exe)?$/i)
const ref = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const hashes = {}
const inputs = {
  name: 'controls-source-snapshot',
  setup(builder) {
    builder.onLoad({ filter: /[/\\](ProjectGoals\.tsx|conversation-layout\.css|PermissionBar\.tsx)$/ }, ({ path }) => {
      const file = relative(process.cwd(), path).replaceAll('\\', '/')
      assert.ok(file.startsWith('src/renderer/src/components/'))
      const contents = baseline ? execFileSync('git', ['show', ref + ':' + file], { windowsHide: true,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } }) : readFileSync(path)
      hashes[file] = createHash('sha256').update(contents).digest('hex')
      return { contents, loader: path.endsWith('.css') ? 'css' : 'tsx' }
    })
  }
}

await checkRenderer('../verify-r404-controls-dialogs.jsx', async ({ page, settle, check, report }) => {
  report.comparison = { source: baseline ? ref : 'workspace', hashes }
  assert.equal(Object.keys(hashes).length, 3)
  const observations = report.observations = []
  const confirm = (label, actual, expected = true) => {
    observations.push({ label, actual, expected, ok: JSON.stringify(actual) === JSON.stringify(expected) })
  }
  const load = async (name, language) => { await page.evaluate((...args) => window.mount(...args), name, language); await settle() }
  const press = async key => { await page.keyboard.press(key); await settle() }
  const click = async selector => { await page.click(selector); await settle() }
  const focused = selector => page.evaluate(selector => document.activeElement.matches(selector) &&
    document.activeElement.checkVisibility(), selector)
  const hitFocus = () => page.evaluate(() => {
    const el = document.activeElement, rect = el.getBoundingClientRect(), style = getComputedStyle(el)
    return el.matches(':focus-visible') && (style.outlineStyle !== 'none' || style.boxShadow !== 'none') &&
      el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })
  const titleShown = () => page.evaluate(() => {
    const title = document.activeElement
    const box = title.getBoundingClientRect()
    return title.matches('.permission-title') && title.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  })
  const depths = () => page.$$eval('[role=dialog]', dialogs => dialogs.length)
  const first = '[data-goal-id="two"]'
  const edit = first + ' [data-goal-action="edit"]'
  const cancel = first + ' [data-goal-transition]'
  const probe = async (id, phase, count = 2) => {
    const metrics = await page.evaluate(() => [...document.querySelectorAll('.permission-card')].map(card => {
      const info = card.querySelector('.permission-info')
      const box = card.getBoundingClientRect()
      const buttons = [...card.querySelectorAll('button')].map(el => {
        const r = el.getBoundingClientRect()
        return { label: el.innerText, enabled: !el.disabled, inside: r.bottom <= box.bottom + 1 && r.left >= box.left && r.right <= box.right + 1 }
      })
      return { width: box.width, height: info.clientHeight, textLine: parseFloat(getComputedStyle(info.querySelector('.permission-title')).lineHeight),
        buttons, overflow: card.scrollWidth - card.clientWidth }
    }))
    report.metrics.push({ id, phase, metrics })
    const expected = Array(count).fill(true)
    confirm(id + ' ' + phase + ' full first line scrollable per card', metrics.map(s => s.height >= s.textLine), expected)
    confirm(id + ' ' + phase + ' decisions inside own card', metrics.map(s => s.buttons.every(b => b.inside)), expected)
    confirm(id + ' ' + phase + ' no horizontal crop', metrics.map(s => s.overflow <= 1), expected)
  }
  report.metrics = []
  report.scroll = []
  for (const language of ['zh', 'en']) {
    for (const [w, h, deviceScaleFactor = 1] of [[320, 260], [360, 320], [540, 360], [900, 680], [360, 360, 1.25], [540, 480, 1.5]]) {
      const id = [language, w, h, deviceScaleFactor].join('/')
      await page.setViewport({ width: Math.floor(w / deviceScaleFactor), height: Math.floor(h / deviceScaleFactor), deviceScaleFactor })
      check(await page.evaluate(() => window.devicePixelRatio) === deviceScaleFactor, id + ' effective scale')
      await load('goals', language)
      await click('#launcher')
      await click('#goals')
      check(await depths() === 2, id + ' nested project dialog')
      await page.evaluate(() => {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }))
        document.querySelector('.eg-overlay').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      })
      await settle()
      confirm(id + ' IME Escape and inactive overlay preserve both dialogs', await depths(), 2)
      for (const [selector, field, action] of [
        ['[data-studio-action="create-project"]', '[name="projectName"]', 'Escape'],
        ['[data-goal-action="create"]', '[name="title"]', 'cancel'],
        [edit, '[name="title"]', 'Escape']
      ]) {
        if (selector === edit) await click(first + ' > summary')
        await click(selector)
        confirm(id + ' ' + selector + ' initial focus', await focused(field))
        if (action === 'cancel') await click('[data-studio-form] .project-goal-actions button[type="button"]')
        else await press('Escape')
        confirm(id + ' ' + selector + ' returns to list only', await depths(), 2)
        confirm(id + ' ' + selector + ' restores visible trigger', await focused(selector))
      }
      if (!await page.$(first + '[open]')) await click(first + ' > summary')
      await click(cancel)
      await page.focus(first + ' [data-goal-confirm]')
      await page.keyboard.down('Escape')
      await settle()
      await page.keyboard.down('Escape')
      await page.keyboard.up('Escape')
      await settle()
      confirm(id + ' held Escape only dismisses the destructive choice', await depths(), 2)
      confirm(id + ' dismiss destructive choice returns to original trigger', await focused(cancel))
      confirm(id + ' destructive confirmation withdrawn', await page.$('[data-goal-confirm]') === null)
      await click(cancel)
      await click(first + ' > summary')
      await press('Escape')
      confirm(id + ' collapsed goal remains closed and focused', !await page.$(first + '[open]') && await focused(first + ' > summary'))
      await click(first + ' > summary')
      await click(edit)
      await page.evaluate(() => window.replaceAction())
      await press('Escape')
      confirm(id + ' vanished edit action falls back to matching summary', await focused(first + ' > summary'))
      await press('Escape')
      confirm(id + ' nested Escape reaches parent trigger', await focused('#goals') && await depths() === 1)
      await press('Escape')
      confirm(id + ' outer Escape restores launcher', await focused('#launcher') && await depths() === 0)
      check(await page.evaluate(() => !window.forbidden.length), id + ' no project mutation on cancel')

      await load('permissions', language)
      const scope = '.permission-card:last-child'
      const buttons = scope + ' .permission-actions button'
      const details = '.permission-card:first-child details'
      await page.$eval(details, node => { node.open = true })
      await settle()
      const desktop = await page.$eval(details, el => el.textContent)
      const write = await page.$eval(scope, el => el.textContent)
      confirm(id + ' desktop details, provenance and capability', ['gui_type', 'e7', 'Mock request', 'Test policy', 'gui.control'].every(v => desktop.includes(v)))
      confirm(id + ' limited scope and duration', write.includes('Only demo.txt in this task') &&
        write.includes(language === 'zh' ? '精确操作允许 5 分钟' : 'Allow exact operation for 5 min'))
      confirm(id + ' both raw views redact nested credentials', [desktop, write].every(text => text.includes('[REDACTED]') && !text.includes('hidden-sample')))
      await probe(id, 'pending')
      await page.focus(buttons + ':first-child')
      await press('Enter')
      await press('Enter')
      await probe(id, 'unknown')
      const decisions = [['review', 'engine', 'limited', true, null]]
      confirm(id + ' unknown result suppresses repeated Enter', await page.evaluate(() => window.decisions), decisions)
      await page.evaluate(() => { window.failRead = true })
      await page.focus(buttons + ':first-child')
      await press('Enter')
      await probe(id, 'read error')
      confirm(id + ' focus visible after failed verification', await titleShown())
      confirm(id + ' sync error blocks decisions in both cards', await page.evaluate(() => [
        document.querySelector('[data-permission-state]')?.dataset.permissionState,
        ...[...document.querySelectorAll('.permission-actions button')].map(el => el.disabled)
      ]), ['error', true, true, false, true, true, true])
      await page.evaluate(() => { window.failRead = false })
      await page.focus(buttons + ':first-child')
      await press('Enter')
      confirm(id + ' successful check only reads', await page.evaluate(() => [window.reads, window.decisions]), [['review', 'review'], decisions])
      confirm(id + ' pending still requires a separate decision', await page.$$eval(buttons, items => items.length === 3 && items.every(el => !el.disabled)))
      await page.evaluate(() => window.single())
      await settle()
      await page.$eval('.permission-bar', el => { el.scrollTop = 0 })
      confirm(id + ' first three decisions initially in view', await page.$$eval(buttons, items => items.every(button => {
        const bar = button.closest('.permission-bar').getBoundingClientRect()
        const r = button.getBoundingClientRect()
        return r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1 &&
          button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })))
      await page.focus(scope + ' details > summary')
      await press('Enter')
      await press('End')
      await page.waitForFunction(() => {
        const el = document.querySelector('.permission-info')
        return el.scrollTop + el.clientHeight >= el.scrollHeight - 1
      })
      // The raw disclosure is followed by the decision reason, capabilities
      // and grant scope. End should reveal the scope. Check the last raw
      // line at its own scroll position as a separate assertion.
      const scroll = await page.evaluate(() => {
        const info = document.querySelector('.permission-info')
        const raw = document.querySelector('.permission-detail')
        const scope = info.lastElementChild
        const r = info.getBoundingClientRect(), end = scope.getBoundingClientRect()
        const rawAtEnd = raw.getBoundingClientRect().bottom - r.top
        const atEnd = scope.innerText.includes('Only demo.txt') && info.scrollHeight > 10 * info.clientHeight &&
          end.bottom <= r.bottom + 1 && end.bottom > r.top && scope.contains(document.elementFromPoint(end.x + end.width / 2, end.bottom - 3))
        const label = 'end-marker-9482'
        const index = raw.textContent.indexOf(label)
        const line = document.createRange()
        line.setStart(raw.firstChild, index)
        line.setEnd(raw.firstChild, index + label.length)
        const marker = line.getBoundingClientRect()
        info.scrollTop += marker.y + marker.height / 2 - r.y - r.height / 2
        const displayed = line.getBoundingClientRect()
        const rawVisible = displayed.top >= r.top - 1 && displayed.bottom <= r.bottom + 1 &&
          raw.contains(document.elementFromPoint(displayed.x + displayed.width / 2, displayed.y + displayed.height / 2))
        return { rawAtEnd, atEnd, rawVisible, height: r.height, markerHeight: displayed.height }
      })
      report.scroll.push({ id, ...scroll })
      confirm(id + ' long card scrolls to final grant scope', scroll.atEnd)
      confirm(id + ' full raw tail marker reachable', scroll.rawVisible)
      await page.focus(buttons + ':nth-child(2)')
      await press('Tab')
      confirm(id + ' deny reached with visible focus and hit', await focused(buttons + ':last-child') && await hitFocus())
      await press('Enter')
      await press('Enter')
      confirm(id + ' explicit denial only once', await page.evaluate(() => window.decisions), [...decisions, ['review', 'engine', 'decline', false, null]])
      confirm(id + ' title visible after denial from scrolled end', await titleShown())
      await page.focus('.composer-input')
      await page.evaluate(() => { window.failRead = true; return window.refresh() })
      await settle()
      await probe(id, 'single unknown with read error', 1)
      confirm(id + ' background refresh preserves draft focus', await focused('.composer-input'))
      await page.focus(buttons + ':first-child')
      await settle()
      confirm(id + ' verify reachable after lost receipt', await hitFocus())
      await page.evaluate(() => window.clearQueue())
      await settle()
      confirm(id + ' focus returns to draft on final settlement', await focused('.composer-input'))
      check(await page.evaluate(() => !window.forbidden.length && window.decisions.length === 2), id + ' only intended mock decisions')
    }
  }
  report.score = { matched: observations.filter(s => s.ok).length, total: observations.length }
  if (!baseline) check(observations.every(s => s.ok), observations.filter(s => !s.ok).map(s => s.label).join(', ') || 'all interaction checks')
}, [inputs])
