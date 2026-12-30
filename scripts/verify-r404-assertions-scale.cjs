'use strict'

// Parse only. A change to a numeric sibling does not prove anything about
// its runtime behavior and must never be reported as a source move.
const assert=require('node:assert/strict')
const ts=require('typescript')
const {reviewReturnArguments,directArgumentSources}=require('../src/main/agent/return-argument-review.ts')
const swapped=[{target:[1],source:[2]},{target:[2],source:[1]}]
const positions=[{argument:1,parameter:1},{argument:2,parameter:2}]
function parse(text,language='ts',signature='a,b,c,d') {
  const file=ts.createSourceFile('file.'+language,'function collect('+signature+') {\n  return take('+text+');\n}\n',
    ts.ScriptTarget.Latest,true)
  assert.deepEqual(file.parseDiagnostics,[])
  return file.statements[0].body.statements[0].expression
}
const supported=['c * 3','c / 3','c - 3','c % 3','3 * c','3 / c','3 - c','3 % c','((c) * (3))']
const skip=[
  ['c * 2','d * 3'],['c * 2','3 * c'],['c / 2','c * 3'],['c * 2','c + 3'],
  ['c + 2','c + 3'],['+c * 2','+c * 3'],['c * 2','c * "3"'],['c * 2','c * 3n'],
  ['c * 2','c * true'],['c * 2','c * (1+2)'],['c * 2','c * d'],
  ['c * 2','c * c'],['c * 2','c * -1'],['c * 2','c.value * 3'],
  ['c.value * 2','c.value * 3'],['c * 2','c?.value * 3'],['c * 2','c++ * 3'],
  ['c * 2','(c = d) * 3'],['c * 2','c *= 3'],['c * 2','c * 3 * 4'],
  ['c * 2','Number(c) * 3'],['c * 2','c.valueOf() * 3'],['c * 2','c * (d())'],
  ['c * 2','{x:c*3}'],['{x:c*2}','{x:c*3}'],['a * 2','a * 3'],['b * 2','b * 3'],
  ['c * 2, c','c * 3, c'],['c * 2, c.value','c * 3, c.value'],
  ['c * 2, d * 8','c * 3, d * 9'],['c * 2, d || c','c * 3, d ?? c'],
  ['c * 2, () => d','c * 3, () => d'],['c * 2, ...d','c * 3, ...d'],
]
let allowed=0,unchanged=0,abstained=0
for (const lang of ['js','ts']) {
  for (const old of supported) {
    const next=old.replace('3','5')
    const before=parse('a,b,'+old,lang)
    assert.deepEqual(directArgumentSources(before),positions)
    assert.deepEqual(reviewReturnArguments(before,parse('b,a,'+next,lang)),swapped)
    allowed++
    assert.equal(reviewReturnArguments(before,parse('a,b,'+next,lang)),undefined)
    unchanged++
  }
  for (const [old,next] of skip) {
    assert.equal(reviewReturnArguments(parse('a,b,'+old,lang),parse('b,a,'+next,lang)),undefined,next)
    abstained++
  }
}
for (const changed of ['(c as number) * 2','c! * 2','(<number>c) * 2']) {
  assert.equal(reviewReturnArguments(parse('a,b,c * 4'),parse('b,a,'+changed)),undefined)
  abstained++
}
assert.deepEqual(reviewReturnArguments(parse('a,b,c * 4','ts','a,b,c:unknown'),
  parse('b,a,c * 2','ts','a,b,c:unknown')),swapped)
console.log(JSON.stringify({allowed,unchanged,abstained,unknownRuntimeType:'syntax positions only'}))
