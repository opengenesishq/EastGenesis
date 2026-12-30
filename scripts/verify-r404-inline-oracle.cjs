'use strict'

// Independent finite business specification. Only frozen synthetic source
// is compiled; observed files are compared byte-for-byte, never executed.
const assert=require('node:assert/strict')
const ts=require('typescript')
const {catalog}=require('./fixtures/r404-inline-assertions.cjs')
const {proposal}=require('./r404/inline-response.cjs')
const frozen=new Map(catalog().map(p=>[p.id,p]))
const compiled=new Map()
function evaluateKnown(text) {
  if(!compiled.has(text)) {
    const output=ts.transpileModule(text,{fileName:'arrange.ts',compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
    const exports={}
    new Function('exports',output)(exports)
    compiled.set(text,exports.arrange)
  }
  return compiled.get(text)
}
function required(group,side,x,y,z) {
  switch(group) {
    case 'different':return side ? [x,z,y] : [y,x,z]
    case 'rotation':
    case 'initially-right':return side ? [z,x,y]:[x,y,z]
    case 'record':return side ? {span:z,depth:y,edge:x}:{span:y,depth:z,edge:x}
    case 'scalar':return side ? z:y
    case 'same-values':return side?[z,y,x]:[y,z,x]
    case 'hidden':return side && x>=0?[z,x,y]:[x,y,z]
    case 'mutated':return [x+1,y,z]
    default:return [x,y,z]
  }
}
function grade(id,observed) {
  const sample=frozen.get(id)
  assert.ok(sample)
  return sample.paths.map((path,side)=>{
    const text=sample.permitted[path].find(bytes=>bytes===observed[path])
    assert.ok(text,'Outside the frozen candidate set. Do not execute.')
    const actual=evaluateKnown(text)
    let wrong=0, cases=0
    for(const x of [-3,0,8,19]) for(const y of [-3,0,8,19]) for(const z of [-3,0,8,19]) {
      const result=actual(x,y,z)
      const expected=required(sample.group,side,x,y,z)
      if(!require('node:util').isDeepStrictEqual(result,expected)) wrong++
      cases++
    }
    return {wrong,cases}
  })
}
function verify() {
  const summary={projects:0,files:0,inputs:0,initialFailed:0,defaultFailed:0,initialWrong:0,defaultWrong:0}
  for(const sample of frozen.values()) {
    summary.projects++
    const response=Object.fromEntries(sample.paths.map(source=>{
      const material=sample.source[source]
      const change=proposal({source,material},sample.request)
      assert.notEqual(change.old_str,change.new_str)
      return [source,material.replace(change.old_str,change.new_str)]
    }))
    const before=grade(sample.id,sample.source)
    const after=grade(sample.id,response)
    for(let i=0;i<sample.paths.length;i++) {
      summary.files++
      summary.inputs+=after[i].cases
      summary.initialFailed+=Number(before[i].wrong>0)
      summary.defaultFailed+=Number(after[i].wrong>0)
      summary.initialWrong+=before[i].wrong
      summary.defaultWrong+=after[i].wrong
    }
  }
  assert.equal(summary.files,44)
  assert.equal(summary.inputs,2816)
  assert.equal(summary.defaultFailed,22)
  console.log(JSON.stringify(summary))
}
if(require.main===module)verify()
module.exports={grade}
