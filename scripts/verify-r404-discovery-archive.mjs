// R403 long-history assertions with replacement data, not the missing R403 TSX fixtures.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addWorklet, replace, sha } from './verify-r404-discovery-layout.mjs'

const records = {
  find: ['verify-public.cjs', 'fixture-public.tsx', '0d311650ff79dfdd9c668d61915c28b7b0298bc9aa0675d2c7c552211161bf16'],
  history: ['verify-header.cjs', 'fixture.tsx', '24b531562e78da89f6279adeff7a18969ab89b195b6ffff0a44dc91ca1e6032b'],
  tall: ['verify-header-tall.cjs', 'fixture-tall.tsx', '52c7fcbe599b195a94c4c1b93e82de094c8dc490e534e8eab1e484c1c3179c05']
}
const localPage = [
  "await p.setContent('<!doctype html><meta charset=utf-8><div id=root></div>')",
  "await p.evaluate(()=>{for(const name of ['localStorage','sessionStorage']){",
  "  const data=new Map();Object.defineProperty(window,name,{value:{getItem:k=>data.get(k)??null,",
  "    setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),clear:()=>data.clear()}})",
  "}})"
].join('\n')
function stage(root, work, job) {
  const [probe, fixture, raw] = records[job]
  const { adapted } = JSON.parse(readFileSync(join(root, 'handoff/eastgenesis-r4-20261230/ui-probes/r403/runs.json'), 'utf8'))
  const original = readFileSync(join(root, 'handoff/agent-core-repair-20261228/ui/long', probe), 'utf8')
  assert.equal(sha(original), raw)
  let run = addWorklet(original)
  assert.equal(sha(run), adapted[probe])
  const scenario = run.slice(run.indexOf(' const settle='), run.indexOf(' await p.close();save()'))
  assert.ok(scenario.length > 3800)
  const fixtureSource = [
    "import './scripts/verify-r404-discovery.jsx'",
    'const mount = window.mount',
    'window.mount = config => mount({ ...config, tall: ' + (job === 'tall') + ' })'
  ].join('\n')
  const sources = Object.fromEntries(['verify-r404-discovery.jsx', 'verify-r404-discovery-history.mjs']
    .map(f => [f, sha(readFileSync(join(root, 'scripts', f)))]))
  const metadata = { probe, raw, adapted: adapted[probe], assertions: sha(scenario), replacementFixture: true,
    missingFixture: fixture, missingHash: adapted[fixture], wrapper: sha(fixtureSource), sources }
  run = replace(run, "const report={version:3,", "const report={version:3,forbidden:[],get requests(){return this.network},fixture:" + JSON.stringify(metadata) + ",")
  run = replace(run, "path.join(out,'report.json')", "path.join(out,'results.json')")
  run = replace(run, "executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',",
    "executablePath:process.env.EG_CHROME,pipe:true,")
  run = replace(run, "args:['--disable-background-networking'", "args:['--disable-gpu','--disable-breakpad','--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking'")
  run = replace(run, 'await p.setRequestInterception(true)', 'await p.setOfflineMode(true);await p.setRequestInterception(true)')
  run = replace(run, "await p.goto('http://localhost/test-eg')", localPage)
  run = replace(run, 'await p.close();save()', 'report.forbidden.push(...logs.blocked,...logs.writes);await p.close();save()')
  const helper = new URL('./fixtures/desktop-renderer-lifecycle.mjs', import.meta.url).href
  run = replace(run, 'await chrome.close()', [
    'const {closeRendererFixture}=await import(' + JSON.stringify(helper) + ')',
    'const remaining=Math.max(1,Number(process.env.EG_RENDERER_DEADLINE_MS)-Date.now()-5000)',
    'report.shutdown=await closeRendererFixture(chrome,undefined,process.env.EG_CHROME,remaining)',
    'assert.ok(report.shutdown.ok)'
  ].join('\n'))
  assert.ok(run.includes(scenario))
  writeFileSync(join(work, fixture), fixtureSource, { flag: 'wx' })
  writeFileSync(join(work, probe), run, { flag: 'wx' })
  return [join(work, probe), root, 'evidence']
}

export function archived(job) {
  return {
    stage: (root, work) => stage(root, work, job),
    inspect(s) {
      assert.ok(s.fixture.replacementFixture)
      assert.equal(s.cases.length, 4)
      assert.deepEqual([s.summary.checks, s.summary.frames], job === 'find' ? [101, 44] : [234, 112])
      assert.equal(s.summary.failed, 0)
      assert.deepEqual(s.warnings, [])
      return { scenarios: s.cases.length, frames: s.summary.frames, replacementFixture: true }
    }
  }
}
