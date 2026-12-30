'use strict'
const assert = require('node:assert/strict')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } = require('node:fs')
const { resolve, join, relative, basename } = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const puppeteer = require('puppeteer-core')

async function main() {
  const root = resolve(__dirname, '../..')
  const pageUrl = pathToFileURL(join(root, 'docs/r404/board.html'))
  const html = readFileSync(pageUrl, 'utf8')
  const urls = [...html.matchAll(/href="([^"]+)"/g)].map(m => new URL(m[1], pageUrl))
  for (const url of urls) {
    assert.equal(url.protocol, 'file:')
    const dest = fileURLToPath(url)
    assert(!relative(root, dest).startsWith('..') && existsSync(dest), 'Broken link ' + url.pathname)
  }
  const folder = join(root, 'test-results', 'r403-board')
  mkdirSync(folder, { recursive: true })
  const output = mkdtempSync(join(folder, 'run-'))
  assert(process.env.EG_CHROME, 'Supply a path to a local headless browser via EG_CHROME')
  const shell = realpathSync(process.env.EG_CHROME)
  assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
  const browser = await puppeteer.launch({ executablePath: shell, headless: true, pipe: true,
    args: ['--disable-gpu', '--disable-background-networking', '--disable-default-apps', '--disable-sync',
      '--no-first-run', '--disable-breakpad', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  try {
    const page = await browser.newPage()
    const faults = []
    page.on('pageerror', err => faults.push(err.message))
    page.on('console', msg => { if (msg.type() === 'error') faults.push(msg.text()) })
    await page.setOfflineMode(true)
    await page.setRequestInterception(true)
    page.on('request', req => { faults.push(req.resourceType()); void req.abort() })
    await page.setContent(html)
    const count = () => page.$$eval('article:not([hidden])', rows => rows.length)
    assert.equal(await count(), 43)
    const ids = await page.$$eval('article', rows => rows.map(row => row.id))
    assert.equal(new Set(ids).size, 43)
    for (const url of urls) if (url.hash && url.hash !== '#top') assert(ids.includes(url.hash.slice(1)))
    for (const width of [1280, 768, 360, 320]) {
      await page.setViewport({ width, height: 840 })
      await page.screenshot({ path: join(output, 'board-' + width + '.png') })
      for (const expanded of [true, false]) {
        await page.$eval('#all', button => button.click())
        assert.equal(await page.$$eval('details[open]', items => items.length), expanded ? 43 : 0)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow ' + width)
      }
    }
    for (const [scope, n] of [['本期', 35], ['后续', 4], ['待定', 4]]) {
      await page.select('#scope', scope)
      assert.equal(await count(), n)
    }
    await page.$eval('form', form => form.reset())
    await page.select('#grade', '发布阻断')
    assert.deepEqual(await page.$$eval('article:not([hidden])', items => items.map(r => r.id)), ['REL-02', 'QA-02', 'E2E-05'])
    await page.evaluate(() => { location.hash = 'PACK-02' })
    await page.waitForSelector('#PACK-02:not([hidden]) details[open]', { timeout: 2000 })
    assert.equal(await count(), 43)
    await page.$eval('#q', q => { q.value = '父任务再发'; q.dispatchEvent(new Event('input', { bubbles: true })) })
    assert.equal(await count(), 1)
    assert.equal(await page.$eval('article:not([hidden])', row => row.id), 'GOAL-02')
    await page.$eval('#q', q => q.form.reset())
    const tested = await page.$$eval('article .records', nodes => nodes.length)
    assert(tested > 0 && tested < 43)
    await page.select('#progress', '有专项记录')
    assert.equal(await count(), tested)
    assert.equal(await page.$$eval('article:not([hidden]) .records a', links => links.every(a => a.getAttribute('href').endsWith('.md'))), true)
    await page.select('#progress', '待专项复验')
    assert.equal(await count(), 43 - tested)
    assert.equal(await page.$$eval('article:not([hidden]) .records', nodes => nodes.length), 0)
    await page.evaluate(() => { location.hash = 'NEXT-01' })
    await page.waitForSelector('#NEXT-01:not([hidden]) details[open]', { timeout: 2000 })
    assert.equal(await count(), 43)
    assert.deepEqual(faults, [])
    console.log('PASS 43 rows, ' + urls.length + ' links, 4 widths, filters and deep link, offline.', relative(root, output))
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
