import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import puppeteer from 'puppeteer-core'
import { closeRendererFixture } from './fixtures/desktop-renderer-lifecycle.mjs'
import { memoryBridge } from './verify-r404-plan-bridge.mjs'
import { exercise } from './verify-r404-plan-scenarios.mjs'
import { reviewStates } from './verify-r404-plan-review.mjs'

const shell = realpathSync(process.env.EG_CHROME || '')
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
const out = process.argv[2]
assert.equal(out, join(dirname(process.env.HOME), 'evidence'))
const baseline = process.argv[3] === '--baseline' ? '35bf3d6bed863d156edeca05fb42afaf7f6540ac' : null
const bridge = memoryBridge()
const report = { requests: [], problems: [], blocked: bridge.blocked, checks: [], cases: [], baseline, overrides: [] }
const bundle = await build({
  entryPoints: ['scripts/verify-r404-plan.jsx'], write: false, bundle: true, platform: 'browser', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, outfile: 'fixture.js', metafile: true,
  loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl', '.ttf': 'dataurl', '.woff2': 'dataurl' },
  plugins: [{
    name: 'local-plan-test',
    setup(build) {
      build.onLoad({ filter: /\.js$/ }, args => args.suffix === '?url&no-inline'
        ? { contents: readFileSync(args.path), loader: 'dataurl' } : undefined)
      if (baseline) build.onLoad({ filter: /[\\/]experience[\\/](TaskPlanWorkbench|TaskRequirementSummary|replan-after-revision)\.tsx?$/ }, args => {
        const file = relative(process.cwd(), args.path).replaceAll('\\', '/')
        report.overrides.push(file)
        return { loader: 'tsx', contents: execFileSync('git', ['show', baseline + ':' + file], { windowsHide: true }) }
      })
    }
  }]
})
assert.ok(!Object.keys(bundle.metafile.inputs).some(f => f.startsWith('src/main/')))
if (baseline) assert.equal(report.overrides.length, 3)
const html = join(process.env.TEMP, 'plan.html')
writeFileSync(html, '<!doctype html><meta charset="utf-8"><div id="root" class="modern-workbench"></div>', { flag: 'wx' })
const url = pathToFileURL(html).href
const browser = await puppeteer.launch({ executablePath: shell, headless: true, pipe: true, userDataDir: join(process.env.TEMP, 'profile'),
  args: ['--disable-gpu', '--disable-breakpad', '--disable-background-networking', '--disable-default-apps', '--disable-sync',
    '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const pages = []
try {
  report.browser = await browser.version()
  for (const pane of [0, 1]) {
    const page = await browser.newPage()
    pages.push(page)
    page.setDefaultTimeout(5000)
    await page.setOfflineMode(true)
    await page.setRequestInterception(true)
    page.on('request', r => {
      if (r.url() === url || /^(data|about|blob):/.test(r.url())) void r.continue()
      else { report.requests.push(r.resourceType()); void r.abort() }
    })
    page.on('pageerror', error => report.problems.push(error.stack?.slice(0, 350) || error.message))
    page.on('console', msg => { if (['error', 'warning'].includes(msg.type())) report.problems.push(msg.text().slice(0, 350)) })
    await page.exposeFunction('planBridge', (method, args) => bridge.call(pane, method, args))
    await page.setViewport({ width: 1140, height: 780 })
    await page.goto(url)
    await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css')).text })
    await page.addStyleTag({ content: '#root{display:grid;grid-template-columns:600px 540px;height:100vh;overflow:hidden}' })
    await page.addScriptTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.js')).text })
  }
  await exercise({ pages, bridge, report, out })
  if (!baseline) await reviewStates(pages, bridge, report)
  assert.deepEqual([report.problems, report.requests, report.blocked], [[], [], []])
  const failed = report.checks.filter(c => !c.ok).map(c => c.label)
  report.results = { total: report.checks.length, passed: report.checks.length - failed.length, cases: report.cases.length }
  assert.deepEqual(failed, [])
} catch (error) {
  report.failure = String(error)
  report.lastCalls = bridge.calls.slice(-15)
  report.last = []
  for (const page of pages) report.last.push(await page.evaluate(() => window.plan?.state()).catch(() => undefined))
  throw error
} finally {
  const left = Math.max(1, Number(process.env.EG_RENDERER_DEADLINE_MS) - Date.now() - 5000)
  report.shutdown = await closeRendererFixture(browser, undefined, shell, left)
  writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
}
