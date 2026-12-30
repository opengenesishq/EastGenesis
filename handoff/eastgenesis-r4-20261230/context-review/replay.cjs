'use strict'
// Run from the repository with node --import tsx <this file> [--print].
// Reapply the scoped filter to archived prose. No model request or build.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const hash = x => require('node:crypto').createHash('sha256').update(x).digest('hex')
const filter = path.join(__dirname,'../../../src/main/agent/context-summary-figures.ts')
const { guardSummaryFigures } = require(filter)
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname,f+'.json'),'utf8').replace(/^\uFEFF/,''))
const cases = load('a02/cases')
const current = load('a03/manifest-extract')
const audit = load('a03/model-audit')
assert.equal(audit.inputGroupDigest,current.inputGroupDigest)
assert.equal(audit.passed,3)
assert.equal(audit.rows.reduce((n,r)=>n+r.exactFields,0),27)
assert.equal(current.files['scripts/context-meaning-local-model.cjs'],load('a02/manifest-extract').files['scripts/context-meaning-local-model.cjs'])
const changes = []
const section = start=>Array.from({length:32},(_,i)=>
  'Station '+(start+i)+' | aisle '+(i%7+1)+' | shelf '+(i%5+1)+' | empty pallet | dry surface.').join('\n')
for(const [key,c] of Object.entries(cases)) {
  const result = load('a03/'+key+'/result')
  const seen = new Set()
  const inputs = ['first','second','third'].map((k,n)=>[
    c[k][0],section(n*100),c[k][1],section(n*100+40),c[k][2],c.ack
  ].join('\n'))
  for(const [i,p] of inputs.entries()) assert.equal(Buffer.byteLength(p),result.turns[i].promptBytes)
  for(const p of result.packs) {
    const s=load('a03/'+key+'/pack-'+p.n).summary
    assert.equal(hash(s),p.digest)
    assert.equal(Buffer.byteLength(s),p.bytes)
    if(seen.has(s)) continue
    seen.add(s)
    const lines=s.split('\n')
    const text=JSON.parse(lines[0]).unverifiedHistory
    const rows=lines.filter(x=>x.startsWith('{"seq":')).map(x=>JSON.parse(x))
    assert.deepEqual(rows.map(v=>v.seq),[6,19,35].slice(0,p.n))
    for(const [i,v] of rows.entries()) assert(v.quotes.every(q=>inputs[i].includes(q)))
    // A new summary sees the latest historic user record and previously
    // carried excerpts. Earlier assistant inferences provide no support.
    const sources = [inputs[p.n-1], ...rows.flatMap(r=>r.quotes)]
    const filtered=guardSummaryFigures(text,sources)
    assert.equal(guardSummaryFigures(filtered,sources),filtered)
    const next=filtered.split('\n')
    changes.push({key,pack:p.n,source:p.digest,diff:text.split('\n').flatMap((from,i)=>
      next[i]!==from?[{from,to:next[i]}]:[])})
  }
}
const after=changes.flatMap(row=>row.diff.map(d=>d.to)).join('\n')
const marks=Object.fromEntries(['数量','范围','日期'].map(name=>[name,after.split('〔'+name+'待核〕').length-1]))
assert.equal(changes.length,9)
assert.deepEqual(marks,{数量:6,范围:6,日期:1})
const report={scope:'A03 archived text with a separate offline figure check. No new inference.',
  filter:hash(fs.readFileSync(filter)),input:current.inputGroupDigest,marks,changes}
if(process.argv.includes('--print')) console.log(JSON.stringify(report,null,2))
else { assert.deepEqual(load('figures'),report); console.log('PASS | A03 isolated replay | 9 summaries, 6 counts, 6 ranges, 1 date') }
