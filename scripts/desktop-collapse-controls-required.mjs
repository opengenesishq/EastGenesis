/** Run with node scripts/desktop-collapse-controls-required.mjs from the project root. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const root = 'src/renderer/src/components'
const panelSites = []
let summaries = 0
let inlineArrows = 0
const errors = []
for (const file of readdirSync(root, { recursive: true }).map(name => name.replaceAll('\\', '/')).sort()) {
  if (!file.endsWith('.tsx')) continue
  const code = readFileSync(join(root, file), 'utf8')
  const src = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
  const report = (node, reason) => errors.push(file + ':' + (src.getLineAndCharacterOfPosition(node.getStart()).line + 1) + ' ' + reason)
  function visit(node) {
    if (ts.isImportSpecifier(node) && file !== 'PanelToggle.tsx' &&
        /^Panel(Left|Right|Bottom)(Open|Close)?$/.test((node.propertyName ?? node.name).text)) {
      report(node, 'Use PanelToggle for panel controls')
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText()
      const prop = key => node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText() === key)
      if (name === 'PanelToggle') {
        const edge = prop('edge')?.initializer
        if (!edge || !ts.isStringLiteral(edge) || !prop('expanded') || !prop('onClick') || !prop('label')) {
          report(node, 'Missing panel edge, state, name or handler')
        } else panelSites.push(file + '/' + edge.text)
      }
      // The composer menu has a custom trigger and ArrowDown handling, separate from inline details.
      if (name === 'summary' && file !== 'DisclosureSummary.tsx' && file !== 'composer/ComposerMenu.tsx') {
        report(node, 'Use DisclosureSummary for inline details')
      }
      if (name === 'DisclosureSummary') summaries++
      if (name === 'DisclosureChevron') {
        inlineArrows++
        if (prop('size') || prop('strokeWidth')) report(node, 'Use the shared disclosure glyph size and stroke')
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
}
assert.deepEqual(errors, [])
for (const [site, count] of Object.entries({
  'AppListView.tsx/left': 1, 'Sidebar.tsx/left': 1, 'workbench/WorkbenchRoot.tsx/right': 2,
  'workbench/WorkbenchRoot.tsx/bottom': 1, 'workbench/TerminalPanel.tsx/bottom': 1
})) assert.equal(panelSites.filter(value => value === site).length, count, site)
assert.ok(summaries > 0 && inlineArrows > 0, 'No shared disclosures found')
console.log(JSON.stringify({ panelSites, summaries, inlineArrows }))

await checkRenderer('./desktop-panel-toggle.jsx', async ({ page, check, settle, report }) => {
  const session = await page.createCDPSession()
  report.samples = []
  for (const touch of [false, true]) {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: touch })
    for (const density of ['comfortable', 'compact']) {
      await page.evaluate(value => { document.documentElement.dataset.density = value }, density)
      await settle()
      const size = touch ? 44 : density === 'compact' ? 28 : 32
      const sample = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('button.panel-toggle')].map(button => {
          const { x, y, width, height } = button.getBoundingClientRect()
          const svg = getComputedStyle(button.querySelector('svg'))
          const hit = (left, top) => button.contains(document.elementFromPoint(left, top))
          const axis = (n, matches) => Array.from({ length: n }, (_, i) => i + 0.5).every(matches)
          return {
            label: button.getAttribute('aria-label'), width, height, glyph: [svg.width, svg.height, svg.strokeWidth],
            reachable: axis(width, i => hit(x + i, y + height / 2)) && axis(height, i => hit(x + width / 2, y + i))
          }
        })
        return { coarse: matchMedia('(pointer: coarse)').matches, row: document.querySelector('.sidebar-brand').offsetHeight, buttons }
      })
      report.samples.push({ density, ...sample })
      const tag = (touch ? 'touch ' : 'mouse ') + density
      check(sample.coarse === touch && sample.row === 48 && sample.buttons.length === 6, tag + ' header and controls')
      for (const button of sample.buttons) {
        check(button.width === size && button.height === size && button.reachable &&
          button.glyph.join() === '16px,16px,1.8px', tag + ' ' + button.label + ' hit area and icon')
      }
    }
  }
  const top = await page.$eval('.terminal-panel button', el => {
    const box = el.getBoundingClientRect()
    return [box.x + box.width / 2, box.y + 1]
  })
  // Chromium can retarget a tap to a nearby drag handle even if elementFromPoint hits the button.
  await page.evaluate(() => {
    window.tapOwner = null
    document.addEventListener('click', event => {
      window.tapOwner = event.target.closest('button')?.ariaLabel || event.target.className
    }, { once: true, capture: true })
  })
  await page.touchscreen.tap(...top)
  await page.waitForFunction(() => window.tapOwner !== null)
  await settle()
  report.tap = await page.evaluate(() => ({ presses: window.presses, owner: window.tapOwner }))
  check(report.tap.owner === 'terminal' && report.tap.presses.join() === 'terminal', 'Tap below the resize handle reaches the terminal once')
})
