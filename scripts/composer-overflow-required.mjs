// node scripts/composer-overflow-required.mjs <fresh evidence directory> [turn-results.json]
// Optional --baseline after the directory records the same cases on a pre-fix copy.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const before = process.argv.includes('--baseline')
const events = !before && process.argv[3] ? readFileSync(process.argv[3]) : undefined
const unusedWorkers = { name: 'unused-workers', setup(build) {
  build.onResolve({ filter: /\?worker$/ }, args => ({ path: args.path, namespace: 'stub' }))
  build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
    contents: "export default class { constructor() { throw Error('Unexpected worker') } }"
  }))
} }

await checkRenderer('composer-outbound-preview.jsx', async ({ page, check, settle, shot, report }) => {
  report.scope = 'Real renderer, Composer and store. Synthetic drafts, previews, receipts and errors. Optional captured engine events are listed in engineReplay. No provider, credentials or user profile.'
  report.phase = before ? 'baseline capture only' : 'regression'
  report.observations = []
  report.layout = []
  await page.waitForSelector('.composer-input')
  await page.evaluate(() => {
    window.forbidden = sample.forbidden
    if (!crypto.randomUUID) Object.defineProperty(crypto, 'randomUUID', { value: () => 'manual-hold' })
  })
  const action = key => '[data-overflow-action="' + key + '"]'
  const enter = async (id, text, hold = false, language = 'zh', receiptMessageId) => {
    await page.setViewport({ width: 900, height: 640 })
    const [start, sent] = await page.evaluate(({ id, text, hold, language, receiptMessageId }) => {
      document.documentElement.dataset.theme = language === 'en' ? 'dark' : 'light'
      document.documentElement.lang = language
      sample.settings({ language })
      sample.switch(id)
      sample.receiptMessageId = receiptMessageId
      sample.sendMode = hold ? 'hold' : 'ok'
      sample.attach('S2')
      sample.attach('image')
      sample.fill(text)
      return [sample.previews.length, sample.sends.length]
    }, { id, text, hold, language, receiptMessageId })
    await settle()
    await page.click('.composer-send')
    await page.waitForFunction((id, start) => sample.previews.slice(start).some(p =>
      p.id === id && p.payload.images.length && p.payload.documents.length), {}, id, start)
    await page.evaluate(id => sample.reply(sample.previews.findLastIndex(p => p.id === id)), id)
    await page.waitForFunction((id, sent) => sample.sends.length > sent && sample.sends.at(-1).sessionId === id, {}, id, sent)
    await settle()
    const messageId = await page.evaluate(() => {
      const { messageId, payload } = sample.sends.at(-1)
      sample.emit({ kind: 'user-message', messageId, text: payload.text })
      return messageId
    })
    return messageId
  }
  const fail = async (source, messageId, hold = false) => {
    await page.evaluate(({ source, messageId, hold }) => {
      if (source === 'tool') sample.emit({
        kind: 'tool-result', toolUseId: 'fixture-tool', content: 'PRODUCT_DATA '.repeat(4096), isError: false
      })
      if (source === 'history') sample.emit({
        kind: 'hook-event', event: 'context-compression-skipped', detail: '未能生成摘要。'
      })
      sample.emit({
        kind: 'turn-result', subtype: 'routing-blocked', isError: true,
        ...(source === 'tool' ? {} : { messageId }),
        contextOverflow: { source, messageId, used: 25984, limit: 8192 }
      })
      sample.meta({ status: 'error' })
      if (hold) sample.release()
    }, { source, messageId, hold })
    await settle()
  }
  const observe = async (label, text, source, count) => {
    const view = await page.evaluate(text => {
      const input = document.querySelector('.composer-input')
      const block = document.querySelector('[data-composer-overflow]')
      const storage = JSON.parse(localStorage.getItem('caogen.composer-drafts.v1') ?? '{}')
      return {
        textMatches: input.value === text, length: input.value.length,
        image: document.querySelector('.image-attachment-name')?.textContent,
        document: document.querySelector('.document-attachment-name')?.textContent,
        notice: block?.dataset.composerOverflow ?? null,
        accessible: !!block && block.querySelector('[role=alert]')?.id === input.getAttribute('aria-describedby'),
        displayedLimit: block?.textContent.includes('25,984 / 8,192'),
        storageLength: storage.drafts?.[sample.sends.at(-1).sessionId]?.text.length ?? 0,
        sends: sample.sends.length, queues: sample.queues.length, users: sample.users().length
      }
    }, text)
    report.observations.push({ label, ...view })
    check(view.sends === count && !view.queues, label + ' · no automatic send or queue')
    check(view.users === 1, label + ' · confirmed transcript retained once')
    if (before) return
    check(view.textMatches, label + ' · exact text and whitespace')
    check(view.image === 'screen.png' && view.document === 'notes.md', label + ' · image and document')
    check(view.notice === source && view.displayedLimit && view.accessible, label + ' · linked source, estimate and limit')
    await page.waitForFunction(() => sample.previews.filter(p => p.id === sample.sends.at(-1).sessionId &&
      p.payload.documents.length === 1 && p.payload.images.length === 1).length >= 2)
    check(await page.evaluate(() => {
      const old = sample.sends.at(-1).payload
      const next = sample.previews.at(-1)
      return JSON.stringify(old.images) === JSON.stringify(next.payload.images) &&
        JSON.stringify(old.documents) === JSON.stringify(next.payload.documents) &&
        old.outboundPreviewDigest !== next.digest
    }), label + ' · new preview with original files, no reused receipt')
    await page.evaluate(() => sample.reply(sample.previews.length - 1))
    await settle()
  }

  const request = '  请核对验收表，保留姓名和金额。未经确认不得外发。\n' +
    '第一组按日期排序，逐条核验记录。\n'.repeat(220) + '待确认最后一页。  '
  const a = await enter('a', request)
  await page.evaluate(id => {
    const event = { kind: 'turn-result', subtype: 'routing-blocked', isError: true, messageId: id,
      contextOverflow: { source: 'message', messageId: id, used: 9100, limit: 8192 } }
    sample.emit(event, 'p')
    sample.emit({ ...event, messageId: 'other', contextOverflow: { ...event.contextOverflow, messageId: 'other' } })
    sample.emit({ ...event, messageId: 'other' })
  }, a)
  await settle()
  check(await page.evaluate(() => !document.querySelector('[data-composer-overflow]') &&
    !document.querySelector('.composer-input').value), 'Mismatched receipts leave the composer alone')
  await fail('message', a)
  await observe('message', request, 'message', 1)
  await shot('message-zh-900')
  if (!before) {
    await page.click(action('select'))
    check(await page.$eval('.composer-input', input => document.activeElement === input &&
      input.selectionStart > 0 && input.value[input.selectionStart - 1] === '\n' &&
      input.selectionEnd === input.value.length), 'Second half selected at a newline without cutting either half')
    await shot('selection-zh-900')
    const expected = await page.$eval('.composer-input', input => input.value.slice(0, input.selectionStart) + '完成。')
    await page.keyboard.type('完成。')
    await settle()
    await page.click(action('dismiss'))
    check(await page.$eval('.composer-input', (input, expected) => input.value === expected, expected),
      'Typing replaces only the selected part and dismiss keeps the draft')
    check(await page.evaluate(() => sample.sends.length === 1 && !sample.queues.length &&
      document.querySelector('.composer-attach').dataset.attachmentCount === '2'), 'Editing keeps both files and sends nothing')
  }

  const tool = 'Review rows 1–10 only. Do not rerun the export.'
  const b = await enter('b', tool, false, 'en')
  await fail('tool', b)
  await observe('tool', tool, 'tool', 2)
  await page.setViewport({ width: 360, height: 640 })
  await settle()
  await shot('tool-en-360')
  if (!before) {
    check(await page.$eval('[data-composer-overflow]', el => el.textContent.includes('Tools may have run')),
      'Tool warning calls out possible prior effects')
    await page.evaluate(() => { sample.switch('a') })
    await settle()
    check(!await page.$('[data-composer-overflow]'), 'No warning bleeds into another task')
    await page.evaluate(() => { sample.switch('b') })
    await settle()
    check(await page.$eval('.composer-input', (input, text) => input.value === text, tool), 'Tool draft survives switching tasks')
    for (const language of ['en', 'zh']) for (const density of ['comfortable', 'compact']) {
      await page.evaluate(({ language, density }) => {
        document.documentElement.dataset.theme = language === 'en' ? 'dark' : 'light'
        document.querySelector('.chat').dataset.density = density
        document.documentElement.lang = language
        sample.settings({ language })
      }, { language, density })
      for (const width of [320, 344, 360, 600, 760, 900, 1320]) {
        await page.setViewport({ width, height: 640 })
        await settle()
        const sizes = await page.evaluate(() => {
          const el = document.querySelector('[data-composer-overflow]')
          const buttons = [...el.querySelectorAll('button')].map(b => ({
            action: b.dataset.overflowAction, width: b.offsetWidth, height: b.offsetHeight,
            visible: b.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1
          }))
          return { width: innerWidth, fits: el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth, buttons }
        })
        report.layout.push({ language, density, ...sizes })
        check(sizes.fits && sizes.buttons.length === 3 && sizes.buttons.every(b => b.visible && b.height >= 28),
          'Tool warning and controls fit at ' + [width, language, density].join(' · '))
      }
    }
    await page.evaluate(() => { document.querySelector('.chat').dataset.density = 'comfortable' })
    await page.click(action('model'))
    await page.waitForSelector('[data-session-model-picker="b"]')
    check(await page.evaluate(() => sample.sends.length === 2 && !sample.queues.length),
      'Choosing a model opens the real picker without retrying')
    await page.keyboard.press('Escape')
  }

  const history = '确认预算与截止日期，禁止删除附件。'
  const c = await enter('c', history, true)
  await fail('history', c, true)
  await observe('history before receipt', history, 'history', 3)
  await shot('history-zh-900')
  if (!before) check(!await page.$('.composer-error'), 'No duplicate generic error on early failure')

  const huge = '超长草稿开头\n' + '保留原文和证据。\n'.repeat(21000) + 'x'.repeat(20000) + '\n超长草稿结尾'
  const d = await enter('d', huge)
  await fail('message', d)
  await observe('paste over 200,000', huge, 'message', 4)
  await shot('long-paste-zh-900')
  if (before) return
  for (const result of ['cancelled', 'exists', 'failed', 'saved']) {
    await page.evaluate(value => { sample.saveResult = value }, result)
    await page.click(action('save'))
    await settle()
    const expected = { cancelled: '已取消', exists: '文件已存在', failed: '未能写入文件', saved: '已另存完整文字' }
    check(await page.evaluate((value, expected) =>
      sample.saved?.text === value && sample.saved?.id === 'd' && sample.sends.length === 4 && !sample.queues.length &&
      document.querySelector('.composer-input').value === value &&
      document.querySelector('[data-composer-overflow] [role=status]')?.textContent.includes(expected),
      huge, expected[result]), 'Full text save · ' + result + ' · no clipping, draft change or dispatch')
  }
  check(report.observations.at(-1).storageLength === 0, 'No truncated prefix or recovered text in persistent storage')
  await page.evaluate(() => sample.switch('p'))
  await settle()
  await page.evaluate(() => sample.switch('d'))
  await settle()
  check(await page.$eval('.composer-input', (el, text) => text === el.value, huge), 'Long paste survives switching tasks')

  const old = '  原稿，不得外发。  '
  const e = await enter('e', old)
  await page.evaluate(() => sample.fill('新稿保留'))
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => sample.previews.at(-1).payload.text === '新稿保留')
  const stale = await page.evaluate(() => sample.previews.length - 1)
  await fail('request', e)
  await page.evaluate(i => sample.reply(i), stale)
  await settle()
  check(await page.evaluate(() => sample.sends.length === 5 && !sample.queues.length),
    'A pending follow-up cannot arm or submit after the refusal')
  check(await page.evaluate(() => document.querySelector('.composer-input').value === '新稿保留' &&
    !document.querySelector('.document-attachment-item, .image-attachment-item')), 'A later draft wins without automatic file merging')
  await shot('conflict-zh-900')
  await page.click(action('append'))
  await settle()
  await observe('explicit merge', '新稿保留\n\n' + old, 'request', 5)
  check(!await page.$(action('append')), 'One explicit append only')

  const unicode = 'a'.repeat(80) + '👨‍👩‍👦' + 'b'.repeat(80)
  const f = await enter('f', unicode)
  await fail('message', f)
  await observe('grapheme', unicode, 'message', 6)
  await page.focus(action('select'))
  await page.keyboard.press('Enter')
  check(await page.$eval('.composer-input', el => el.selectionStart === 80 &&
    el.selectionEnd === el.value.length && document.activeElement === el), 'Keyboard selection preserves the entire family emoji')
  await page.keyboard.type('done')
  await settle()
  await page.waitForFunction(() => sample.previews.at(-1).payload.text.endsWith('done'))
  await page.evaluate(() => sample.reply(sample.previews.length - 1))
  await settle()
  check(await page.evaluate(() => sample.sends.length === 6 && !sample.queues.length), 'Successful recheck does not dispatch edited draft')
  await page.click('.composer-send')
  await settle()
  check(await page.evaluate(() => {
    const { payload } = sample.sends.at(-1)
    return sample.sends.length === 7 && !sample.queues.length && payload.text === 'a'.repeat(80) + 'done' &&
      payload.images.length === 1 && payload.documents.length === 1 &&
      payload.outboundPreviewDigest === sample.previews.findLast(p => p.payload.text === payload.text).digest &&
      !document.querySelector('[data-composer-overflow]')
  }), 'Only a new click sends the edited text and original files, once, with a fresh digest')

  if (events) {
    // The same captured IDs are used in mock IPC receipts. Pass the actual
    // engine result objects through the live store event handler unchanged.
    report.eventFileSha256 = createHash('sha256').update(events).digest('hex')
    report.engineReplay = []
    let next = 0
    for (const [name, event] of Object.entries(JSON.parse(events))) {
      const detail = event.contextOverflow
      const id = detail ? 'ghijklmnop'[next++] : 'a'
      const draft = '  Recheck the original task and two attachments · ' + name + '  '
      await enter(id, draft, false, 'en', detail?.messageId)
      const count = await page.evaluate(event => {
        const count = sample.sends.length
        sample.emit(event)
        sample.meta({ status: 'error' })
        return count
      }, event)
      await settle()
      const view = await page.evaluate(draft => {
        const notice = document.querySelector('[data-composer-overflow]')
        const input = document.querySelector('.composer-input')
        return {
          source: notice?.dataset.composerOverflow ?? null, label: notice?.textContent,
          restored: input.value === draft, empty: input.value === '',
          files: document.querySelectorAll('.image-attachment-item, .document-attachment-item').length,
          sends: sample.sends.length, queues: sample.queues.length
        }
      }, draft)
      report.engineReplay.push({ name, ...view })
      check(view.sends === count && !view.queues, name + ' · replay does not enqueue or send')
      if (detail) {
        check(view.source === detail.source && view.restored && view.files === 2 &&
          view.label.includes(detail.used.toLocaleString('en') + ' / ' + detail.limit.toLocaleString('en')),
          name + ' · original engine result recovers draft and files with matching estimate')
        if (name === 'chat-summary' || name === 'anthropic-tool') await shot('engine-' + name)
      } else {
        check(!view.source && view.empty && !view.files, name + ' · uncorrelated remote error cannot restore an unverified draft')
        check(await page.$('[data-unverified-submission]') && !await page.$(action('append')),
          name + ' · remote recovery requires review')
        const newer = name === 'chat-remote' ? 'Newer draft stays here' : ''
        if (newer) await page.evaluate(text => sample.fill(text), newer)
        await page.focus(action('review'))
        await page.keyboard.press('Enter')
        await settle()
        check(await page.$eval('.composer-recovery-review', (el, text) => el.textContent.includes(text) &&
          el.textContent.includes('notes.md') && el.textContent.includes('screen.png'), draft),
          name + ' · candidate, text and original file names visible before append')
        await shot('review-' + name)
        await page.click(action('append'))
        await settle()
        check(await page.evaluate((text, count) => document.querySelector('.composer-input').value === text &&
          document.querySelectorAll('.image-attachment-item, .document-attachment-item').length === 2 &&
          !document.querySelector('[data-overflow-action=append]') && sample.sends.length === count && !sample.queues.length,
          newer ? newer + '\n\n' + draft : draft, count), name + ' · explicit restore preserves any newer draft, no resend')
        await page.click(action('dismiss'))
        await settle()
      }
    }
    check(next === 10 && report.engineReplay.length === 13, 'All ten local and three remote engine cases replayed')
  }
  for (const draft of ['earlier draft', 'later draft']) {
    await enter('q', draft)
    await page.evaluate(() => {
      sample.emit({ kind: 'turn-result', isError: true, subtype: 'error' })
      sample.meta({ status: 'idle' })
    })
    await settle()
    check(!await page.$(action('dismiss')) && !await page.$(action('append')), 'unreviewed draft cannot be silently discarded or appended')
  }
  const attempts = await page.evaluate(() => {
    sample.attach('image', 'q', { hash: 'f'.repeat(64) })
    sample.fill('current text')
    return sample.sends.length
  })
  await settle()
  await page.click(action('review'))
  await settle()
  check(await page.$eval(action('append'), b => b.disabled) && await page.$('[data-recovery-conflict]') &&
    await page.$eval('.composer-recovery-review', e => e.textContent.includes('later draft')),
    'same ID, different image hash blocks merge and leaves the latest candidate available')
  await page.click(action('dismiss'))
  await settle()
  check(!await page.$(action('append')) && !await page.$('.composer-recovery-review'), 'approval never transfers to the earlier candidate')
  await page.click(action('review'))
  await settle()
  check(await page.$eval('.composer-recovery-review', e => e.textContent.includes('earlier draft')) &&
    await page.evaluate(count => sample.sends.length === count && !sample.queues.length && document.querySelector('.composer-input').value === 'current text', attempts),
    'earlier draft remains inspectable without overwriting or dispatching anything')
  await page.evaluate(() => {
    sample.settings({ language: 'zh' })
    sample.switch('p')
    sample.meta({ status: 'idle' })
    sample.setItem = localStorage.setItem
    localStorage.setItem = function () { throw new DOMException('synthetic full storage', 'QuotaExceededError') }
    sample.fill('新稿仍应可取回')
  })
  await settle()
  check(await page.$(action('save')) && await page.$eval('.composer-overflow', el => el.textContent.includes('本地草稿写入失败')),
    'Quota failure is visible and offers a separate text copy')
  await page.evaluate(() => sample.switch('a'))
  await settle()
  await page.evaluate(() => { sample.switch('p'); localStorage.setItem = sample.setItem })
  await settle()
  check(await page.$eval('.composer-input', el => el.value === '新稿仍应可取回'), 'Quota failure keeps the exact new text across navigation')
  await page.evaluate(() => {
    sample.settings({ language: 'zh' })
    sample.switch('b')
    sample.meta({ status: 'running' })
  })
  await settle()
  check(await page.$eval('.composer-send', button => button.textContent === '仅保存'),
    'A delayed status update cannot arm a restored tool draft as an automatic follow-up')
  await page.click('.composer-send')
  await settle()
  check(await page.evaluate(() => sample.queues.length === 1 && sample.queues[0].options.followUpBehavior === 'manual' &&
    sample.queues[0].payload.images.length === 1 && sample.queues[0].payload.documents.length === 1),
    'An explicit save is local-only and preserves both files')
}, [unusedWorkers])
