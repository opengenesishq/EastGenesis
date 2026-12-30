// Run after the browser and controls checks. Summarize only recorded product renders.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const base = __dirname
const source = path.resolve(base, '../../..')
const load = filename => JSON.parse(fs.readFileSync(path.resolve(base,filename),'utf8'))
const hash = filename => crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
const getChecks = report => ({passed:report.checks.filter(item=>item.ok).length, total:report.checks.length})
const getStages = report => report.cases.flatMap(c=>['shared','approved','different','failed','custom'].map(stage=>c[stage]))
const getButtons = report => getStages(report).flatMap(stage=>stage.buttons)
const getTargets = report => getButtons(report).map(({label,x,y,w,h})=>[label,x,y,w,h])
const getPixels = report => getButtons(report).reduce((n,b)=>n+b.differentPixels,0)
function measured(stage) {
  const r = load(stage+'/report.json')
  assert(!r.trialOnly)
  assert.equal(r.cases.length,8)
  assert.deepEqual([...r.warnings,...r.errors,...r.network],[])
  assert.equal(Object.keys(r.screens).length,40)
  for (const [file,digest] of Object.entries(r.screens))assert.equal(hash(path.join(base,stage,file)),digest,file)
  return r
}
const stages = ['run3','verified','final','accepted']
const records = Object.fromEntries(stages.map(k=>[k,measured(k)]))
const {run3,accepted} = records
const css = 'src/renderer/src/design-system/components.css'
const changed = Object.entries(accepted.sources).filter(([file,value])=>hash(path.resolve(source,file))!==value).map(([file])=>file)
assert.deepEqual(changed.filter(file=>/task[-_]?plan|task[-_]?goal|components\.css|[\\/]Button\.tsx/i.test(file)),[])
assert.deepEqual(getChecks(accepted),{passed:320,total:320})
assert.equal(getPixels(accepted),0)
assert.deepEqual(getTargets(run3),getTargets(accepted))
assert.ok(getStages(accepted).every(s=>s.overflows.length===0&&s.clip.length===0&&s.doc===360&&s.panel===s.scrollWidth&&s.scrollable))
const paint = folder => {
  const r=load(folder+'/results.json')
  assert(!r.trialOnly)
  const buttons=r.groups.flatMap(g=>g.data)
  const short=buttons.filter(b=>!b.long), long=buttons.filter(b=>b.long)
  return {
    css:r.css, passed:r.passed, ...getChecks(r), short:short.length, long:long.length,
    affected:short.filter(b=>b.differentPixels>0).length,
    pixels:short.reduce((n,b)=>n+b.differentPixels,0),
    boxes:buttons.map(b=>[b.row,b.text,b.x,b.y,b.w,b.h]),
  }
}
const before=paint('glyphs-position'), after=paint('accepted-glyphs')
assert.equal(after.css,accepted.sources[css])
assert.equal(after.pixels,0)
assert.deepEqual(before.boxes,after.boxes)
assert.equal(after.passed,20)
delete before.boxes
delete after.boxes
const buttons=load('accepted-buttons.json')
const lists=load('accepted-lists/results.json')
const collapse=JSON.parse(fs.readFileSync(path.resolve(base,'accepted-collapse.log'),'utf8').trim())
assert.deepEqual(buttons.errors,[])
assert.equal(buttons.cases.length,8)
assert.ok(buttons.cases.every(row=>Object.keys(row.sizes).length===15))
assert.deepEqual(getChecks(lists),{passed:96,total:96})
assert.deepEqual([...lists.forbidden,...lists.errors,...lists.requests],[])
assert.equal(lists.passed,true)
const summary = {
  sourceHashes:Object.keys(accepted.sources).length,changed, browser:accepted.browser,
  stages:Object.fromEntries(stages.map(k=>[k,{...getChecks(records[k]),differentPixels:getPixels(records[k]),css:records[k].sources[css]}])),
  unchangedTargets:getTargets(accepted).length, labelTargets:getButtons(accepted).filter(b=>b.labelHeight).length,
  sampleHeights:[...new Set(getStages(accepted).map(s=>s.chatHeight))],
  viewportWidths:[...new Set(getStages(accepted).map(s=>s.doc))],
  panelWidths:[...new Set(getStages(accepted).map(s=>s.panel))],
  shortAndLongLabels:{before,after},
  commonControls:{buttonCases:buttons.cases.length,actionsPerCase:Object.keys(buttons.cases[0].sizes).length,lists:getChecks(lists),collapse}
}
console.log(JSON.stringify(summary,null,2))
