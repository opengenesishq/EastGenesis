'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const p=__dirname,read=f=>fs.readFileSync(path.join(p,f)),write=(f,s)=>fs.writeFileSync(path.join(p,f),s)
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const details={runs:{},changed:[]}
const cols=['run','config','control','state','selector','label','text','width','height','cx','cy','iw','ih','icon','stroke','color','bg','radius','outline','offset','shadow','hover','focus','hit','pressed','expanded','controls']
const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"'
const csv=[cols.join(',')]
const files=['replay.ps1','check.cjs','fixture.tsx','evidence.cjs','README.md','summary.json','measurements.csv']
const reports=['before','after'].map(name=>{
  const r=JSON.parse(read(name+'/report.json'))
  const pngs=fs.readdirSync(path.join(p,name)).filter(f=>f.endsWith('.png'))
  files.push(name+'/report.json')
  assert.equal(pngs.length,36)
  assert.equal(r.still.length,8)
  for(const sample of r.still){
    assert.equal(sample.focused,'BODY')
    assert.equal(sample.items.length,sample.file.endsWith('wide-both-plain')?5:3)
    assert.ok(sample.items.every(i=> !i.hover&&!i.focus&&!i.focused&&i.hit&&i.inWindow))
    assert.ok(pngs.includes(sample.file+'.png'))
  }
  for(const png of pngs){
    const rel=name+'/'+png
    assert.equal(read(rel).subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    files.push(rel)
  }
  assert.deepEqual([r.requests,r.unexpected,r.errors,r.warnings],[[],[],[],[]])
  assert.equal(r.total,456)
  assert.equal(r.passed,name==='before'?338:456)
  assert.equal(r.observations.length,56)
  const clickCounts=['pointer','key'].map(origin=>r.userClicks.filter(c=>c.trusted&&c.origin===origin).length)
  assert.deepEqual(clickCounts,[24,24])
  assert.equal(r.mockDock.stop+r.mockDock.commands,0)
  details.runs[name]={total:r.total,passed:r.passed,failed:r.total-r.passed,observations:r.observations.length,trustedPointer:clickCounts[0],trustedKey:clickCounts[1],screenshots:pngs.length,mockDock:r.mockDock,network:r.requests,unexpected:r.unexpected,errors:r.errors,warnings:r.warnings,sourceCount:r.renders.length}
  for(const x of r.observations)for(const state of ['base','hover','focus'])if(x[state]){
    const row={run:name,config:x.m,control:x.label,state,...x[state]}
    csv.push(cols.map(c=>quote(row[c])).join(','))
  }
  return r
})
assert.deepEqual(reports[0].checks.map(x=>x.name),reports[1].checks.map(x=>x.name))
details.changed=reports[1].renders.filter(f=>!reports[0].renders.some(b=>f.file===b.file&&f.sha256===b.sha256)).map(x=>x.file)
details.dataRows=csv.length-1
const summary=JSON.stringify(details,null,2)+'\n', table='\ufeff'+csv.join('\r\n')+'\r\n'
if(process.argv.includes('--verify')){
  assert.equal(read('summary.json').toString(),summary)
  assert.equal(read('measurements.csv').toString(),table)
}else{
  write('summary.json',summary)
  write('measurements.csv',table)
}
if(fs.existsSync(path.join(p,'compare.ps1')))files.push('compare.ps1','comparison.png')
const manifest=files.map(name=>({path:name,sha256:sha(read(name))}))
if(process.argv.includes('--verify'))assert.deepEqual(manifest,JSON.parse(read('manifest.json')).files)
else write('manifest.json',JSON.stringify({files:manifest},null,2)+'\n')
console.log(JSON.stringify({summary:details.runs,rows:details.dataRows,files:manifest.length}))
