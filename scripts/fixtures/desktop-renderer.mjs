import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { closeRendererFixture } from './desktop-renderer-lifecycle.mjs'

/** Bundle real renderer modules in-memory. Every example supplies its own
 * isolated data source. No Electron profile, saved configuration or network. */
export async function checkRenderer(fixture, run, plugins = []) {
  const name = basename(fixture, '.jsx')
  const output = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), name + '-'))
  mkdirSync(output, { recursive: true })
  assert.equal(readdirSync(output).length, 0, 'Use a fresh evidence folder')
  const report = { checks: [], errors: [], requests: [], passed: false }
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(fixture, import.meta.url))], write: false, metafile: true, plugins,
    bundle: true, platform: 'browser', jsx: 'automatic', outfile: name + '.js',
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.webp': 'dataurl', '.jpg': 'dataurl', '.woff2': 'dataurl', '.ttf': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{}' }
  })
  assert.ok(!Object.keys(bundle.metafile.inputs).some(path => path.startsWith('src/main/')))
  const browser = await puppeteer.launch({
    ...(process.env.EG_CHROME ? { executablePath: process.env.EG_CHROME } : { channel: 'chrome' }),
    headless: true, pipe: true, args: ['--disable-gpu', '--disable-breakpad',
      '--disable-background-networking', '--disable-default-apps', '--disable-sync',
      '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND']
  })
  let page
  let checksPassed = false
  try {
    report.browser = await browser.version()
    page = await browser.newPage()
    page.setDefaultTimeout(5000)
    await page.setOfflineMode(true)
    await page.setRequestInterception(true)
    page.on('request', request => {
      if (/^(about:|data:|blob:)/.test(request.url())) void request.continue()
      else { report.requests.push(request.resourceType()); void request.abort() }
    })
    page.on('pageerror', error => report.errors.push(error.message))
    page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) report.errors.push(msg.text().slice(0, 500)) })
    await page.setViewport({ width: 1320, height: 860 })
    await page.setContent('<!doctype html><html lang="zh-CN" data-theme="light"><body><div id="root"></div></body></html>')
    await page.evaluate(() => {
      for (const name of ['localStorage', 'sessionStorage']) {
        const data = new Map()
        Object.defineProperty(window, name, { value: {
          getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)),
          removeItem: key => data.delete(key), clear: () => data.clear()
        } })
      }
    })
    const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text
    const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    const settle = () => page.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        await new Promise(requestAnimationFrame)
        for (const animation of document.getAnimations()) if (animation.effect.getTiming().iterations !== Infinity) animation.finish()
      }
    })
    const check = (ok, label) => { report.checks.push({ label, ok: !!ok }); assert.ok(ok, label) }
    const shot = name => page.screenshot({ path: join(output, name + '.png') })
    try { await run({ page, settle, check, shot, report }) }
    catch (error) { await shot('failed').catch(() => {}); throw error }
    report.forbidden = await page.evaluate(() => window.forbidden)
    assert.deepEqual(report.forbidden, [])
    assert.deepEqual(report.errors, [])
    assert.deepEqual(report.requests, [])
    checksPassed = true
  } finally {
    // Startup, checks and shutdown share the runner's original 180 s deadline.
    // Reserve a short window for the exit receipt and a failed child's cleanup.
    const deadline = Number(process.env.EG_RENDERER_DEADLINE_MS)
    const remaining = Number.isFinite(deadline) ? Math.max(1, Math.min(175_000, deadline - Date.now() - 5000)) : undefined
    report.shutdown = await closeRendererFixture(browser, page, process.env.EG_CHROME, remaining)
    report.passed = checksPassed && report.shutdown.ok
    writeFileSync(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  }
  assert.ok(report.shutdown.ok, 'Fixture did not close normally: ' + JSON.stringify(report.shutdown))
  console.log(name, 'passed', report.checks.length, 'checks at', output)
}
