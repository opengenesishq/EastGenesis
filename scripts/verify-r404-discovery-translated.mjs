// Independent counterexamples beyond the archived static query cases. Mount
// both virtual and ordinary lists, using only synthetic renderer state.
export async function translated({ page, report, settle, shot, check }) {
  report.scope = 'Conversation find, localized notices and inline visualization controls. No external clipboard or task.'
  report.samples = []
  const input = '.conversation-find input'
  const controls = async selector => {
    const root = await page.$(selector)
    const tree = await page.accessibility.snapshot({ root, interestingOnly: false })
    await root.dispose()
    const names = []
    const walk = item => {
      if (item?.name && ['slider', 'button', 'combobox', 'textbox'].includes(item.role)) names.push([item.role, item.name])
      item?.children?.forEach(walk)
    }
    walk(tree)
    return names
  }
  const stable = async () => { await settle(); await settle(); await settle() }
  const configure = async patch => { await page.evaluate(p => window.example.configure(p), patch); await stable() }
  const control = async (key, alt = false) => {
    await page.keyboard.down('Control')
    if (alt) await page.keyboard.down('Alt')
    await page.keyboard.press(key)
    if (alt) await page.keyboard.up('Alt')
    await page.keyboard.up('Control')
  }
  const read = () => page.evaluate(() => {
    const q = selector => document.querySelector(selector)
    const hit = [...(CSS.highlights.get('eg-conversation-hit') || [])][0]
    const region = q('.chat-scroll').getBoundingClientRect()
    const block = hit?.startContainer.parentElement.closest('pre')
    const rect = hit?.getClientRects()[0]
    const inView = box => !!rect && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1
    return { query: q('.conversation-find input')?.value, label: q('.conversation-find input')?.ariaLabel,
      count: q('.conversation-find-count')?.textContent, mark: q('.conversation-find-excerpt mark')?.textContent,
      selected: q('.chat-find-selected')?.dataset.chatMessageId, notice: q('.chat-find-selected .notice')?.textContent,
      source: q('.conversation-find-source')?.textContent, hit: hit?.toString(), inView: inView(region) && (!block || inView(block.getBoundingClientRect())),
      expanded: block?.closest('details')?.open, scroll: block?.scrollTop,
      privateOpen: !!q('.thinking-block[open]'), focused: document.activeElement.matches('.conversation-find input') }
  })
  const empty = f => f.count?.startsWith('0 / 0 ') && !f.hit && !f.mark && !f.selected && !f.source
  const found = (f, id, text) => f.count?.startsWith('1 / 1 ') && f.selected === id && f.hit === text &&
    f.inView && f.mark === text && !f.source && !f.privateOpen
  for (const cfg of [
    { lang: 'en', width: 360, height: 680, size: 244, task: false, theme: 'dark', density: 'compact', scale: 1 },
    { lang: 'zh', width: 720, height: 770, size: 100, task: true, theme: 'light', density: 'comfortable', scale: 1.25 }
  ]) {
    const zh = cfg.lang === 'zh'
    const sample = { ...cfg, checks: [], frames: [] }
    const note = (name, ok, detail) => sample.checks.push({ name, ok: !!ok, detail })
    const frame = async stage => { await stable(); const f = await read(); sample.frames.push({ stage, ...f }); return f }
    const query = async q => {
      await page.focus(input)
      await control('a')
      await page.keyboard.sendCharacter(q)
      return frame(q)
    }
    const change = async mode => { await page.evaluate(m => window.example.dynamic(m), mode); return frame(mode) }
    report.samples.push(sample)
    await page.setViewport({ width: cfg.width, height: cfg.height })
    await page.evaluate(c => { localStorage.clear(); sessionStorage.clear(); window.mount({ ...c, translated: true }) }, cfg)
    await page.waitForSelector('.chat-scroll .markdown', { visible: true })
    await stable()
    await page.focus('.composer-input')
    await control('f')
    await page.waitForSelector(input, { visible: true })
    const opened = await frame('open')
    note('localized search field and initial focus', opened.focused && opened.label === (zh ? '查找消息正文' : 'Find in message text'))
    const chinese = '已压缩会话摘要', english = 'Conversation history compressed.'
    const visible = zh ? chinese : english, hidden = zh ? english : chinese
    const initial = await query(visible)
    note('visible localized notice is found', found(initial, 'm57', visible) && initial.notice === visible)
    note('hidden translation excluded', empty(await query(hidden)))
    await configure({ language: zh ? 'en' : 'zh' })
    const switched = await frame('changed-language')
    note('current query refreshed on language change', found(switched, 'm57', hidden) && switched.notice === hidden)
    await configure({ language: cfg.lang })
    note('stale translation removed after return', empty(await frame('restored-language')))
    note('untranslated notice falls back to its text', found(await query('FallbackMessage'), 'm63', 'FallbackMessage'))
    note('private reasoning excluded', empty(await query('secretInternalText')))
    const source = await query('DynamicHit')
    const sourceLabel = zh ? '仅匹配 Markdown 源码第 1 行' : 'Markdown source only · line 1'
    note('source-only starts on correct line', source.selected === 'm58' && source.source === sourceLabel && !source.hit)
    note('source becomes visible for same row and query', found(await change('visible'), 'm58', 'DynamicHit'))
    note('character-only edit keeps exact highlight', found(await change('revision'), 'm58', 'DynamicHit'))
    const folded = await change('folded')
    note('replacement detail expanded and scrolled to text', found(folded, 'm58', 'DynamicHit') && folded.expanded && folded.scroll > 0)
    const restored = await change('source')
    note('restored source has no stale highlight', restored.selected === 'm58' && restored.source === sourceLabel && !restored.hit)
    await change('visible')
    const fresh = await query('Visible DynamicHit')
    note('ordinary query after replacement', found(fresh, 'm58', 'Visible DynamicHit'))
    await query('DynamicHit')
    const disappearing = await change('source')
    note('visible becomes source for same row and query', disappearing.selected === 'm58' && disappearing.source === sourceLabel && !disappearing.hit)
    // Release the find anchor through the same wheel event a user would use.
    const area = await page.$eval('.chat-scroll', el => {
      const r = el.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    await page.mouse.move(area.x, area.y)
    await page.mouse.wheel({ deltaY: -70000 })
    await stable()
    const atStart = () => page.$eval('.chat-scroll', el => el.scrollTop <= 1 && !!el.querySelector('[data-chat-message-id=m0]'))
    note('manual scroll releases search anchor', await atStart())
    await change('visible')
    note('offscreen replacement does not move reader', await atStart())
    note('return to changed hit', found(await query('dynamichit'), 'm58', 'DynamicHit'))
    const original = await query('innerCodeToken')
    note('public spec found inside its disclosure', found(original, 'm35', 'innerCodeToken') && original.expanded)
    const viz = '.chat-find-selected .inline-viz'
    const texts = await page.$eval(viz, el => ({
      summary: el.querySelector('summary')?.textContent, reset: el.querySelector('header button')?.textContent,
      input: el.querySelector('textarea')?.ariaLabel, placeholder: el.querySelector('textarea')?.placeholder,
      button: el.querySelector('.inline-viz-revise button')?.textContent,
      slider: el.querySelector('input[type=range]')?.ariaLabel, value: el.querySelector('input[type=range]')?.value
    }))
    note('localized specification and reset controls', texts.summary === (zh ? '查看可视化规格' : 'View visualization specification') &&
      texts.reset === (zh ? '重置参数' : 'Reset parameters'), texts)
    note('revision name, placeholder and visible action', texts.input === (zh ? '修改可视化的要求' : 'Requested visualization changes') &&
      texts.placeholder?.includes(zh ? '同比' : 'year-over-year') && texts.button === (zh ? '加入修改草稿' : 'Add changes to draft'))
    note('original slider label and value', texts.slider === 'Hours' && texts.value === '5')
    const calcNames = await controls(viz)
    note('browser exposes slider, draft field and matching button names', [['slider', texts.slider], ['textbox', texts.input],
      ['button', texts.reset], ['button', texts.button]].every(([role, name]) => calcNames.some(([r, n]) => r === role && n === name)), calcNames)
    await page.focus(viz + ' input[type=range]')
    await page.keyboard.press('ArrowRight')
    await settle()
    note('native slider keyboard input', await page.$eval(viz + ' input[type=range]', el => el.value === '6'))
    await page.click(viz + ' header button')
    await settle()
    note('reset control restores parameters', await page.$eval(viz + ' input[type=range]', el => el.value === '5'))
    const specText = await page.$eval(viz + ' pre', el => el.textContent)
    await page.focus(viz + ' textarea')
    await page.keyboard.sendCharacter('Preserve Example')
    await page.click(viz + ' .inline-viz-revise button')
    await stable()
    const draft = await page.$eval('.composer-input', el => el.value)
    note('localized review draft only', draft.includes(zh ? '请修改当前任务中的可视化' : 'Update the visualization') &&
      draft.includes('Preserve Example') && draft.includes('m35') && draft.includes(specText), draft.slice(0, 90))
    const status = await page.$eval(viz, el => el.querySelector('[role=status]')?.textContent)
    note('localized review status', status?.includes(zh ? '请确认后发送' : 'Review it before sending'), status)
    await configure({ language: zh ? 'en' : 'zh' })
    note('review status switches language without rewriting draft', await page.$eval(viz,
      (el, other, text) => el.querySelector('[role=status]')?.textContent.includes(other) &&
        document.querySelector('.composer-input').value === text, zh ? 'Review it before sending' : '请确认后发送', draft))
    await configure({ language: cfg.lang })
    await shot(cfg.lang + '-draft')
    const invalid = await query('InvalidMap')
    note('invalid spec still searchable', found(invalid, 'm61', 'InvalidMap') && invalid.expanded)
    const invalidLabels = await page.$eval('.chat-find-selected .inline-viz-invalid', el => ({
      summary: el.querySelector('summary').textContent, status: el.querySelector('[role=status]').textContent }))
    note('localized invalid disclosure', invalidLabels.summary === (zh ? '可视化规格尚不完整' : 'Invalid visualization specification'), invalidLabels)
    note('translated diagnostic retains reason', invalidLabels.status.includes(zh ? '地图坐标超出范围' : 'coordinates are out of range'))
    for (const [name, local, translated] of [
      ['UnknownSymbol', '未知变量：missingRate', 'Unknown variable missingRate'],
      ['TooManySeries', '可视化列表最多允许 8 项。', 'A visualization list can contain at most 8 items.'],
      ['UnknownFunction', '不支持函数：unlisted', 'Unsupported function unlisted'],
      ['NonFinite', '当前参数无法得到有限结果，请调整参数。', 'Adjust the parameters to produce a finite result.']
    ]) {
      const selected = await query(name)
      const diagnostic = await page.$eval('.chat-find-selected [role=status]', el => el.textContent)
      note('diagnostic preserves detail for ' + name, selected.hit === name && diagnostic === (zh ? local : translated), diagnostic)
    }
    const map = await query('PointMap')
    note('map can be found', found(map, 'm59', 'PointMap'))
    const mapLabels = await page.$eval(viz, el => ({
      name: el.querySelector('svg')?.ariaLabel, chooser: el.querySelector('select')?.ariaLabel,
      option: el.querySelector('option')?.textContent, note: el.querySelector('.inline-viz-note')?.textContent }))
    note('map, coordinate legend and selector named', mapLabels.name === (zh ? '经纬度位置示意图' : 'Coordinate map') &&
      mapLabels.chooser === (zh ? '选择地点' : 'Choose a location') && mapLabels.option === mapLabels.chooser &&
      mapLabels.note?.includes(zh ? '不含地形底图' : 'without a basemap'), mapLabels)
    const mapNames = await controls(viz)
    note('browser exposes named selector and keyboard marker', mapNames.some(([role, name]) => role === 'combobox' && name === mapLabels.chooser) &&
      mapNames.some(([role, name]) => role === 'button' && name.includes('Example') && name.includes(zh ? '纬度 24' : 'Latitude 24')), mapNames)
    // Puppeteer's ElementHandle.focus rejects SVGElement even with tabindex=0.
    await page.$eval(viz + ' svg [role=button]', el => {
      el.focus()
      if (el !== document.activeElement || el.tabIndex !== 0) throw Error('Map marker is not keyboard focusable')
    })
    await page.keyboard.press('Enter')
    await settle()
    const coords = await page.$eval(viz, el => el.querySelector('output')?.textContent)
    note('keyboard-selected coordinate names', coords?.includes('Example') && coords.includes(zh ? '纬度 24' : 'Latitude 24') &&
      coords.includes(zh ? '经度 59' : 'Longitude 59'), coords)
    note('chart can be found', found(await query('PointChart'), 'm60', 'PointChart'))
    const chartLabels = await page.$eval(viz, el => [el.querySelector('summary').textContent, el.querySelector('th').textContent])
    note('chart data and series labels', chartLabels[0] === (zh ? '查看数据' : 'View data') && chartLabels[1] === (zh ? '序列' : 'Series'), chartLabels)
    await page.click(viz + ' .inline-viz-legend button')
    await settle()
    note('chart empty state', await page.$eval(viz, (el, part) => el.textContent.includes(part), zh ? '选择至少一组数据' : 'Select at least one series'))
    await page.focus(input)
    await page.keyboard.press('Escape')
    await stable()
    note('Escape restores composer with staged draft', await page.$eval('.composer-input', (el, text) => el === document.activeElement && el.value === text, draft))
    await configure({ desktopShortcuts: { findConversation: 'Control+Alt+9' } })
    await control('f')
    await settle()
    note('old shortcut disabled after live rebind', !(await page.$(input)))
    await control('9', true)
    await stable()
    note('new shortcut reaches find', await page.evaluate(s => document.activeElement.matches(s), input))
    await page.keyboard.press('Escape')
    await settle()
    note('Escape clears overlay and highlight', await page.evaluate(() => !document.querySelector('.conversation-find') &&
      !CSS.highlights.has('eg-conversation-hit') && document.activeElement.matches('.composer-input')))
    note('no model, clipboard or system actions', await page.evaluate(() => !window.forbidden.length && !window.copies.length))
  }
  for (const sample of report.samples) for (const item of sample.checks) check(item.ok, sample.lang + ' ' + item.name)
}
