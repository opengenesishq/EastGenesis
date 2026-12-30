// The comparison run uses the same probe on the previous renderer. It still fails on defects.
import { checkRenderer } from './fixtures/desktop-renderer.mjs'
await checkRenderer('desktop-settings-sections.jsx', async ({ page, settle, check, shot, report }) => {
  report.probes = []
  const widths = [320, 344, 360, 600, 760, 900, 1320]
  const mount = async (...args) => { await page.evaluate(args => window.mount(...args), args); await settle() }
  for (const language of ['zh','en']) for (const theme of ['light','dark']) for (const density of ['comfortable','compact']) {
    for (const scene of ['settings','advanced','routine']) {
      await page.setViewport({ width: 320, height: 800 })
      await mount(scene, theme, density, language)
      if (scene === 'settings') {
        const tab = '[data-settings-tab="general"]'
        if (await page.$eval(tab, el => !!el.offsetHeight)) { await page.click(tab); await settle() }
      }
      // Explicitly expand the panels. Blink can report a stale layout box for closed details.
      if (scene === 'routine') { await page.click('.routine-advanced-settings > summary'); await settle() }
      if (scene === 'advanced') {
        await page.evaluate(() => document.querySelectorAll('.settings-pane details').forEach(el => { el.open = true }))
        await settle()
      }
      const selector = scene === 'routine' ? '.routine-editor-modal' : '.settings-pane'
      await page.$eval(selector, root => { for (const node of [root, ...root.querySelectorAll('*')]) if (node.scrollTop) node.scrollTop = 0 })
      for (const width of widths) {
        await page.setViewport({ width, height: 800 })
        await settle()
        const measure = await page.$eval(selector, root => {
          const box = root.getBoundingClientRect()
          const items = [...root.querySelectorAll('input:not([type=hidden]),select,textarea,button')].filter(el => el.checkVisibility({contentVisibilityAuto:true}) && !el.closest('details:not([open])') && el.getBoundingClientRect().height > 0)
          const out = [], missing = [], legacy = []
          for (const el of items) {
            const r = el.getBoundingClientRect(), name = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')?.split(' ').map(id => document.getElementById(id)?.innerText).join(' ').trim() || el.labels?.[0]?.textContent || el.innerText
            const kind = el.tagName + '.' + el.classList[0] + ' ' + (name || el.id || el.type).slice(0,36)
            if (r.left < Math.max(0,box.left) - 1 || r.right > Math.min(innerWidth,box.right) + 1 || r.width < 1) out.push(kind)
            if (!name?.trim() && !el.title) missing.push(kind)
            if ([...el.classList].some(s => /^(btn(-.*)?|input|select)$/.test(s))) legacy.push(kind)
          }
          return {count:items.length, out, missing, legacy, extra: Math.max(0,root.scrollWidth-root.clientWidth,document.documentElement.scrollWidth-innerWidth)}
        })
        report.probes.push({scene,language,theme,density,width,...measure})
        if ((language === 'zh' && theme === 'light' && density === 'comfortable' || language === 'en' && theme === 'dark' && density === 'compact') && [320,760,1320].includes(width)) {
          await shot([scene,language,width].join('-'))
        }
      }
      if (scene === 'routine') {
        await page.setViewport({ width: 344, height: 630 })
        await page.click('.routine-editor-modal .eg-dialog__foot .eg-btn--primary')
        await settle()
        const error = await page.$eval('input[id$="-name"]', el => {
          const ref = document.getElementById(el.getAttribute('aria-describedby')), rect = el.getBoundingClientRect()
          return !!(el.required && el.getAttribute('aria-invalid') === 'true' && ref?.innerText.trim() && document.activeElement === el && el === document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))
        })
        report.errorsLinked ??= []
        report.errorsLinked.push(error)
        await page.type('input[id$="-name"]', 'test')
        await page.keyboard.press('Tab')
        await settle()
        check(await page.evaluate(() => document.activeElement.id.endsWith('-prompt')), 'Tab reaches prompt')
        await page.keyboard.type('Local preview')
        await page.type('input[id$="-cwd"]', 'C:/fixture')
        await page.type('input[id$="-schedule"]', '0 9 * * *')
        await page.type('input[id$="-budget"]', '-5')
        await page.click('.routine-advanced-settings > summary')
        await page.click('.routine-editor-modal .eg-dialog__foot .eg-btn--primary')
        await settle()
        check(await page.$eval('input[id$="-budget"]', el => el.closest('details').open && el === document.activeElement
          && el.getAttribute('aria-invalid') === 'true' && !!document.getElementById(el.getAttribute('aria-describedby'))?.innerText),
          'negative budget cannot silently remove the limit, even when collapsed')
        await page.keyboard.press('Escape')
        await settle()
        check(await page.evaluate(() => window.closeCount === 1 && !window.reads.some(s => /^(create|update)Routine$/.test(s))), 'Escape dismisses once without scheduling or writing')
      }
    }
  }
  check(report.probes.length === 168 && report.probes.every(r => r.count > 3), 'all viewports show the real form')
  check(report.probes.every(r => !r.out.length && r.extra <= 1), 'no form control outside viewport or horizontal scroll')
  check(report.probes.every(r => !r.missing.length), 'fields and actions have names')
  check(report.errorsLinked.every(Boolean), 'invalid field gets focus and references its message')
  check(report.probes.every(r => !r.legacy.length), 'no leftover generic field and button classes on measured forms')
})
