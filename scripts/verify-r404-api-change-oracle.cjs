'use strict'
// Compare only byte-identical generated templates. Never compile or execute
// content originating from a tool, disk read, model or user project.
const {catalog,oracleData}=require('./fixtures/r404-api-change.cjs')
const assert=require('node:assert/strict'),ts=require('typescript'),os=require('node:os')
const contracts={
  direct:[[2,1],[[1],[2]]],
  'unrelated-names':[[3,1,2],[[3],[2],[1]]],
  'object-alias':[[2,3,1],[[1,3],[1,1],[1,2]]],
  inverse:[[4,2,1,3],[[3],[1],[4],[2]]],
  mixed:[[2,1,4,3],[[4],[2],[1],[3]]]
}
const cache=new Map()
function compileKnown(text,language) {
  if(!cache.has(text)){
    const compiled=ts.transpileModule(text,{fileName:'synthetic.'+language,compilerOptions:{
      module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,allowJs:true
    }})
    cache.set(text,new Function('exports','require',compiled.outputText))
  }
  return cache.get(text)
}
const permutations=indices=>indices.length
  ?indices.flatMap(i=>permutations(indices.filter(j=>i!==j)).map(t=>[i,...t])):[[]]
function evaluate(id,disk) {
  const {sample:s,hidden:h}=oracleData(id)
  const language=s.source.split('.').pop()
  assert.deepEqual(Object.keys(disk).sort(),Object.keys(s.files).sort())
  assert.equal(disk[s.source],h.material)
  if(h.dependency!==s.source)assert.equal(disk[h.dependency],s.files[h.dependency])
  const variants=permutations(Array.from({length:h.arity},(_,i)=>i)).map(order=>h.wrapper(s.rename[1],order))
  const known=variants.find(text=>disk[s.caller]===text)
  assert.ok(known,'unrecognized response template')
  const service={},client={}
  compileKnown(h.dependency===s.source?h.material:s.files[h.dependency],language)(service,()=>assert.fail())
  compileKnown(known,language)(client,key=>{assert.equal(key,'../'+h.dependency);return service})
  let wrong=0,inputs=0
  function visit(row) {
    if(row.length<h.arity){for(const value of [-5,0,3,11])visit([...row,value]);return}
    const expected=h.expected(row)
    const actual=client.submit(...h.inputs(row))
    inputs++
    if(!Array.isArray(actual)||actual.length!==expected.length||expected.some((x,i)=>!Object.is(x,actual[i])))wrong++
  }
  visit([])
  return {id,inputs,wrong}
}
function checkReview(id,review) {
  const {hidden:h}=oracleData(id)
  const contract=contracts[h.mode]
  assert.equal(!!contract,h.signal)
  if(!contract)return review===undefined
  if(!review)return false
  const [priorSlots,sources]=contract
  assert.deepEqual(Object.keys(review).sort(),['basis','kind','line','priorSlots','sources'])
  assert.deepEqual([review.kind,review.line,review.priorSlots,review.sources],['parameterOrder',3,priorSlots,sources])
  assert.equal(typeof review.basis,'string')
  return true
}
function main(){
  os.setPriority(0,os.constants.priority.PRIORITY_BELOW_NORMAL)
  const samples=catalog()
  const rows=[]
  for(const s of samples) {
    const {hidden:h}=oracleData(s.id)
    const disk={...s.files,[s.source]:h.material,[s.caller]:h.baseline}
    const first=evaluate(s.id,disk)
    const grades=permutations(Array.from({length:h.arity},(_,i)=>i)).map(order=>
      evaluate(s.id,{...disk,[s.caller]:h.wrapper(s.rename[1],order)}))
    assert.ok(grades.some(r=>!r.wrong))
    assert.equal(!!contracts[h.mode],h.signal)
    rows.push({...first,signal:h.signal,choices:grades.length})
  }
  for(const language of ['js','ts']) {
    const pair=['pre-adjusted','intentional-flip'].map(name=>oracleData(language+'-'+name).sample)
    assert.deepEqual({...pair[0],id:null},{...pair[1],id:null})
    assert.notEqual(...pair.map(sample=>rows.find(row=>row.id===sample.id).wrong))
  }
  const summary={total:rows.length,preserved:rows.filter(r=>!r.wrong).length,eligible:rows.filter(r=>r.signal).length,
    inputs:rows.reduce((n,r)=>n+r.inputs,0),wrong:rows.reduce((n,r)=>n+r.wrong,0)}
  console.log(JSON.stringify({...summary,rows}))
  assert.deepEqual([summary.total,summary.preserved,summary.eligible],[24,6,10])
}
if(require.main===module)main()
module.exports={evaluate,checkReview}
