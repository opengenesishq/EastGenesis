'use strict'
// Offline sensitivity analysis. Current and prior goals are synthetic fixture
// inputs. Actual historical traffic is never inferred from a replay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const base=path.resolve(process.argv[2]),root=path.resolve('.')
const read=name=>JSON.parse(fs.readFileSync(path.join(base,name)))
const v=read('summary-s3/verification.json')
const m=JSON.parse(fs.readFileSync('manifest.json'))
assert.equal(m.inputGroupDigest,'1c8653fdea586ce13f5bc81b899b49756a1b185e6373d50205c551ea75142a42')
for(const [f,digest]of Object.entries(v.after)){
 assert.equal(sha(fs.readFileSync(f)),digest)
 assert.equal(m.files[f],digest)
}
const {projectGeneratedDirectives:view}=require(path.join(root,'src/main/agent/context-summary-directives.ts'))
const {summaryMessage:wrap,projectedSummaryHistory:project,packHistorySummary:pack}=require(path.join(root,'src/main/openai-text-history.ts'))
const cases=read('a02/cases.json')
const versions=process.argv.slice(4)
const rows=[]
for(const id of versions){
 const frozen=read(id+'/strict-audit.json')
 for(const row of frozen.rows){
  const c=cases[row.key]
  assert.equal(row.packs.flatMap(p=>p.snapshots).length,4)
  for(const p of row.packs){
   const pathName=id+'/'+row.key+'/pack-'+p.snapshots[0]+'.json'
   const contents=read(pathName).summary
   assert.equal(p.digest,sha(contents))
   for(const n of p.snapshots)assert.equal(read(id+'/'+row.key+'/pack-'+n+'.json').summary,contents)
   const first=contents.split('\n')[0], prose=JSON.parse(first).unverifiedHistory,tail=contents.slice(first.length)
   assert.equal(pack(prose,tail),contents)
   assert.equal(sha(prose),p.proseSha256)
   const source={goalRevision:3,planVersion:2,objective:c.amendment,priorObjective:c.objective,
    criteria:[c.amendment],planText:['按修订后的目标重新执行',c.forbidden]}
   const msg=wrap(contents),original=JSON.stringify(msg)
   const projected=view(prose,source)
   const next=project([msg],source)[0],unknown=view(prose,{...source,priorObjective:undefined})
   assert.equal(JSON.stringify(msg),original)
   assert.deepEqual(project([msg]),[msg])
   assert.deepEqual(project([next],source),[next])
   assert.equal(next.content,wrap(pack(projected,tail)).content)
   const sizes=[Buffer.byteLength(original),Buffer.byteLength(JSON.stringify(next))]
   assert(sizes[0]>=sizes[1])
   const lines=projected.split('\n')
   const different=prose.split('\n').flatMap((s,i)=>s!==lines[i]?[{line:i+1,before:sha(s),after:sha(lines[i])}]:[])
   rows.push({id,key:row.key,snapshots:p.snapshots,path:pathName,pack:p.digest,prior:sha(prose),projection:sha(projected),
      tail:sha(tail),different,sizes,sameWithoutPrior:unknown===projected})
  }
 }
}
const changed=rows.filter(r=>r.different.length)
const result={scope:'Offline projection on archived fixture packs using R403 and hypothetical revised-goal inputs. No model requests. Do not infer wire text, completeness or accuracy.',
 input:m.inputGroupDigest,output:m.outputGroupDigest,probe:sha(fs.readFileSync(__filename)),versions,snapshots:rows.flatMap(r=>r.snapshots).length,
 packs:rows.length,changed:changed.length,requiresPrior:rows.filter(r=>!r.sameWithoutPrior).length,rows}
const file=process.argv[3]
const data=JSON.stringify(result,null,2)+'\n'
if(fs.existsSync(file))assert.deepEqual(JSON.parse(fs.readFileSync(file)),result)
else fs.writeFileSync(file,data,{flag:'wx'})
console.log(JSON.stringify({...result,rows:undefined,modified:changed.map(r=>[r.path,r.different.map(d=>d.line)])}))
