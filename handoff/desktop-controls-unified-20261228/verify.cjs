'use strict'
// Run in the EastGenesis project root. Only reads files.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const here=f=>path.join(__dirname,f),read=f=>fs.readFileSync(here(f),'utf8').replace(/^\uFEFF/,''),get=f=>JSON.parse(read(f))
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),info=get('checksums.json'),changes=get('changes.json')
function scan(root,names){
 const data={}
 function walk(f){
  const name=path.join(root,f)
  const st=fs.lstatSync(name)
  assert(!st.isSymbolicLink())
  if(st.isDirectory())for(const x of fs.readdirSync(name))walk(f+'/'+x)
  else data[f]=hash(fs.readFileSync(name))
 }
 for(const f of names)walk(f)
 return data
}
const aggregate=m=>hash(Object.keys(m).sort().map(k=>k+'\t'+m[k]+'\n').join(''))
const source=scan(process.cwd(),info.names)
assert.equal(Object.keys(source).length,info.afterFiles)
assert.equal(aggregate(source),info.workspace)
assert.equal(info.workspace,info.after)
assert.equal(info.workspaceOutBefore,info.workspaceOutAfter)
assert.equal(changes.length,77)
const before={...source}
for(const c of changes){
 assert(c.path.startsWith('src/renderer/src/'))
 assert.equal(source[c.path],c.after)
 if(c.before)before[c.path]=c.before
 else delete before[c.path]
}
assert.equal(aggregate(before),info.before)
const runs=get('render/electron.json')
assert(runs.finished&&runs.exit===0&&!runs.errors.length&&runs.checks.every(x=>x.pass))
assert(runs.frames.length===52&&runs.frames.every(x=>x.base.hit&&x.focus.focus&&x.hover.hover))
assert.equal(runs.controls.length,4)
for(const f of runs.frames)for(const state of ['focus','hover'])assert(fs.existsSync(here('render/'+f[state].png)))
const checkRows=(k,n)=>{const a=get(k);assert.equal(a.checks.length,n);assert(a.checks.every(c=>c.pass));assert.equal(a.errors.length,0)}
checkRows('fields/after/report.json',235)
checkRows('controls/tab-activity.json',74)
const m=get('menus/verification.json').after
assert(m.checks===685&&!m.failed&&!m.errors&&m.menus===120)
const s=get('settings/settings-results.json')
assert(s.status==='verified'&&s.interactions.checks===312&&s.interactions.failed===0&&s.matrix.states===420&&s.matrix.failures===0&&s.css.after.matches)
const d=get('dialogs/after/results.json')
assert(d.checks.length===395&&d.checks.every(x=>x.ok))
const panels=get('panels/comparison.json')
assert.equal(panels.result,'passed')
let panelChecks=0
for(const [folder,run] of Object.entries(panels.runs)){
 assert.equal(hash(fs.readFileSync(here('panels/'+folder+'/'+run.file))),run.sha256)
 assert.equal(run.passed,run.checks)
 if(!folder.startsWith('before-'))panelChecks+=run.checks
}
assert.equal(panelChecks,679)
const side=get('sidebar/after.json')
assert(side.total===84&&!side.failed&&!side.errors.length)
assert.equal(get('sidebar/before.json').failed,27)
const mapped=get('inventory/mapping.json'),bare=get('inventory/after/bare-buttons.json')
assert.equal(mapped.length,78)
assert.equal(bare.length,69)
assert.deepEqual(mapped.filter(x=>x.tag==='bare').map(x=>x.site).sort(),bare.map(x=>x.site).sort())
assert.equal(get('controls/races.json').mismatches,0)
assert.equal(get('controls/simple-workspace/latest.json').status,'passed')
assert.equal(get('controls/buttons.json').cases.length,8)
assert.equal(get('controls/showcase/fields.json').frames.length,40)
for(const key of ['showcase/fields.json','eg-approval.txt','native/desktop-settings-controls.json'])assert(get('controls/'+key).passed)
const v=get('review-results.json')
assert(v.checks.length===32&&v.missing.length===0&&v.failures.length===0)
for(const f of [...read('README.md').matchAll(/\]\(([^)]+)\)/g)])assert(fs.existsSync(here(f[1])),f[1])
if(fs.existsSync(here('manifest.json'))){
 const manifest=get('manifest.json')
 for(const [f,digest] of Object.entries(manifest))assert.equal(hash(fs.readFileSync(here(f))),digest,f)
 console.log('Verified archived files:',Object.keys(manifest).length)
}
console.log('Verified source digests, 77 changes, control mappings, component evidence, Electron recordings and review links.')
