// Real app rows and menus with offline data. No system clipboard or model IPC.
import { readFileSync } from 'node:fs'
import { checkRenderer } from '../../../scripts/fixtures/desktop-renderer.mjs'
const scene = new URL('../preview/scene.tsx', import.meta.url)
const fixture = {
  name: 'menu-fixture',
  setup(b) {
    b.onLoad({ filter: /preview[/\\]scene\.tsx$/ }, () => ({
      contents: readFileSync(scene, 'utf8') + '\nwindow.store=useStore\n',
      resolveDir: process.cwd(), loader: 'tsx'
    }))
    b.onResolve({ filter: /\?worker$/ }, a => ({ path: a.path, namespace: 'unopened' }))
    b.onLoad({ filter: /.*/, namespace: 'unopened' }, () => ({
      contents: "export default class NoWorker { constructor(){ throw Error('unexpected worker') } }"
    }))
  }
}
await checkRenderer(scene.href, async ({ page, settle, check, shot, report }) => {
  const key = async k => { await page.keyboard.press(k); await settle() }
  const enter = async sel => { await page.focus(sel); await key('Enter') }
  const focus = sel => page.evaluate(sel => document.activeElement.matches(sel), sel)
  const expanded = sel => page.$eval(sel, b => b.getAttribute('aria-expanded') === 'true')
  const row = '[data-session-id="second"]'
  const more = row + ' .session-card-more'
  const personal = '[data-sidebar-action="personal-menu"]'
  const archive = '.sidebar-section-toggle:not(.sidebar-see-all)'
  const header = '.header-more > button[aria-haspopup="menu"]'
  const namedMenu = () => page.$eval('[role="menu"]', menu => {
    const items = Array.from(menu.querySelectorAll('[role^=menuitem]'))
    return !!menu.getAttribute('aria-label') && items.length >= 3 && items.every(item =>
      !!(item.textContent.trim() || item.getAttribute('aria-label')) && item.getBoundingClientRect().height >= 24)
  })
  const idx = () => page.$eval('[role="menu"]', menu => {
    const items = [...menu.querySelectorAll('button:enabled')]
    return [items.indexOf(document.activeElement), items.length - 1]
  })
  report.panels = []
  for (const [lang, theme, density] of [
    ['zh', 'light', 'comfortable'], ['en', 'dark', 'compact'], ['en', 'light', 'compact'], ['zh', 'dark', 'comfortable']
  ]) {
    const ok = (v, s) => check(v, [lang, theme, density, s].join(' '))
    await page.mouse.move(0, 0)
    await page.evaluate(({ lang, theme, density }) => {
      window.mount({ lang, theme, density, mode: 'idle' })
      window.ops = []
      const { sessions, activeId } = window.store.getState()
      const meta = { ...sessions[activeId].meta, id: 'second', title: 'Testing keyboard' }
      window.store.setState({
        order: [activeId, 'second'], sessions: { ...sessions, second: { ...sessions[activeId], meta, items: [] } },
        selectSession(id) { window.ops.push('select:' + id); window.store.setState({ activeId: id }) },
        renameSession(id) { window.ops.push('rename:' + id) },
        history: [{ id: 'arch', sdkSessionId: 'arch', cwd: 'docs', archived: true, updatedAt: 10, title: 'Archived report' }]
      })
    }, { lang, theme, density })
    await page.waitForSelector(more)
    await page.waitForSelector(header)
    await settle()
    const panels = await page.$$eval('[data-panel-edge]', buttons => buttons.filter(el => !!el.offsetHeight).map(el => ({
      edge: el.dataset.panelEdge, width: el.offsetWidth, height: el.offsetHeight, expanded: el.getAttribute('aria-expanded'),
      name: el.getAttribute('aria-label'), icon: el.querySelector('svg')?.getBoundingClientRect().width,
      stroke: getComputedStyle(el.querySelector('svg')).strokeWidth, strokeColor: getComputedStyle(el.querySelector('svg')).stroke
    })))
    const states = []
    ok(panels.map(p => p.edge).sort().join() === 'bottom,left,right' && panels.every(p =>
      p.width === (density === 'compact' ? 28 : 32) && p.height === p.width && p.icon === 16 &&
      p.stroke === '1.8px' && p.name && p.expanded !== null && p.strokeColor === panels[0].strokeColor),
    'all three panel controls use the same icon size, stroke, color and square area')
    for (const edge of ['left', 'right', 'bottom']) {
      const selector = '[data-panel-edge=' + edge + ']'
      await page.hover(selector)
      await settle()
      const hover = await page.$eval(selector, button => {
        const r = button.getBoundingClientRect(), css = getComputedStyle(button)
        const centered = button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        return { centered, color: css.color, fill: css.backgroundColor, radius: css.borderRadius, border: css.borderWidth }
      })
      await page.mouse.move(0, 0)
      await key('Tab')
      await page.focus(selector)
      await settle()
      const ring = await page.$eval(selector, button => {
        const css = getComputedStyle(button)
        return { width: css.outlineWidth, inset: css.outlineOffset, color: css.outlineColor, style: css.outlineStyle }
      })
      states.push({ hover, ring })
    }
    report.panels.push({ lang, theme, density, panels, states })
    ok(new Set(states.map(s => JSON.stringify(s))).size === 1 && states[0].hover.centered &&
      states[0].hover.color !== panels[0].strokeColor && states[0].hover.fill !== 'rgba(0, 0, 0, 0)',
    'left, bottom and right have matching hover, border, radius and hit areas')
    ok(states.every(s => s.ring.width === '2px' && s.ring.inset === '-2px' && s.ring.style === 'solid'),
      'keyboard focus stays visible on all three panel controls')
    await enter(row + ' .session-card-open')
    ok(await page.evaluate(() => document.querySelectorAll('.session-card-open[aria-current=page]').length === 1 &&
      document.querySelector('[data-session-id="second"] .session-card-open[aria-current=page]')?.innerText.includes('Testing keyboard') &&
      window.ops.join() === 'select:second'), 'activating a row selects only that task exactly once')
    await enter(more)
    ok(await expanded(more) && await namedMenu() && (await idx())[0] === 0, 'row menu announces itself and focuses its first item')
    await key('End')
    ok((await idx())[0] === (await idx())[1], 'row menu End moves to last action')
    await key('ArrowDown')
    ok((await idx())[0] === 0, 'row menu arrows wrap')
    await key('Escape')
    ok(await focus(more) && !(await expanded(more)), 'row menu Escape restores focus')
    await enter(more)
    await key('Enter')
    ok(await focus('.session-rename-input') && !!await page.$eval('.session-rename-input', b => b.getAttribute('aria-label')), 'rename focuses a named editor')
    await page.keyboard.type('cancel')
    await key('Escape')
    ok(await focus(row + ' .session-card-open') && await page.evaluate(() => window.ops.length === 1), 'cancelled rename keeps its row and does not submit')
    await enter(archive)
    ok(await expanded(archive) && await page.$('[data-session-id=arch] .session-card-open'), 'archived row opens from its disclosure')
    await key('Space')
    ok(!(await expanded(archive)) && !(await page.$('[data-session-id=arch]')), 'Space closes archived rows')
    await enter(personal)
    ok(await expanded(personal) && await page.$$eval('#sidebar-personal-menu button', buttons => buttons.length === 3 &&
      buttons.every(b => b.innerText.trim())), 'personal menu has three named links')
    await key('Tab')
    ok(await focus('[data-sidebar-action="local-profile"]'), 'personal menu keyboard reaches the first action')
    await key('Escape')
    ok(await focus(personal) && !(await expanded(personal)), 'personal menu Escape restores focus')
    await page.focus(header)
    await key('ArrowUp')
    ok(await expanded(header) && await namedMenu() && (await idx())[0] === (await idx())[1], 'header Up opens the last action')
    await key('Home')
    ok((await idx())[0] === 0, 'header Home moves to the first action')
    await key('ArrowUp')
    ok((await idx())[0] === (await idx())[1], 'header Up wraps')
    await shot('menu-' + lang + '-' + theme)
    await key('Escape')
    ok(await focus(header) && !(await expanded(header)) && await page.evaluate(() => window.ops.length === 1), 'closing menus does not trigger underlying actions')
  }
}, [fixture])
