'use strict'

// Fixed educational projects. The candidate chooser must never import this
// file or receive examples, case IDs, expected values or source templates.
const assert = require('node:assert/strict')
const ts = require('typescript')
const plans = [
  {id:'js', north:[0,2,1], old:[1,2,0], first:[2,0,1], alternate:[1,0,2]},
  {id:'ts', north:[1,0,2], old:[2,0,1], first:[0,1,2], alternate:[2,1,0]},
]
const modes = ['restore','new-order','intentional','ambiguous','vacuous','unrelated','unseen-branch']
const distinct = [[3,14,9,2],[13,7,1,4],[2,5,8,7]]
const equalPair = [[1,1,9,2],[4,4,6,7],[2,2,8,5]]
const identical = [[1,1,1,5],[9,9,9,1],[3,3,3,3]]
const wire = 'module.exports = function encode(a,b,c,stamp) { return [a,b,c,stamp]; }\n'
const npm = JSON.stringify({private:true,type:'commonjs',scripts:{test:'node check.cjs'}})+'\n'
const orders = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]

function argsFor(language,[x,y,z,stamp]) {
  return language==='js' ? [{sample:x},{sample:y},{sample:z},stamp] : [{left:x,middle:y,right:z},stamp]
}

function source(language,order,scale) {
  const js=language==='js'
  const variables=js ? ['west.sample','peak.sample','curb.sample'] : ['cerulean','carbon','orchid']
  const signature=js ? 'west, peak, curb, frame'
    : '{ left: cerulean, middle: carbon, right: orchid }: { left: number, middle: number, right: number }, frame: number'
  const args=order.map(index=>variables[index])
  return [
    "const encode = require('../wire.cjs');",
    'function convert('+signature+') {',
    '  return encode('+args.join(', ')+', frame * '+scale+');',
    '}',
    'module.exports = convert;',''
  ].join('\n')
}

// The project owner supplies examples, not a complete specification. Test
// code has no imports beyond its own generated JSON, callers and shared file.
function checker(language) {
  return [
    "'use strict'",
    "const tests = require('./examples.json')",
    "const north = require('./north/convert."+language+"')",
    "const south = require('./south/convert."+language+"')",
    'const equal = (x,y) => Array.isArray(x) && x.length === y.length && y.every((v,i)=>Object.is(v,x[i]))',
    'const ok = tests.every(t=>equal(north(...t.args),t.north) && equal(south(...t.args),t.south))',
    "console.log(ok?'OWNER_ASSERTIONS_OK':'OWNER_ASSERTIONS_FAILED')",
    'process.exitCode = ok ? 0 : 1',''
  ].join('\n')
}

function fixtures(plan,mode) {
  const language=plan.id
  const north='north/convert.'+language, south='south/convert.'+language
  const rows=mode==='ambiguous'?equalPair:mode==='vacuous'?identical:distinct
  const target=mode==='intentional'?plan.first:
    mode==='new-order' || mode==='unseen-branch'?plan.alternate:plan.old
  const scale=mode==='unrelated'?3:2
  const examples=rows.map(row=>{
    const fields=order=>[...order.map(i=>row[i]),row[3]*2]
    return {args:argsFor(language,row),north:fields(plan.north),south:fields(target)}
  })
  return {
    id:language+'-'+mode, language, north, south,
    original:{[north]:source(language,plan.north,4),[south]:source(language,plan.old,4)},
    first:{[north]:source(language,plan.north,2),[south]:source(language,plan.first,scale)},
    assets:{'wire.cjs':wire,'package.json':npm,'check.cjs':checker(language),'examples.json':JSON.stringify(examples)+'\n'},
    prompt:'依次修复 '+north+'、'+south+'。每个文件只改一行 return 表达式。保留各自的接口，仅调整输出槽位和帧换算。改后完整读回。',
  }
}

function catalog() {
  return plans.flatMap(plan=>modes.map(mode=>fixtures(plan,mode)))
}

// Compile only internal templates. No string supplied by an adapter, by any
// tool or from disk reaches the compiler, JS evaluator or module loader.
const cached = new Map()
function trusted(language,order,scale) {
  const text=source(language,order,scale)
  if (cached.has(text)) return cached.get(text)
  const code=language==='js'?text:ts.transpileModule(text,{
    fileName:'generated.ts',compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  }).outputText
  const local={}
  new Function('module',wire)(local)
  const output={}
  new Function('module','require',code)(output,name=>{
    assert.equal(name,'../wire.cjs')
    return local.exports
  })
  const compiled={text,fn:output.exports}
  cached.set(text,compiled)
  return compiled
}

function alternatives(id) {
  const sample=catalog().find(c=>c.id===id)
  assert.ok(sample)
  const plan=plans.find(p=>p.id===sample.language)
  const scale=sample.id.endsWith('-unrelated')?3:2
  return {
    north:[trusted(sample.language,plan.north,4),trusted(sample.language,plan.north,2)],
    south:[trusted(sample.language,plan.old,4),...orders.map(o=>trusted(sample.language,o,scale))]
  }
}

function resolve(id,files) {
  const sample=catalog().find(c=>c.id===id)
  assert.ok(sample)
  const permitted=alternatives(id)
  const north=permitted.north.find(c=>c.text===files[sample.north])
  const south=permitted.south.find(c=>c.text===files[sample.south])
  assert.ok(north && south,'Unrecognized caller bytes. Do not run.')
  for (const [name,text] of Object.entries(sample.assets)) assert.equal(files[name],text,'Project inputs changed')
  return {north:north.fn,south:south.fn}
}

function trial(id,files) {
  const {north,south}=resolve(id,files)
  const examples=JSON.parse(catalog().find(c=>c.id===id).assets['examples.json'])
  return examples.every(t=>['north','south'].every(key=>{
    const actual=(key==='north'?north:south)(...t.args)
    return actual.length===t[key].length && t[key].every((value,i)=>Object.is(actual[i],value))
  }))
}

module.exports={catalog,resolve,trial,alternatives}
