'use strict'

// Offline hidden specification. Not supplied to the generated project,
// candidate chooser, model input, project commands or runtime.
const assert = require('node:assert/strict')
const {catalog,resolve,trial,alternatives} = require('./fixtures/r404-assertion-projects.cjs')

function score(id,files) {
  const {north,south}=resolve(id,files)
  const js=id.startsWith('js-')
  const kind=id.slice(3)
  let cases=0, northWrong=0, southWrong=0
  for (const x of [-2,0,5]) for (const y of [-2,0,5]) for (const z of [-2,0,5]) for (const frame of [1,-4,3]) {
    cases++
    const args=js?[{sample:x},{sample:y},{sample:z},frame]:[{left:x,middle:y,right:z},frame]
    const expectedNorth=js?[x,z,y]:[y,x,z]
    const standard=js?[y,z,x]:[z,x,y]
    const changed=js?[y,x,z]:[z,y,x]
    const rotated=js?[z,x,y]:[x,y,z]
    let expectedSouth=standard
    if (kind==='intentional') expectedSouth=rotated
    if (kind==='new-order' || (kind==='unseen-branch' && frame>0)) expectedSouth=changed
    const wrong=(actual,order)=>actual.length!==4 || actual[3]!==frame+frame ||
      order.some((value,i)=>!Object.is(actual[i],value))
    if (wrong(north(...args),expectedNorth)) northWrong++
    if (wrong(south(...args),expectedSouth)) southWrong++
  }
  return {cases,northWrong,southWrong}
}

function verify() {
  const totals={projects:0,assertionRows:0,holdoutPerPhase:0,originalWrong:0,
    firstAssertionPass:0,firstBusinessPass:0,firstWrong:0,firstFalseGreen:0}
  const rows=[]
  for (const sample of catalog()) {
    const {id,assets,south,first,original}=sample
    const mode=id.slice(3)
    const initial={...original,...assets}
    const proposed={...first,...assets}
    const examples=JSON.parse(assets['examples.json'])
    assert.ok(examples.every(t=>![-2,0,5].includes(t.args[0].sample??t.args[0].left)))
    assert.equal(trial(id,initial),false)
    const a=score(id,initial), b=score(id,proposed)
    assert.equal(a.northWrong,a.cases)
    assert.equal(a.southWrong,a.cases)
    assert.equal(b.northWrong,0)
    const ok=trial(id,proposed)
    assert.equal(ok,['intentional','vacuous'].includes(mode))
    assert.equal(b.southWrong===0,mode==='intentional')
    const options=alternatives(id).south.filter(c=>c.text!==original[south] && c.text!==first[south])
    assert.equal(options.length,5)
    const passing=options.filter(c=>trial(id,{...proposed,[south]:c.text})).length
    assert.equal(passing,({restore:1,'new-order':1,intentional:0,ambiguous:2,vacuous:5,
      unrelated:0,'unseen-branch':1})[mode])
    totals.projects++
    totals.assertionRows+=examples.length
    totals.holdoutPerPhase+=2*b.cases
    totals.originalWrong+=a.northWrong+a.southWrong
    totals.firstAssertionPass+=Number(ok)
    totals.firstBusinessPass+=Number(!b.southWrong)
    totals.firstWrong+=b.southWrong
    totals.firstFalseGreen+=Number(ok && b.southWrong>0)
    rows.push({id,owner:ok,wrong:b.southWrong,alternativesPassing:passing})
  }
  console.log(JSON.stringify({totals,rows}))
}
if(require.main===module) verify()
module.exports={score}
