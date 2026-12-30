import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const fixture = new URL('./fixtures/desktop-control-lists.jsx', import.meta.url)
await checkRenderer(fixture.href, async ({ page, check, shot, settle, report }) => {
  const click = async selector => { await page.click(selector); await settle() }
  const press = async key => { await page.keyboard.press(key); await settle() }
  const focus = async selector => { await page.focus(selector); await settle() }
  const mount = async scene => {
    await page.mouse.move(1, 1)
    await page.evaluate((...args) => window.mount(...args), scene, group.theme, group.density)
    await settle()
  }
  const read = selector => page.$eval(selector, el => {
    const style = getComputedStyle(el)
    return Object.fromEntries(['fontSize', 'width', 'height', 'columnGap', 'borderRadius', 'borderColor',
      'backgroundColor', 'color', 'paddingLeft', 'outline', 'outlineOffset', 'cursor'].map(k => [k, style[k]]))
  })
  const inspect = async (scope, name) => {
    await page.mouse.move(1, 1)
    await settle()
    const data = await page.$eval(scope, root => {
      const visible = selector => [...root.querySelectorAll(selector)].filter(el => el.getBoundingClientRect().width > 0)
      const controls = visible('button,input,select,textarea')
      const gap = root.scrollWidth - root.clientWidth
      return { gap, buttons: visible('.eg-btn').length, fields: visible('input,select,textarea').length,
        old: controls.filter(el => el.matches('.btn,.input,.select')).length,
        clipped: visible('.eg-btn__label').filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent),
        bad: visible('.eg-btn').filter(btn => {
          const style = getComputedStyle(btn)
          const token = style.getPropertyValue(btn.classList.contains('eg-btn--sm') ? '--eg-h-sm' : '--eg-h-md').trim()
          return style.height !== token || style.borderRadius !== '8px' || style.columnGap !== '8px'
        }).map(el => (el.getAttribute('aria-label') || el.textContent).trim()) }
    })
    group[name] = data
    check(!data.gap && !data.clipped.length, name + ' no horizontal overflow or clipped buttons at ' + group.width)
    check(data.buttons > 0 && !data.old && !data.bad.length, name + ' shared controls, radii and hit targets at ' + group.width)
  }
  const row = async selector => {
    await page.hover(selector)
    await settle()
    const hover = await read(selector)
    await page.mouse.move(1, 1)
    await press('Tab')
    await focus(selector)
    return { hover: hover.backgroundColor, ...(await read(selector)) }
  }
  report.groups = []
  let group
  for (const [theme, density, width] of [['light','normal', 900], ['dark','compact', 360], ['light','compact', 360], ['dark','normal', 900]]) {
    group = { theme, density, width }
    report.groups.push(group)
    const tag = theme + '-' + density
    await page.setViewport({ width, height: 820 })
    await mount('memory')
    await click('.memory-panel-actions button')
    await page.select('[data-memory-form-field=scope]', 'project')
    await settle()
    group.memoryDanger = await read('.memory-row .eg-btn--danger')
    group.memoryField = await read('[data-memory-form-field=scope]')
    await shot('memory-' + tag)
    await page.evaluate(() => document.querySelectorAll('.memory-tools').forEach(el => { el.open = true }))
    await settle()
    await click('[data-memory-retention] button')
    await inspect('.memory-panel', 'memory')
    check(group.memory.fields >= 17 && group.memory.buttons >= 59, tag + ' memory scopes, retention, review and long lists visible')
    await mount('theme')
    await click('.theme-sharing summary')
    await inspect('.settings-pane', 'colors')
    await shot('colors-' + tag)
    await mount('status')
    await page.evaluate(() => window.updater({ kind: 'downloaded', version: 'demo' }))
    await settle()
    group.statusRow = await row('.desktop-status-task')
    check(await page.$$eval('.desktop-status-task', items => items.length === 20 && items[0].title === items[0].querySelector('span').textContent),
      tag + ' recent tasks retain the full name when truncated')
    await inspect('.settings-pane', 'status')
    await shot('status-' + tag)
    await mount('routine')
    group.planField = await read('.routine-plan-filters select')
    group.inboxField = await read('.routine-run-inbox-filters select')
    group.routineDanger = await read('.routine-panel-item .eg-btn--danger')
    group.planRow = await row('.routine-panel-main-button')
    await press('Enter')
    group.planSelected = await page.$eval('.routine-panel-main-button', el => el.getAttribute('aria-pressed'))
    check(group.planSelected === 'true' && await page.$('.routine-plan-filters [aria-pressed=false]'), tag + ' selected routine exposed')
    check(await page.$$eval('.routine-panel-status', items => items.length === 2 && items.every(item => item.classList.contains('eg-tag'))),
      tag + ' routine state uses shared tags')
    await shot('routine-' + tag)
    await click('.routine-panel-switch .eg-switch')
    await press('Space')
    check(await page.evaluate(() => JSON.stringify(window.toggles) === '[false,true]' && document.querySelector('.routine-panel-switch-input').checked),
      tag + ' pointer and keyboard toggle exactly once each')
    const run = '.routine-run-inbox-open'
    group.inboxRow = await row(run)
    await press('Enter')
    await page.waitForSelector('.routine-run-inbox-detail')
    await settle()
    group.opened = await page.evaluate(() => ({
      focused: !!document.activeElement.closest('.routine-run-inbox-detail'),
      visible: document.querySelector('.routine-run-inbox-detail').getBoundingClientRect().top < innerHeight &&
        document.querySelector('.routine-run-inbox-detail h3').getBoundingClientRect().top >= 0,
      expanded: document.querySelector('.routine-run-inbox-open').getAttribute('aria-expanded'),
      connected: document.querySelector('.routine-run-inbox-open').getAttribute('aria-controls') === document.querySelector('.routine-run-inbox-detail').id,
      reads: window.marked
    }))
    await inspect('.routine-panel', 'routines')
    await shot('opened-' + tag)
    await click('.routine-run-inbox-detail > header button')
    group.restored = await page.evaluate(() => document.activeElement === document.querySelector('.routine-run-inbox-open'))
    check(group.opened.focused && group.opened.visible && group.opened.connected && group.opened.expanded === 'true', tag + ' first result visible and focused below long list')
    check(group.opened.reads.length === 1 && group.opened.reads[0].read && group.opened.reads[0].runIds.join() === 'item-0', tag + ' only opened record marked read')
    check(group.restored && !await page.$('.routine-run-inbox-detail'), tag + ' close returns focus to opener')
    const same = (items, keys) => keys.every(key => items.every(item => item[key] === items[0][key]))
    const visual = ['height','color','fontSize','borderRadius','backgroundColor','borderColor','paddingLeft']
    check(same([group.memoryDanger, group.routineDanger], visual) && group.memoryDanger.paddingLeft === '12px', tag + ' same danger action')
    check(same([group.memoryField, group.planField, group.inboxField], visual) && group.planField.paddingLeft === '12px', tag + ' same form and filter appearance')
    check(same([group.statusRow, group.planRow, group.inboxRow], ['hover','fontSize','outline','outlineOffset','borderRadius']) &&
      group.statusRow.hover !== group.statusRow.backgroundColor && group.statusRow.outline.startsWith('2px solid') &&
      group.statusRow.outlineOffset === '-2px', tag + ' shared row hover and inset focus')
    await click('.routine-run-inbox-filters .eg-check')
    await click(run)
    check(await page.evaluate(() => document.querySelector('[data-routine-result-id]')?.dataset.routineResultId === 'item-1' &&
      !document.querySelector('[data-routine-run-id=item-1]')), tag + ' read item leaves unread filter')
    await click('.routine-run-inbox-detail > header button')
    check(await page.evaluate(() => document.activeElement.matches('.routine-run-inbox-filters input[type=text]')), tag + ' focus falls back to search if opener left list')
    await page.evaluate(() => { window.holdDetail = true })
    await click(run)
    check(await page.$eval(run, el => el.disabled && getComputedStyle(el).cursor === 'not-allowed'), tag + ' disabled while reading')
    const search = '.routine-run-inbox-filters input[type=text]'
    await page.type(search, 'a')
    await page.evaluate(() => { window.releaseDetail(); window.holdDetail = false })
    await settle()
    check(await page.evaluate(() => !document.querySelector('[data-routine-result-id]') && window.marked.length === 2 &&
      document.activeElement.matches('.routine-run-inbox-filters input[type=text]')), tag + ' late detail never marks stale item as read or steals focus')
    await page.evaluate(() => { window.holdRead = true })
    await click('.routine-run-inbox-row .eg-btn--ghost')
    await page.type(search, 'b')
    await page.evaluate(() => window.releaseRead())
    await settle()
    check(await page.evaluate(() => window.listQueries.at(-1) === 'ab' && document.activeElement.value === 'ab'),
      tag + ' late read acknowledgement never reloads obsolete filters')
  }
})
