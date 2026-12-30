// Run with Node and a local Chrome executable (EG_CHROME). Only synthetic UI events are recorded.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'

const bundle = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd(),
    contents: `
      import { StrictMode } from 'react'
      import { flushSync } from 'react-dom'
      import { createRoot } from 'react-dom/client'
      import { EGApproval, EGModal } from './src/renderer/src/design-system/components/Agent'
      import { EGButton } from './src/renderer/src/design-system/components/Button'
      import { createEGApprovalRequests } from './src/renderer/src/design-system/components/approval-requests'

      const root = createRoot(document.getElementById('root'))
      const requests = createEGApprovalRequests()
      const hits = window.hits = []
      const modes = {
        disabled: {disabled:true}, loading: {loading:true}, boolean: {'aria-disabled':true},
        text: {'aria-disabled':'true'}, enabled: {'aria-disabled':false}, enabledText: {'aria-disabled':'false'}
      }
      window.settle = (...args) => flushSync(() => requests.settle(...args))
      window.confirmPending = (...args) => flushSync(() => requests.confirmPending(...args))
      window.draw = (sessionId, requestId, status = 'pending', readOnly = false, modal = false) => {
        const record = id => hits.push([sessionId,requestId,id])
        const props = {
          sessionId, requestId, requests, status, readOnly,
          toolName: '同名演示', objects: [{label:'对象', value:'同一条展示文本'}],
          onDiff: () => record('diff'),
          decisions: [
            {id:'view-diff', label:'重复入口', onClick:() => record('duplicate')},
            {id:'verify', label:'核对', onClick:() => record('verify')},
            {id:'allow-now', label:'允许', onClick:() => {
              record('allow')
              // 同一事件内，另一张卡片尝试对同一请求作出竞争决定。
              document.querySelector('#mirror .eg-approval__actions button:last-child')?.click()
            }},
            {id:'reject', label:'拒绝', submit:false, onClick:() => record('reject')}
          ]
        }
        flushSync(() => root.render(<StrictMode>
          {sessionId !== null && <><EGApproval id="card" {...props}/><EGApproval id="mirror" {...props}/></>}
          <EGModal open={modal} title="核对说明" onClose={() => window.draw(sessionId,requestId,status,readOnly)} />
          <section>
            <input id="safe" />
            {Object.entries(modes).map(([name, props]) =>
              <EGButton id={name} key={name} {...props} onClick={() => hits.push(name)}>{name}</EGButton>)}
          </section>
        </StrictMode>))
      }
      window.draw('s', 'A')
    `
  },
  platform: 'browser', bundle: true, write: false, jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' }
})
const browser = await puppeteer.launch({
  executablePath: process.env.EG_CHROME || ({
    win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    linux: '/usr/bin/google-chrome'
  })[process.platform],
  headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--no-first-run']
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', event => { if (event.type() === 'error') errors.push(event.text()) })
  await page.setOfflineMode(true)
  await page.setContent('<!DOCTYPE html><meta charset="utf-8"><div id="root"></div>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const draw = (...args) => page.evaluate(args => window.draw(...args), args)
  const settle = (...args) => page.evaluate(args => window.settle(...args), args)
  const hits = () => page.evaluate(() => window.hits)
  const enabled = (id = 'card') => page.$$eval('#' + id + ' button:enabled', buttons => buttons.map(b => b.innerText))
  const onlyInspect = ['查看差异', '核对']
  const allActions = [...onlyInspect, '允许', '拒绝']
  const click = (i) => page.click('#card button:nth-child(' + i + ')')
  const focused = selector => page.$eval(selector, el => el === document.activeElement)
  const checkStatusFocus = async (id, expected) => {
    assert.deepEqual(await page.$eval('#' + id + ' [role="status"]', el =>
      [el === document.activeElement, el.tabIndex, el.textContent]), [true, -1, expected])
  }
  assert.deepEqual(await enabled(), allActions)
  await click(1)
  await click(2)
  assert.ok(await focused('#card button:nth-child(2)'))
  assert.deepEqual(await enabled(), allActions)
  await click(3)
  await checkStatusFocus('card', '等待确认')
  assert.deepEqual(await enabled('mirror'), onlyInspect)
  await draw('s', 'B')
  assert.deepEqual(await enabled(), allActions)
  await draw('s', 'A')
  assert.deepEqual(await enabled(), onlyInspect)
  await draw(null)
  await draw('s', 'A')
  await delay(550)
  await click(4)
  assert.deepEqual(await enabled(), onlyInspect)
  assert.deepEqual(await hits(), [['s','A','diff'], ['s','A','verify'], ['s','A','allow']])

  await draw('s', 'B')
  await page.focus('#card button:nth-child(4)')
  await settle('s', 'A', 'approved')
  assert.ok(await focused('#card button:nth-child(4)'))
  assert.deepEqual(await enabled(), allActions)
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.deepEqual((await hits()).slice(3), [['s','B','reject']])
  await checkStatusFocus('card', '等待确认')
  await draw('s', 'A')
  await page.evaluate(() => window.confirmPending('s', 'A'))
  assert.deepEqual(await enabled(), onlyInspect)
  await draw('other', 'A')
  assert.deepEqual(await enabled(), allActions)
  await draw('s', 'B', 'failed')
  assert.deepEqual(await enabled(), onlyInspect)
  await click(2)
  assert.deepEqual(await enabled(), onlyInspect)
  await draw('s', 'B', 'pending')
  assert.deepEqual(await enabled(), allActions)
  assert.deepEqual((await hits()).slice(4), [['s','B','verify']])
  await click(3)
  assert.deepEqual((await hits()).slice(5), [['s','B','allow']])

  // 决定按钮被移除后，保留该卡片的焦点，Tab 可继续检查只读内容。
  await settle('s', 'B', 'approved')
  await checkStatusFocus('card', '已批准')
  await page.keyboard.press('Tab')
  assert.ok(await focused('#card button:first-child'))
  await draw('focus', 'C')
  await page.focus('#mirror button:nth-child(4)')
  await page.keyboard.press('Space')
  await checkStatusFocus('mirror', '等待确认')
  await page.focus('#safe')
  await settle('focus', 'C', 'rejected')
  assert.ok(await focused('#safe'))

  // 非焦点卡片的程序触发，以及后台请求结算，均不得抢占输入框或弹窗。
  await draw('focus', 'D')
  await page.focus('#safe')
  await page.$eval('#card button:nth-child(4)', button => button.click())
  assert.ok(await focused('#safe'))
  await draw('focus', 'D', 'pending', false, true)
  await page.waitForSelector('.eg-dialog__close:focus')
  await settle('focus', 'D', 'expired')
  assert.ok(await focused('.eg-dialog__close'))
  await page.keyboard.press('Escape')
  assert.ok(await focused('#safe'))
  assert.deepEqual((await hits()).slice(6), [['focus','C','reject'], ['focus','D','reject']])

  for (const args of [['s', ' '], [' ', 'C'], ['s'], ['s','C','pending',true],
    ...['approved','rejected','expired','failed'].map(state => ['s',state,state])]) {
    await draw(...args)
    assert.deepEqual(await enabled(), onlyInspect)
    assert.equal(await page.$$eval('#card button', items => items.length), 2)
  }
  for (const id of ['disabled','loading','boolean','text','enabled','enabledText']) {
    const active = id.startsWith('enabled')
    const selector = '#' + id
    await page.focus('#safe')
    await page.click(selector)
    await page.focus(selector)
    assert.equal(await page.$eval(selector, b => b === document.activeElement), active)
    assert.equal(await page.$eval(selector, b => b.getAttribute('aria-disabled')), String(!active))
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    assert.equal((await hits()).filter(x => x === id).length, active ? 3 : 0)
  }
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, browser: await browser.version(), scope: 'offline component callbacks', events: await hits() }))
} finally {
  await browser.close()
}
