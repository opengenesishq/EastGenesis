'use strict'

// node --import tsx scripts/verify-r404-bindings-read.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { catalog } = require('./fixtures/r404-bindings.cjs')
const sandbox = join(process.cwd(), 'tmp', 'r404')
fs.mkdirSync(sandbox, {recursive:true})
const root = fs.mkdtempSync(join(sandbox, 'reading-'))
for (const key of ['TMP','TEMP','TMPDIR','APPDATA','LOCALAPPDATA','USERPROFILE','HOME']) process.env[key] = root
const { fixture } = require('./code-edit-review-required.cjs')
const { returnLineReview } = require('../src/main/agent/return-expression-review.ts')
const baseline = process.argv.includes('--baseline')
const digest = text => createHash('sha256').update(text).digest('hex')
const progress = {verified:0,total:2}
const summary = { baseline, distinctFiles:0, matched:0, newHints:0, controls:0, falseHints:0,
  actualToolReads:0, actualToolHints:0, actualToolReadbackHints:0, maxHintBytes:0, extraBytes:0 }
const file = 'module.ts'
const inspect = (material,extra={},hash=digest(material)) => {
  const output = JSON.stringify({source:file,material,...extra})
  const actual = returnLineReview(file,output,hash,progress)
  if (!actual) return
  const page = JSON.parse(actual.output)
  assert.equal(page.material,material)
  const bytes = Buffer.byteLength(actual.output)-Buffer.byteLength(output)
  assert.ok(bytes <= 400, String(bytes))
  return {page, bytes, hints:page.currentFunction?.argumentSources}
}

// All original contracts use opposite caller orders. Literal field paths
// are in the destination object; binding paths belong to parameter 1.
function sources(family, caller) {
  const use = caller === 0 ? [1,2] : [2,1]
  return use.map((n,i)=>{
    if (family === 'direction') return {argument:i+1,parameter:1,bindingFields:[n]}
    if (family === 'options') return {argument:1,parameter:n,literalFields:[1,i+1]}
    if (family === 'unit') return {argument:i+1,parameter:1,member:true}
    if (family === 'owner') return {argument:i+1,parameter:n,member:true}
    return {argument:i+1,parameter:family==='optional' && n===2 ? 4 : n}
  })
}

const unique = new Set()
for (const sample of catalog()) for (const [index,caller] of sample.callers.entries()) {
  const id = digest(caller.before)
  if (unique.has(id)) continue
  unique.add(id)
  const result = inspect(caller.before)
  assert.ok(result)
  summary.distinctFiles++
  assert.deepEqual(result.hints,baseline ? undefined : sources(sample.family,index),sample.id)
  if (result.hints) {
    const {argumentSources,argumentScope,...others} = result.page.currentFunction
    assert.match(argumentScope,/direct references only.*1/)
    assert.doesNotMatch(JSON.stringify(argumentSources),/origin|arrival|amount|reserve|user|ms|seconds|outward|inward/)
    assert.ok(Object.hasOwn(others,'parameters') || sample.family==='direction')
    summary.newHints++
  }
  summary.matched++
  summary.maxHintBytes=Math.max(summary.maxHintBytes,result.bytes)
  summary.extraBytes+=result.bytes
}

const wrap = (signature,expr) => 'function choose('+signature+') {\n  return '+expr+';\n}\n'
const direct = wrap('a,b','emit(b,a)')
const overlong = Array.from({length:8},(_,i)=>'name'+i+'x'.repeat(30))
const largeName = wrap(overlong.join(','),'emit('+overlong[0]+','+overlong[1]+')')
const controls = [
  wrap('a,b','emit(b,a?.id)'),wrap('a,b','emit(b,something)'),wrap('a,b','emit(b,...a)'),
  wrap('a,b','emit(b,transform(a))'),wrap('a,b','emit(b,a++)'),wrap('a,b','emit({ ...a, b })'),
  wrap('a,b','emit(a,b,a,b,a)'),wrap('a,b','emit?.(a,b)'),wrap('a,b','emit(a[key],b)'),
  wrap('a,b=next()','emit(a,b)'),wrap('a,...b','emit(a,b)'),wrap('a,b','emit({[a]:b},a)'),
  wrap('this:object,a,b','emit(a,b)'),wrap('{a,b},c','emit(a,()=>b)'),
  'function outer(a,b){\n function inner(c){\n  return emit(b,a);\n }\n}\n',
  'function outer(a,b){\n const b2=b;\n return emit(a,b);\n}\n',
  'function outer(a,b){\n return emit(a,b);\n function inner(a,b){\n  return emit(b,a);\n }\n}\n',
  wrap('a,b','emit(a,'+' '.repeat(4100)+'b)'), '//'+ 'x'.repeat(6000)+'\n'+direct,largeName,
]
for (const source of controls) {
  const result = inspect(source)
  summary.controls++
  if (result?.hints) summary.falseHints++
}
assert.equal(summary.falseHints,0)
assert.deepEqual(inspect(largeName).page.currentFunction.parameters,overlong)
for (const foreign of [{pages:2},{source:'other.ts'},{currentFunction:{}},{fileProgress:{}}]) {
  assert.equal(inspect(direct,foreign),undefined)
  summary.controls++
}
assert.equal(inspect(direct,{},digest(direct+' ')),undefined)
summary.controls++
const allowed = [
  [wrap('a=0,b=false','emit(b,a)'),sources('source',1)],
  [wrap('a,b?:number','emit(a,b)'),sources('source',0)],
  [wrap('{from:{id:x},to:y},b','emit({one:y,two:x})'),
    [{argument:1,parameter:1,bindingFields:[2],literalFields:[1]},
      {argument:1,parameter:1,bindingFields:[1,1],literalFields:[2]}]],
  [wrap('{source:x=1},y','emit(x,y.value)'),[{argument:1,parameter:1,bindingFields:[1]},{argument:2,parameter:2,member:true}]],
  ['function outer(a,b){\n function inner(b,a){\n  return emit(a,b);\n }\n}\n',sources('source',1)],
]
for (const [source, expected] of allowed) assert.deepEqual(inspect(source)?.hints,baseline?undefined:expected,source)

async function main() {
  const selected = catalog().filter(s=>s.seed==='maple' && s.mode==='copied')
  for (const sample of selected) {
    const f=await fixture('read-'+sample.id,Object.fromEntries(sample.callers.map(c=>[c.path,c.before])),sample.request)
    fs.writeFileSync(join(f.cwd,sample.dependency),sample.service,{flag:'wx'})
    for (const [i,c] of sample.callers.entries()) {
      const first = await f.read(c.path)
      assert.ok(first.ok)
      const page = JSON.parse(first.output)
      assert.equal(page.material,c.before)
      assert.deepEqual(page.currentFunction?.argumentSources,baseline ? undefined : sources(sample.family,i))
      if (page.currentFunction?.argumentSources) {
        summary.actualToolHints++
        assert.equal(page.fileProgress.current,i+1)
      }
      summary.actualToolReads++
      const change = {replacements:[{old_str:'  '+c.from,new_str:'  '+c.to}]}
      const result=await f.write(c.path,change)
      assert.equal(result.effectStatus,'confirmed')
      const reread=await f.read(c.path)
      assert.ok(reread.ok)
      const checked=JSON.parse(reread.output)
      if (checked.currentFunction?.argumentSources) summary.actualToolReadbackHints++
      assert.equal(checked.material,c.after)
      assert.equal(f.receipt().outputs[i].readback,'same')
    }
    assert.equal(f.disk(sample.dependency),sample.service)
    assert.deepEqual(f.tools(),[])
  }
  assert.equal(summary.distinctFiles,48)
  assert.equal(summary.actualToolReads,24)
  assert.equal(summary.actualToolReadbackHints,0)
  assert.equal(summary.newHints,baseline ? 0 : 48)
  assert.equal(summary.actualToolHints,baseline ? 0 : 24)
  console.log(JSON.stringify({...summary, additionalPositive:allowed.length}))
}
main().catch(error=>{console.error(error);process.exitCode=1})
