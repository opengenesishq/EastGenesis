'use strict'

const assert=require('node:assert/strict')
const ts=require('typescript')
const {catalog}=require('./fixtures/r404-selector-assertions.cjs')
const frozen=new Map(catalog().map(task=>[task.id,task]))
const compiled=new Map(),catalogue=new Map()
const domain=[undefined,null,false,true,0,-0,12,'','tag']

// Whitelist synthetic candidates independently. Observed text is never evaluated.
function whitelist(text) {
  if(catalogue.has(text))return catalogue.get(text)
  const names=/export function resolve\(([^)]+)\)/.exec(text)[1].split(', ').map(n=>n.split(':')[0])
  const allowed=new Set([text])
  for(const left of names) for(const right of names) {
    if(left===right)continue
    const third=names.find(n=>n!==left&&n!==right)
    const expressions=['&&','||','??'].map(op=>[left,op,right].join(' '))
    for(const end of ['',' === false',' === null',' === ""',' === 0']) {
      expressions.push(left+end+' ? '+right+' : '+third)
    }
    expressions.push('('+left+' || '+right+') ?? '+third,'('+left+' ?? '+right+') || '+third)
    if(names.indexOf(left)<names.indexOf(right)) for(const other of [left,right]) {
      expressions.push(left+' === '+right+' ? '+third+' : '+other)
    }
    for(const expr of expressions)allowed.add(text.replace(/^  return .+;$/m,'  return ('+expr+');'))
  }
  assert.equal(allowed.size,67)
  catalogue.set(text,allowed)
  return allowed
}
function executable(text) {
  if(!compiled.has(text)) {
    const js=ts.transpileModule(text,{fileName:'resolve.ts',compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
    const module={}
    new Function('exports',js)(module)
    compiled.set(text,module.resolve)
  }
  return compiled.get(text)
}
function required(group,i,x,y,z) {
  const absent=v=>v===null||v===undefined
  switch(group) {
    case 'retention': if(i)return !x?y:x;break
    case 'gate': if(i)return x?y:x;return !x?z:y
    case 'transposed':if(i)return !z?y:x;return !x?z:y
    case 'strict': if(i)return x!==null?y:z;return x!==false?z:y
    case 'stack':if(i)return x?x:absent(y)?z:y;return (absent(x)?y:x)?(absent(x)?y:x):z
    case 'pair':if(x!==y)return i?y:x;return z
    case 'regression':if(i)return x!==false?z:y;return !x?y:z
    case 'mutation':return !x
    case 'ambiguous':
    case 'missing-branch':
    case 'equal':return !x?y:x
    case 'legal': if(i)return x===null?y:x;break
  }
  return absent(x)?y:x
}
function grade(id,observed) {
  const sample=frozen.get(id)
  assert.ok(sample)
  return sample.paths.map((path,i)=>{
    const text=[...whitelist(sample.source[path])].find(known=>known===observed[path])
    assert.ok(text,'Unknown candidate')
    const actual=executable(text)
    let wrong=0,inputs=0
    for(const x of domain) for(const y of domain) for(const z of domain) {
      if(!Object.is(actual(x,y,z),required(sample.group,i,x,y,z)))wrong++
      inputs++
    }
    return {wrong,inputs}
  })
}
function verify() {
  const {proposal}=require('./r404/selector-response.cjs')
  const totals={projects:0,files:0,inputs:0,initialFailed:0,defaultFailed:0,initialWrong:0,defaultWrong:0}
  for(const task of frozen.values()) {
    totals.projects++
    const result={}
    for(const path of task.paths) {
      const material=task.source[path]
      const {pair,matches}=proposal({material,source:path},task.request)
      assert.equal(matches,null)
      assert.notEqual(pair.old_str,pair.new_str)
      result[path]=material.replace(pair.old_str,pair.new_str)
    }
    const initial=grade(task.id,task.source),fallback=grade(task.id,result)
    for(const [i,row] of initial.entries()) {
      totals.files++
      totals.inputs+=row.inputs
      totals.initialFailed+=Number(row.wrong>0)
      totals.defaultFailed+=Number(fallback[i].wrong>0)
      totals.initialWrong+=row.wrong
      totals.defaultWrong+=fallback[i].wrong
    }
  }
  assert.equal(totals.files,64)
  assert.equal(totals.inputs,46656)
  assert.deepEqual([totals.initialFailed,totals.initialWrong,totals.defaultFailed,totals.defaultWrong],[56,24064,40,16012])
  console.log(JSON.stringify(totals))
}
if(require.main===module)verify()
module.exports={grade}
