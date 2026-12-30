// Isolated real DOM selection and scroll checks. No browser UI, OS events or network.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
assert.ok(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell executable')
const shell = realpathSync(process.env.EG_CHROME)
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
const baseline = process.argv.includes('--baseline') && '4862e7974e9de26b5af08436b1fb8493eb9c87d7'
const plugin = {
  name: 'render-isolation',
  setup(build) {
    if (baseline) build.onLoad({ filter: /[\\/]ChatView\.tsx$/ }, args => {
      const file = 'src/renderer/src/components/ChatView.tsx'
      assert.equal(args.path, join(root, file))
      return { contents: execFileSync('git', ['show', baseline + ':' + file], { cwd: root, windowsHide: true }), loader: 'tsx' }
    })
    build.onResolve({ filter: /^(\.\.?\/)+store$/ }, args =>
      args.importer.startsWith(join(root, 'src', 'renderer')) ? { path: 'store', namespace: 'memory' } : undefined)
    build.onResolve({ filter: /\/(Composer|RewindPanel|RewindButton|PermissionBar|ChatStatusBar|TaskPlanWorkbench|SessionModelPicker|CopyButton|Markdown|ToolCallCard|DesktopAssist|DesktopReceiptView|ContextOverflowNotice|FileTurnReceiptView|RoutingMessage|session-routing-form)$/ },
      () => ({ path: 'unused', namespace: 'memory' }))
    build.onLoad({ filter: /.*/, namespace: 'memory' }, ({ path }) => ({
      contents: path === 'store'
        ? 'export const useStore=Object.assign(fn=>window.store(fn),{getState:()=>window.store.getState()})'
        : 'const C=()=>null;export default C;export const DesktopRecordFooter=C,DesktopReceiptView=C,FileTurnReceiptView=C,ContextOverflowNotice=C,FailoverMessage=C,RoutingMessage=C,ProviderKeyFailoverMessage=C,ProviderModelFailoverMessage=C,ProviderProtocolFailoverMessage=C,ProviderRecoveryExhaustedMessage=C,sessionRoutingLabel=C',
      loader: 'js'
    }))
  }
}

async function inspect({ page, settle, report, check }) {
  report.scope = 'Real ChatView, MessageItem, ChatTaskHeading and conversation find. Synthetic in-page store and stream, user rows only.'
  report.baseline = baseline || null
  report.scenarios = []
  const records = report.observations = []
  const at = async (action, ...args) => {
    const value = await page.evaluate(([key, ...args]) => window.scenario[key](...args), [action, ...args])
    await settle()
    return value
  }
  const timing = report.lateMeasurement = await at('lateFrame')
  records.push({ ok: !timing.streamed && timing.deferred >= 2 && timing.before > 0, label: 'queued measurements without any stream event' })
  records.push({ ok: Math.abs(timing.after - timing.before) <= 2, label: 'deferred measurement respects the new reading position' })
  for (const [count, language] of [[72, 'zh'], [240, 'zh'], [72, 'en'], [240, 'en']]) {
    const assertCase = (ok, label) => records.push({ ok, label: language + ' ' + count + ' ' + label })
    const sample = { count, language, frames: [] }
    report.scenarios.push(sample)
    await at('show', count, language)
    await settle()
    const scroll = async ratio => {
      const requested = await page.evaluate(r => {
        const view = document.querySelector('.chat-scroll')
        view.scrollTop = Math.round((view.scrollHeight - view.clientHeight) * r)
        view.dispatchEvent(new Event('scroll'))
        return view.scrollTop
      }, ratio)
      await settle()
      await settle()
      return requested
    }
    sample.requested = await scroll(0.4)
    const start = await page.evaluate(() => {
      const area = document.querySelector('.chat-scroll')
      const bounds = area.getBoundingClientRect()
      const target = [...area.querySelectorAll('.msg-user-text')].find(el => {
        const rect = el.getBoundingClientRect()
        return rect.top >= bounds.top + 50 && rect.bottom <= bounds.bottom - 50
      })
      if (!target?.firstChild) throw Error('No readable message in viewport')
      const range = document.createRange()
      range.setStart(target.firstChild, 0)
      range.setEnd(target.firstChild, 12)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      window.original = target
      return { id: target.closest('[data-chat-message-id]').dataset.chatMessageId, selected: String(selection),
        top: area.scrollTop, screenY: target.getBoundingClientRect().top, virtual: !!document.querySelector('.chat-virtual-list') }
    })
    sample.start = start
    assertCase(start.virtual === (count > 100), 'expected message list')
    assertCase(start.selected === 'Reading main' && start.top > 0, 'native selection in scrolled history')
    for (let i = 0; i < 5; i++) {
      await at('stream')
      sample.frames.push(await page.evaluate(() => ({
        top: document.querySelector('.chat-scroll').scrollTop, y: window.original.getBoundingClientRect().top
      })))
    }
    const after = await page.evaluate(() => ({
      top: document.querySelector('.chat-scroll').scrollTop,
      selected: String(getSelection()), attached: window.original.isConnected && getSelection().anchorNode === window.original.firstChild,
      streamed: document.querySelector('.streaming')?.textContent.length
    }))
    sample.after = after
    assertCase(after.streamed === 1800, 'all five batches rendered')
    assertCase(after.attached && after.selected === start.selected, 'selection and anchor stay on the original row')
    assertCase(Math.abs(after.top - start.top) <= 2, 'reading position stays put')
    assertCase(Math.abs(sample.requested - start.top) <= 2, 'initial scroll not overridden by a late measurement')
    assertCase(sample.frames.every(f => Math.abs(f.y - start.screenY) <= 2), 'selected text stays at its original screen position')
    await page.evaluate(() => getSelection().removeAllRanges())
    await at('patch', start.id)
    assertCase(await page.evaluate(id => [...document.querySelectorAll('.msg-user-text')].some(n => n.textContent === 'Edited ' + id), start.id),
      'updated row displays new text')
    await scroll(1)
    await at('stream')
    await settle()
    const bottom = await page.evaluate(() => {
      const area = document.querySelector('.chat-scroll')
      return area.scrollHeight - area.clientHeight - area.scrollTop
    })
    sample.bottom = bottom
    assertCase(Math.abs(bottom) <= 3, 'bottom-follow restored')
    assertCase(await at('search'), 'find opens')
    await page.evaluate(() => {
      const input = document.activeElement
      if (!(input instanceof HTMLInputElement)) throw Error('Find did not focus its input')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '标记 3 ·')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await settle()
    await settle()
    const revealed = await page.evaluate(() => {
      const selected = document.querySelector('.chat-find-selected')
      const bounds = document.querySelector('.chat-scroll').getBoundingClientRect()
      const rect = selected?.getBoundingClientRect()
      return selected?.dataset.chatMessageId === 'main-3' && rect.bottom > bounds.top && rect.top < bounds.bottom
    })
    assertCase(revealed, 'find reveals the matching earlier row')
    await at('switchSession')
    assertCase(await page.evaluate(() => document.querySelector('.chat-title')?.textContent === 'Conversation other' &&
      !document.querySelector('[data-chat-message-id^="main-"],.chat-find-selected,.streaming')), 'switch clears old state')
  }
  assert.equal(records.length, 50)
  for (const { ok, label } of records) check(ok, label)
}

if (process.argv.length === 2 || process.argv[2] === '--baseline') {
  const base = join(root, 'tmp/r404')
  mkdirSync(base, { recursive: true })
  const work = mkdtempSync(join(base, 'render-selection-'))
  const output = join(work, 'evidence')
  const temp = join(work, 'temp')
  mkdirSync(temp)
  console.log('Evidence', output)
  execFileSync(process.execPath, [fileURLToPath(import.meta.url), output, ...process.argv.slice(2)], { cwd: root, windowsHide: true, timeout: 180000,
    stdio: 'inherit', env: { ...process.env, EG_CHROME: shell, GOMAXPROCS: '1', HOME: work, USERPROFILE: work,
      APPDATA: work, LOCALAPPDATA: work, TMP: temp, TMPDIR: temp, TEMP: temp, ELECTRON_OVERRIDE_DIST_PATH: temp,
      EG_RENDERER_DEADLINE_MS: String(Date.now() + 180000) } })
  const report = JSON.parse(readFileSync(join(output, 'results.json'), 'utf8'))
  assert.ok(report.passed && report.shutdown.ok && report.shutdown.owned && !report.shutdown.forced && report.shutdown.exitCode === 0)
} else {
  const { checkRenderer } = await import('./fixtures/desktop-renderer.mjs')
  await checkRenderer('../verify-r404-render-selection.jsx', inspect, [plugin])
}
