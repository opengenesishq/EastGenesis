// Run with node scripts/desktop-settings-controls-required.mjs [evidence-directory].
// Exercise the real renderer controls in a native form, without Electron or IPC.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'

const evidence = process.argv[2]
const fixture = `
  import { createRef } from 'react'
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/styles.css'
  import { EGButton, EGCheck, EGInput, EGRadio, EGSelect } from './src/renderer/src/design-system'
  import './src/renderer/src/components/settings/desktop-settings.css'
  import './src/renderer/src/components/settings/settings-layout.css'

  const refs = window.refs = Object.fromEntries(
    ['title', 'enabled', 'view', 'plan', 'mode', 'save', 'cancel'].map(id => [id, createRef()])
  )
  const log = window.log = { changes: [], numbers: [], submissions: [], cancels: 0 }
  const changed = event => {
    const node = event.currentTarget
    log.changes.push([event.type, node === event.target, node.id, node.value, node.checked ?? null])
  }
  const save = event => {
    event.preventDefault()
    log.submissions.push({
      submitter: event.nativeEvent.submitter.id,
      fields: Object.fromEntries(new FormData(event.currentTarget))
    })
  }
  createRoot(document.getElementById('root')).render(
    <form id="preferences" className="settings-pane" onSubmit={save}>
      <label htmlFor="title">名称</label>
      <EGInput bare required ref={refs.title} id="title" name="title" className="input" onChange={changed} />
      <label><EGCheck bare ref={refs.enabled} id="enabled" name="enabled" value="yes"
        className="existing" onChange={changed} /><span id="toggle-label">启用</span></label>
      <fieldset>
        <legend>任务权限</legend>
        <label><EGRadio bare ref={refs.view} id="view" name="scope" value="view" defaultChecked onChange={changed} />查看</label>
        <label><EGRadio bare ref={refs.plan} id="plan" name="scope" value="plan" className="existing" onChange={changed} />计划</label>
      </fieldset>
      <label htmlFor="mode">发送方式</label>
      <EGSelect native selectRef={refs.mode} className="select" id="mode" name="mode" defaultValue="enter" onChange={changed}>
        <optgroup label="可用快捷键">
          <option value="enter">Enter</option>
          <option value="reserved" disabled>已占用</option>
          <option value="ctrl">Ctrl + Enter</option>
        </optgroup>
      </EGSelect>
      <label htmlFor="scale">缩放</label>
      <EGSelect<number> id="scale" name="scale" defaultValue={1} options={[{value: 1, label: '100%'}, {value: 1.2, label: '120%'}]}
        onChange={value => log.numbers.push([value, typeof value])} />
      <EGButton id="cancel" ref={refs.cancel} onClick={() => log.cancels++}>取消</EGButton>
      <EGButton id="save" ref={refs.save} type="submit" variant="primary">保存</EGButton>
    </form>
  )
`
const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'tsx' },
  bundle: true, jsx: 'automatic', platform: 'browser', outfile: 'preferences.js', write: false,
  define: { 'process.env.NODE_ENV': '"development"' }
})
const browser = await puppeteer.launch({
  ...(process.env.EG_CHROME ? { executablePath: process.env.EG_CHROME } : { channel: 'chrome' }),
  headless: true, args: ['--disable-background-networking', '--disable-sync', '--no-first-run']
})
const report = { passed: false, errors: [] }
try {
  report.browser = await browser.version()
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  await page.setOfflineMode(true)
  page.on('pageerror', error => report.errors.push(error.message))
  page.on('console', message => {
    if (['error', 'warning', 'warn'].includes(message.type())) report.errors.push(message.text())
  })
  await page.setContent('<!doctype html><html lang="zh-CN" data-theme="light"><body><div id="root" class="desktop-settings"></div></body></html>')
  await page.addStyleTag({ content: outputFiles.find(file => file.path.endsWith('.css')).text })
  await page.addScriptTag({ content: outputFiles.find(file => file.path.endsWith('.js')).text })
  await page.waitForSelector('#preferences #save')
  report.structure = await page.evaluate(() => {
    const form = document.getElementById('preferences')
    const q = selector => form.querySelector(selector)
    return {
      refs: Object.entries(window.refs).every(([id, ref]) => ref.current === q('#' + id) && ref.current?.form === form),
      labels: !q('label label') && [...form.querySelectorAll('input, select')].every(el =>
        el.labels.length === 1 && el.labels[0].control === el),
      bare: !!q('label[for=title] + input#title.input.eg-input-native:required') &&
        !!q('label > input#enabled.existing.eg-check-native[type=checkbox]') &&
        !!q('fieldset > legend + label > input#view[type=radio]') &&
        !!q('fieldset > label > input#plan.existing.eg-radio-native[type=radio]'),
      nativeSelect: !!q('label[for=mode] + select#mode.select.eg-select-native > optgroup > option[value=reserved]:disabled'),
      buttons: [q('#cancel').type, q('#save').type]
    }
  })
  assert.deepEqual(report.structure, {
    refs: true, labels: true, bare: true, nativeSelect: true, buttons: ['button', 'submit']
  })
  await page.click('label[for=title]')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'title')
  await page.keyboard.type('A')
  await page.click('#toggle-label')
  await page.focus('#view')
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(await page.$$eval('#enabled, #view, #plan', fields => fields.map(el => el.checked)), [true, false, true])
  // Native keyboard navigation must skip the disabled option.
  await page.focus('#mode')
  await page.keyboard.press('ArrowDown')
  await page.select('#scale', '1.2')
  const snapshot = () => page.evaluate(() => window.log)
  report.controls = await snapshot()
  assert.deepEqual(report.controls.changes, [
    ['change', true, 'title', 'A', false],
    ['change', true, 'enabled', 'yes', true],
    ['change', true, 'plan', 'plan', true],
    ['change', true, 'mode', 'ctrl', null]
  ])
  assert.deepEqual(report.controls.numbers, [[1.2, 'number']])
  await page.click('#cancel')
  report.cancel = await snapshot()
  assert.equal(report.cancel.cancels, 1)
  assert.deepEqual(report.cancel.submissions, [])
  const expected = { submitter: 'save', fields: { title: 'A', enabled: 'yes', scope: 'plan', mode: 'ctrl', scale: '1.2' } }
  await page.focus('#title')
  await page.keyboard.press('Enter')
  report.enter = (await snapshot()).submissions
  assert.deepEqual(report.enter, [expected])
  await page.click('#save')
  report.click = (await snapshot()).submissions
  assert.deepEqual(report.click, [expected, expected])
  assert.deepEqual(report.errors, [])
  report.passed = true
  console.log('PASS native settings form, refs, labels, disabled options, typed changes, keyboard and submit counts')
} finally {
  await browser.close()
  if (evidence) {
    mkdirSync(evidence, { recursive: true })
    writeFileSync(join(evidence, 'desktop-settings-controls.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  }
}
