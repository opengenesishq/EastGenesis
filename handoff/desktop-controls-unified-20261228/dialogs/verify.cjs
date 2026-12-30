'use strict'
// node verify.cjs [before source root | -] [current source + out root | -]
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const file = (...parts) => path.join(__dirname,...parts)
const sha = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const roots = { before:process.argv[2], after:process.argv[3] }
const rows = {}
const access = xs => xs.filter(x=>!x.rect.hit).length
const coverage = {}
const summaries = {}
for (const id of ['before','after']) {
  const baseline = id === 'before'
  const r = JSON.parse(fs.readFileSync(file(id,'results.json'),'utf8'))
  assert.equal(r.baseline,baseline)
  assert.equal(r.built,!baseline)
  assert.equal(r.records.length,30)
  assert.equal(r.checks.length,baseline?1:395)
  assert.equal(r.summary.total,r.checks.length)
  assert.equal(r.summary.passed,r.checks.length)
  assert.equal(r.summary.failed.length,0)
  assert.ok(r.checks.every(t=>t.ok))
  for (const category of ['errors','warnings','blocked','forbidden']) assert.deepEqual(r[category],[],category)
  assert.ok(r.actions.every(([action])=>['settings','preview'].includes(action)))
  const expected = baseline?25:31
  assert.equal(r.screens.length,expected)
  assert.equal(new Set(r.screens).size,expected)
  for (const name of r.screens) {
    assert.match(name,/^[\w-]+\.png$/)
    const png = fs.readFileSync(file(id,name))
    assert.equal(png.readUInt32BE(0),0x89504e47)
    const obs = r.records.find(({key})=>key+'.png'===name)
    if (obs) {
      assert.equal(png.readUInt32BE(16),obs.width)
      assert.equal(png.readUInt32BE(20),obs.height)
    }
  }
  let hashes = 0
  for (const [name,hash] of Object.entries(r.sha256)) {
    const fixture = ['measure.cjs','view.tsx'].includes(name)
    assert.ok(fixture||name.startsWith('src/')||name.startsWith('out/renderer/assets/'))
    assert.ok(!name.includes('..'))
    if (!fixture && (!roots[id] || roots[id]==='-')) continue
    const source = fixture ? file(name) : path.join(roots[id],name)
    assert.equal(sha(source),hash,name)
    ++hashes
  }
  coverage[id] = {hashes,declared:Object.keys(r.sha256).length}
  assert.equal(new Set(r.records.map(x=>x.key)).size,30)
  const footers = r.records.filter(x=>x.foot)
  const buttons = footers.flatMap(x=>x.footerActions)
  assert.equal(footers.length,24)
  assert.equal(buttons.length,42)
  rows[id] = r.records
  summaries[id] = {
    observations:r.records.length,
    offscreenFrames:r.records.filter(x=>!x.frame.visible).length,
    footers:footers.length,
    offscreenFooters:footers.filter(x=>!x.foot.visible).length,
    footerActions:buttons.length,
    missedButtonCenters:access(buttons),
    visibleNamedClose28:r.records.filter(x=>x.close?.visible&&x.close?.hit&&x.close.w===28&&x.close.h===28&&x.label&&x.buttonType==='button').length,
    standardHeaders:r.records.filter(x=>x.head?.visible&&x.head.h===(x.density==='compact'?40:44)&&x.title?.font==='13px').length,
    screens:r.screens.length,
    assertions:r.checks.length
  }
}
assert.deepEqual(rows.before.map(x=>x.key),rows.after.map(x=>x.key))
for(const key of ['offscreenFrames','offscreenFooters','missedButtonCenters']) assert.equal(summaries.after[key],0)
assert.equal(summaries.after.visibleNamedClose28,30)
assert.equal(summaries.after.standardHeaders,30)
const restored = rows.before.flatMap((prev,i)=>{
  const curr = rows.after[i]
  if (prev.foot?.visible!==false && !access(prev.footerActions)) return []
  return [{key:prev.key,offscreenBefore:!prev.foot.visible,offscreenAfter:!curr.foot.visible,
      missedBefore:access(prev.footerActions),missedAfter:access(curr.footerActions)}]
})
console.log(JSON.stringify({coverage,summaries,restored},null,2))
