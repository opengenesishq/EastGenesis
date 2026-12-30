'use strict'
const fs=require('node:fs'), p=require('node:path'), assert=require('node:assert/strict')
const [second,third,fourth] = process.argv.slice(2)
const sha = path => require('node:crypto').createHash('sha256').update(fs.readFileSync(path)).digest('hex')
const json=path=>JSON.parse(fs.readFileSync(path,'utf8').replace(/^\uFEFF/,''))
const write=(path,data)=>fs.writeFileSync(p.join(__dirname,path),JSON.stringify(data,null,2)+'\n')
const list=(root,dirs)=>Object.fromEntries(dirs.flatMap(d=>{
  const files=fs.statSync(p.join(root,d)).isDirectory()?fs.readdirSync(p.join(root,d),{recursive:true}).map(n=>d+'/'+n.replaceAll('\\','/')):[d]
  return files.filter(n=>fs.statSync(p.join(root,n)).isFile()).sort().map(n=>[n,sha(p.join(root,n))])
}))
const inputs=['src','scripts','resources','package.json','package-lock.json','electron.vite.config.ts','tsconfig.node.json','tsconfig.web.json']
const diff=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].filter(n=>a[n]!==b[n])
const oldInput=list(third,inputs),oldOutput=list(third,['out'])
const delta=diff(oldInput,list(fourth,inputs)), changedOut=diff(oldOutput,list(fourth,['out']))
assert.deepEqual(delta,['scripts/lib/plan-goal-ui.mjs'])
const store=(name,file)=>fs.copyFileSync(file,p.join(__dirname,name))
const groups = [['','ready'],['-review','primary'],['-approval','approval'],['-bill','special'],['-edit','experience'],['-routes','allprovider'],['-verify','resilience'],['','all'],['-core','suite']]
for(const [path,root] of [['current',second],['checked',third]]){
  const rows=groups.flatMap(([suffix,kind])=>json(root+suffix+'/'+kind+'-run.json'))
  assert.equal(rows.length,41)
  const failed=rows.filter(r=>r.signal||r.code!==0).map(r=>r.id)
  write(path+'/attempt.json',{commands:rows.length,failed,rows})
  console.log(path,failed)
}
const reports=[]
for(const [tag,suffix] of [['initial','review'],['repeat','repeat'],['core','core'],...[1,2,3,4,5,6].map(n=>['probe-'+n,'precise0'+n])]){
 const src=third+'-'+suffix, folder=src+'/test-results/plan-confirmation-ui/'
 const gate=json(folder+'latest.json'), nested=json(p.join(src,gate.nestedReport))
 assert.equal(gate.expectedNestedRunId,nested.runId)
 const probe=tag.startsWith('probe-')
 const commands=probe?json(src+'/trial-run.json'):null
 if(probe){
   assert.deepEqual(diff(oldInput,list(src,inputs)),delta)
   assert.deepEqual(diff(oldOutput,list(src,['out'])),[])
   assert.equal(sha(src+'/'+delta[0]),sha(fourth+'/'+delta[0]))
   assert.equal(gate.status,'passed')
   assert(commands.every(r=>!r.signal && r.code===0))
   assert.deepEqual(nested.planConfirmation.events,['approved','revoked'])
   assert.equal(nested.pointerEvents.length,3)
   for(const btn of nested.pointerEvents){
     assert.deepEqual(btn.events.map(e=>e.type),['pointerdown','click'])
     assert(btn.events.every(e=>e.hit&&e.enabled&&e.trusted))
   }
 }
 const failedImage=nested.screenshots.find(x=>x.endsWith('-failed.png'))
 if(failedImage)store('checked/'+tag+'-plan.png',folder+failedImage)
 reports.push({tag,identifier:nested.runId,status:gate.status,checks:gate.checks.length,providerCalls:gate.providerCalls,
   commands,clicks:nested.clicks.map(c=>c.name),pointerEvents:nested.pointerEvents,events:nested.planConfirmation?.events,
   error:nested.error,pageErrors:nested.pageErrors,failedImage:failedImage?tag+'-plan.png':null})
}
write('checked/plan-runs.json',{changedInput:delta,outputFiles:Object.keys(oldOutput).length,rebuiltOutputDifferences:changedOut,reports})
console.log('Out differences after rebuilding:',changedOut.length,'diagnostics:',reports.map(r=>r.status))
