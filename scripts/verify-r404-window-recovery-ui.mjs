// node scripts/verify-r404-window-recovery-ui.mjs <new evidence directory>
// Isolated renderer only. The fixture replaces file saving and all transport.
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const unusedWorkers = { name: 'no-workers', setup(build) {
  build.onResolve({ filter: /\?worker$/ }, arg => ({ path: arg.path, namespace: 'stub' }))
  build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
    contents: "export default class { constructor() { throw Error('Unexpected worker') } }"
  }))
} }

await checkRenderer('composer-outbound-preview.jsx', async ({ page, check, settle, shot, report }) => {
  report.scope = 'Real renderer, synthetic overflow, text and attachments. No OS dialog, disk save, live provider or real user.'
  report.layouts = []
  await page.waitForSelector('.composer-input')
  await page.evaluate(() => {
    window.forbidden = sample.forbidden
    if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { value: () => 'recovery-example' })
  })
  const action = key => '[data-overflow-action="' + key + '"]'
  // Collect all viewport failures in a single run, keeping the renderer's
  // fail-fast check for missing, incomplete or failing evidence at the end.
  const probes = []
  const probe = (ok, label) => probes.push({ ok: !!ok, label })
  let count = 0
  for (const language of ['zh', 'en']) for (const density of ['comfortable', 'compact'])
  for (const source of ['tool', 'history', 'message', 'request']) {
    const id = 'abcdefghijklmnop'[count++]
    const text = language === 'zh' ? '  请核对第 1 至 8 行。\n保留附件。  ' : '  Review rows 1–8.\nKeep both attachments.  '
    const group = [language, density, source].join('-')
    await page.setViewport({ width: 900, height: 640 })
    await page.evaluate(({ id, language, density, text }) => {
      document.documentElement.lang = language
      document.documentElement.dataset.theme = language === 'en' ? 'dark' : 'light'
      document.querySelector('.chat').dataset.density = density
      sample.settings({ language })
      sample.switch(id)
      sample.attach('S2')
      sample.attach('image')
      sample.fill(text)
      sample.saved = undefined
      sample.sendMode = 'ok'
    }, { id, language, density, text })
    await settle()
    await page.click('.composer-send')
    await page.waitForFunction(id => sample.previews.some(p => p.id === id &&
      p.payload.images.length && p.payload.documents.length), {}, id)
    await page.evaluate(id => sample.reply(sample.previews.findLastIndex(p => p.id === id)), id)
    await page.waitForFunction(id => sample.sends.at(-1)?.sessionId === id, {}, id)
    await settle()
    await page.evaluate(source => {
      const { messageId, payload } = sample.sends.at(-1)
      sample.emit({ kind: 'user-message', messageId, text: payload.text })
      if (source === 'tool') sample.emit({
        kind: 'tool-result', toolUseId: 'example-tool', content: 'fixture '.repeat(4096), isError: false
      })
      else if (source === 'history') sample.emit({ kind: 'hook-event', event: 'context-compression-skipped', detail: 'No summary' })
      sample.emit({ kind: 'turn-result', subtype: 'routing-blocked', isError: true,
        ...(source === 'tool' ? {} : { messageId }), contextOverflow: { source, messageId, used: 25984, limit: 8192 } })
      sample.meta({ status: 'error' })
    }, source)
    const inspect = async phase => {
      await settle()
      const layout = await page.evaluate(({ text, id, language }) => {
        const row = document.querySelector('.composer-recovery-copy')
        const button = row?.querySelector('[data-overflow-action=save]')
        const input = document.querySelector('.composer-input')
        const warning = document.querySelector('[data-composer-overflow]')
        const controls = [...(warning?.querySelectorAll('button') ?? [])]
        const label = node => document.getElementById(node?.getAttribute('aria-describedby'))
        const bounds = element => {
          if (!element) return null
          const { x, y, width, height } = element.getBoundingClientRect()
          return { x, y, width, height }
        }
        const fits = node => {
          if (!node) return false
          const { left, top, right, bottom, height, width } = node.getBoundingClientRect()
          return height > 0 && width > 0 && left >= -1 && top >= -1 && right <= innerWidth + 1 &&
            bottom <= innerHeight + 1 && node.scrollWidth <= node.clientWidth + 1
        }
        const reachable = node => {
          if (!fits(node) || node.disabled || node.tabIndex < 0) return false
          const { x, y, width, height } = bounds(node)
          return height >= 28 && node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        }
        const details = label(button)
        return {
          width: innerWidth, row: bounds(row), button: bounds(button), input: bounds(input), warning: bounds(warning),
          documentFits: document.documentElement.scrollWidth <= innerWidth + 1,
          source: warning?.dataset.composerOverflow ?? null,
          actions: controls.map(node => node.dataset.overflowAction).sort(),
          controls: controls.map(node => ({ ...bounds(node), hit: reachable(node) })),
          controlsFit: !warning || (fits(warning) && controls.every(node => reachable(node) &&
            node.getBoundingClientRect().bottom <= warning.getBoundingClientRect().bottom + 1)),
          described: !!row && !!details && row.contains(details) && label(input) ===
            (warning ? warning.querySelector('[role=alert]') : row) &&
            details.textContent.includes(language === 'zh' ? '附件需单独保留' : 'Keep attachments separately'),
          saveFits: fits(row) && row.scrollHeight <= row.clientHeight + 1 && reachable(button) &&
            document.querySelectorAll('[data-overflow-action=save]').length === 1 &&
            button.textContent.trim() === (language === 'zh' ? '另存文字' : 'Save text copy'),
          kept: fits(input) && input.value === text && document.querySelector('.image-attachment-name')?.textContent === 'screen.png' &&
            document.querySelector('.document-attachment-name')?.textContent === 'notes.md',
          stored: !!JSON.parse(localStorage.getItem('caogen.composer-drafts.v1') || '{}').drafts?.[id],
          status: row?.querySelector('[role=status]')?.textContent ?? null,
          sent: sample.sends.length, queued: sample.queues.length, users: sample.users().length
        }
      }, { text, id, language })
      report.layouts.push({ group, phase, ...layout })
      const label = [group, phase, layout.width].join(' ')
      probe(layout.documentFits && layout.saveFits && layout.described, label + ' linked text copy fits and is reachable')
      probe(layout.kept && !layout.stored && layout.sent === count && !layout.queued && layout.users === 1,
        label + ' text and files are preserved without a retry, queue or persistent draft')
      probe(layout.controlsFit && (phase === 'warning'
        ? layout.source === source && layout.actions.join(',') === 'dismiss,model,select'
        : layout.source === null && !layout.actions.length), label + ' warning controls')
      return layout
    }
    for (const phase of ['warning', 'dismissed']) {
      if (phase === 'dismissed') await page.click(action('dismiss'))
      for (const width of [1320, 900, 760, 600, 360, 344, 320]) {
        await page.setViewport({ width, height: 640 })
        if (width === 320) { await settle(); await shot(group + '-' + phase) }
        await inspect(phase)
      }
    }
    probe(await page.evaluate(() => !sample.saved), group + ' no automatic save')
    for (const [outcome, zh, en] of [
      ['cancelled', '已取消', 'Cancelled'], ['exists', '文件已存在', 'already exists'],
      ['failed', '未能写入文件', 'Save failed'], ['saved', '附件未导出', 'Attachments were excluded']
    ]) {
      await page.evaluate(value => { sample.saved = undefined; sample.saveResult = value }, outcome)
      await page.click(action('save'))
      const view = await inspect(outcome)
      probe(view.status?.includes(language === 'zh' ? zh : en) && await page.evaluate(({ id, text }) =>
        sample.saved?.id === id && sample.saved.text === text, { id, text }), group + ' exact local save request and status ' + outcome)
    }
    await shot(group + '-saved')
  }
  report.failures = probes.filter(row => !row.ok).map(row => row.label)
  report.checked = probes.length
  check(probes.length === 944 && report.layouts.length === 288, 'All 16 groups and 288 layouts captured')
  for (const { ok, label } of probes) check(ok, label)
}, [unusedWorkers])
