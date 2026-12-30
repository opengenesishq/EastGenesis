'use strict'

// node --import tsx scripts/verify-r404-assertions-first.cjs
const assert=require('node:assert/strict')
const {open}=require('./r404/isolated-assertion-project.cjs')
const {catalog}=require('./fixtures/r404-assertion-projects.cjs')

async function main() {
  const observations=[]
  for (const {id} of catalog()) {
    const project=await open(id,'first')
    const first=await project.initial()
    assert.equal(project.started(),1)
    assert.ok(await project.fresh(first.receipt))
    observations.push({id,status:first.receipt.status,moves:first.target?.moves.length??0,files:first.files})
  }
  // Evaluation starts after every project has finished. The hidden score
  // cannot influence a test, proposal or write.
  const {score}=require('./verify-r404-assertions-oracle.cjs')
  const rows=observations.map(({id,status,moves,files})=>({id,status,moves,...score(id,files)}))
  const totals={projects:rows.length,tests:rows.length,verifiedFiles:2*rows.length,
    assertionPass:rows.filter(r=>r.status==='passed').length,
    businessPass:rows.filter(r=>!r.northWrong && !r.southWrong).length,
    falseGreen:rows.filter(r=>r.status==='passed' && (r.northWrong || r.southWrong)).length,
    wrong:rows.reduce((sum,r)=>sum+r.northWrong+r.southWrong,0)}
  const hinted=rows.filter(r=>r.moves>0).length
  console.log(JSON.stringify({totals,hinted,rows}))
  assert.deepEqual(totals,{projects:14,tests:14,verifiedFiles:28,assertionPass:4,businessPass:2,falseGreen:2,wrong:822})
  assert.equal(hinted,process.argv.includes('--baseline')?0:14)
}
main().catch(error=>{console.error(error);process.exitCode=1})
