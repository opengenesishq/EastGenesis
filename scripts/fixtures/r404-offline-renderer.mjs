// Bundle the actual renderer entry from this checkout. The two tabs share an
// isolated file origin in one disposable shell. No installed-browser fallback.
import { build } from 'esbuild'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer-core'
import { closeRendererFixture } from './desktop-renderer-lifecycle.mjs'

export async function offlineRenderer({ entry, plugins = [], panes = 1, attach, timeout = 15000 }, exercise) {
  const executablePath = realpathSync(process.env.EG_CHROME || '')
  assert.match(basename(executablePath), /^chrome-headless-shell(?:\.exe)?$/i)
  const out = mkdtempSync(join(tmpdir(), 'east-render-'))
  const profile = join(out, 'profile')
  mkdirSync(profile)
  const bundle = await build({
    entryPoints: [entry], write: false, bundle: true, platform: 'browser', jsx: 'automatic', metafile: true,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, outfile: 'fixture.js',
    loader: { '.png': 'dataurl', '.svg': 'dataurl', '.jpg': 'dataurl', '.webp': 'dataurl',
      '.ttf': 'dataurl', '.woff': 'dataurl', '.woff2': 'dataurl' },
    plugins: [...plugins, {
      name: 'renderer-local-assets',
      setup(builder) {
        builder.onLoad({ filter: /\.js$/ }, args => args.suffix === '?url&no-inline'
          ? { contents: readFileSync(args.path), loader: 'dataurl' } : undefined)
      }
    }]
  })
  assert(!Object.keys(bundle.metafile.inputs).some(name => /^src[\\/]main[\\/]/.test(name)))
  const html = join(out, 'page.html')
  writeFileSync(html, '<!doctype html><meta charset="utf-8"><div class="modern-workbench" id="root"></div>', { flag: 'wx' })
  const url = pathToFileURL(html).href
  const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, userDataDir: profile,
    args: ['--disable-gpu', '--disable-breakpad', '--disable-background-networking', '--disable-default-apps',
      '--disable-sync', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] })
  const pages = [], requests = [], issues = []
  let shutdown
  try {
    for (let pane = 0; pane < panes; pane++) {
      const page = await browser.newPage()
      pages.push(page)
      page.setDefaultTimeout(timeout)
      await page.setOfflineMode(true)
      await page.setRequestInterception(true)
      page.on('request', request => {
        if (request.url() === url || /^(data|about|blob):/.test(request.url())) void request.continue()
        else { requests.push(request.resourceType()); void request.abort() }
      })
      page.on('pageerror', error => issues.push(error.message.slice(0, 250)))
      page.on('console', msg => { if (msg.type() === 'error') issues.push(msg.text().slice(0, 250)) })
      await page.setViewport({ width: 460, height: 730 })
      await attach?.(page, pane)
      await page.goto(url)
      const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))
      if (css) await page.addStyleTag({ content: css.text })
      await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text })
    }
    await exercise(pages)
    assert.deepEqual({ requests, issues }, { requests: [], issues: [] })
  } finally {
    shutdown = await closeRendererFixture(browser, undefined, executablePath, 20000)
    if (!shutdown.ok) console.error({ shutdown })
  }
  assert(shutdown.ok && !shutdown.forced && shutdown.exited && shutdown.exitCode === 0)
  return { network: requests.length, rendererErrors: issues.length, panes, shutdown: 'normal' }
}
