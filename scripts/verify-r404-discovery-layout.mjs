// Reproduce only the source half of UI-01. The old aggregate runner also
// launches Electron and requires built assets. Never invoke it in this suite.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const sha = text => createHash('sha256').update(text).digest('hex')
export function replace(source, original, next) {
  assert.equal(source.split(original).length, 2, 'Missing or ambiguous adapter marker: ' + original)
  return source.replace(original, next)
}

export function addWorklet(run) {
  return replace(run, 'setup(build){', "setup(build){build.onLoad({filter:/\\.js$/},args=>args.suffix==='?url&no-inline'?{contents:fs.readFileSync(args.path),loader:'dataurl'}:undefined);")
}

export function stageLayout(root, work) {
  const source = join(root, 'handoff/agent-core-repair-20261228/preview')
  let scene = readFileSync(join(source, 'scene.tsx'), 'utf8')
  let run = readFileSync(join(source, 'run.cjs'), 'utf8')
  assert.equal(sha(scene), 'ad6047004cf05ea096e77a8a4d982c77eb874a8931f434f7325e47d7d07ad201')
  assert.equal(sha(run), 'd7da81a0bb5b4e7692ebf8a08c34f3b9b45f9fbe9f59a247f87cebf1e85452fe')

  // Exactly the R403 adapter for Vite's worklet URL and outbound receipts.
  run = addWorklet(run)
  run = replace(run, 'Object.keys(build.metafile.inputs);', "Object.keys(build.metafile.inputs).map(f=>f.split('?')[0]);")
  scene = replace(scene, "id:'img',bytes:5328", "id:'img',hash:'a'.repeat(64),bytes:5328")
  scene = replace(scene, "id:'doc',bytes:7412", "id:'doc',hash:'c'.repeat(64),bytes:7412")
  scene = replace(scene, "return {receiver:{providerId:'mock'", [
    "const items=[{kind:'user_prompt',decision:'included'}]",
    "for(const [kind,files] of [['image',images],['document',documents]])for(const file of files){",
    "  items.push({kind:kind+'_attachment',decision:'included',id:'message:'+kind+':'+file.id,",
    "    digest:'sha256:'+file.hash,bytes:file.bytes,dataClass:file.dataClass??'S2'})",
    "}",
    "return {sessionId,schemaVersion:1,outboundPreviewDigest:'sha256:'+window.reads.length.toString(16).padStart(64,'0'),receiver:{providerId:'mock'"
  ].join('\n'))
  scene = replace(scene, "items:[{decision:'included'}]", 'items')
  assert.equal(sha(scene), '1fd706e45c93fa094c66df68c36772c9c96ed65207ea7de4687175213b03b47e')
  assert.equal(sha(run), '1c4dc7092658dd9c87e3ef3c30255913cf76109940eb0701f0c9be8365e24048')
  const cases = run.slice(run.indexOf(' const cases=['), run.indexOf(' }finally{await browser.close()}'))
  assert.ok(cases.length > 8000)
  // Require the same isolated headless shell, pipe transport and verified
  // child exit as the other R404 checks. Preserve the scenarios verbatim.
  run = replace(run, 'const browser=await', 'let page;const browser=await')
  run = replace(run, 'const page=await browser.newPage()', 'page=await browser.newPage()')
  run = replace(run, "executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:[",
    "executablePath:process.env.EG_CHROME,pipe:true,args:['--disable-gpu','--disable-breakpad',")
  const helper = new URL('./fixtures/desktop-renderer-lifecycle.mjs', import.meta.url).href
  run = replace(run, 'await browser.close()', [
    'const {closeRendererFixture}=await import(' + JSON.stringify(helper) + ')',
    'const remaining=Math.max(1,Number(process.env.EG_RENDERER_DEADLINE_MS)-Date.now()-5000)',
    'report.shutdown=await closeRendererFixture(browser,page,process.env.EG_CHROME,remaining)',
    'assert.ok(report.shutdown.ok)'
  ].join('\n'))
  assert.ok(run.includes(cases))
  writeFileSync(join(work, 'scene.tsx'), scene, { flag: 'wx' })
  writeFileSync(join(work, 'run.cjs'), run, { flag: 'wx' })
  return [join(work, 'run.cjs'), 'evidence']
}

export function inspectLayout(s) {
  assert.equal(s.built, false)
  assert.equal(s.samples.length, 23)
  assert.equal(s.checks.length, 318)
  assert.equal(s.summary.failed, 0)
  assert.deepEqual(s.warnings, [])
  const running = s.samples.filter(c => c.followUp)
  const files = running.filter(c => c.followUp.withFiles)
  assert.equal(files.length, 9)
  assert.ok(files.every(c => c.followUp.initial))
  assert.equal(running.length, 15)
  assert.ok(running.every(c => c.followUp.afterFocus && c.followUp.unchangedDraft && c.followUp.reasonStillVisible))
  const count = label => s.checks.filter(c => c.tag === label && c.ok).length
  const blocked = count('blocked reason present and fully visible')
  const approval = count('first request decision buttons initially in view')
  const stop = count('stop remains available')
  assert.deepEqual([blocked, approval, stop], [12, 12, 15])
  return { source: true, scenarios: s.samples.length, initial: files.length, focus: running.length, blocked, approval, stop }
}
