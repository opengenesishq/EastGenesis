'use strict'
// node verify.cjs [folder with start.json, snap4.json, finalsrc.json and finalprod.json]
const p=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const sha=(file)=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const input=process.argv[2]?p.resolve(process.argv[2]):null
const load=(root,name)=>JSON.parse(fs.readFileSync(p.join(root,name),'utf8'))
const summary={}
for(const dir of ['before','after']){
  const root=p.join(__dirname,dir), report=load(root,'electron-flow.json')
  assert.equal(report.rows.length,7)
  assert.equal(report.outcome,dir==='after'?'passed':'baseline-recorded')
  for(const field of ['errors','violations','network'])assert.equal(report[field].length,0)
  const assets={'out/preload/index.js':report.hashes['preload/index.js'],...Object.fromEntries(Object.entries(report.loaded).map(([name,h])=>['out/renderer/'+name,h]))}
  const manifest=dir==='after'?'finalprod.json':'start.json'
  if(input){
    const expected=load(input,manifest)
    if(dir==='before'){
      const prior=p.resolve(process.argv[3]||p.join(input,'../eg-controls-next-1228/prod'))
      const keys=Object.keys(expected.hashes).filter(k=>/^src\/(renderer|preload)\//.test(k))
      for(const name of keys)assert.equal(sha(p.join(prior,name)),expected.hashes[name],name)
      for(const [name,h] of Object.entries(assets))assert.equal(sha(p.join(prior,name)),h,name)
      summary.baselineSource={manifest:'start.json',field:'hashes',files:keys.length,assets:'eg-controls-next-1228/prod/out'}
    }else for(const [name,h] of Object.entries(assets))assert.equal(expected.out[name],h,name)
  }
  const screens=Object.entries(report.pixelHashes)
  assert.equal(screens.length,report.screens.length)
  for(const [name,h] of screens)assert.equal(sha(p.join(root,name)),h)
  const results=report.rows.map(row=>{
    assert(row.finished&&!row.error&&!row.warnings.length&&row.checks.every(c=>c.pass))
    assert.equal(row.outcomes.clickOpenedProviders,true)
    assert.equal(row.outcomes.enterOpenedProviders,dir==='after')
    assert.equal(row.outcomes.enterTriggeredRuntime,dir==='before')
    assert.equal(row.outcomes.draftPersisted,true)
    assert.equal(row.states.draft.draft.split('\n').length,4)
    const returns=['from-click','from-enter','from-activity','from-settings','reload']
    for(const name of returns){
      assert.equal(row.states[name].saved,row.states.draft.draft)
      assert.equal(row.states[name].draft,row.states.draft.draft)
      assert.equal(row.states[name].focus,true)
    }
    const home=row.states.home
    return {id:row.id,window:home.size,heading:home.heading.name,font:home.heading.font,composerHeight:home.box.h,composerDraftHeight:row.states.draft.box.h,
      toolbarTargets:home.bar.map(v=>({label:v.name,width:v.w,height:v.h})),checks:row.checks.length,captured:row.screens.length,
      click:row.states.click.editorName,enter:row.states.enter.editorName||row.states.enter.notice,
      startRequested:row.localCompute.filter(e=>e.startInstalled).length,draftAndFocus:returns,drawer:home.drawer}
  })
  summary[dir]={electron:report.electron,assertions:report.checkCount,trackedAssets:Object.keys(assets).length,frames:screens.length,results}
  if(input)summary[dir].matchedManifest={name:manifest,field:dir==="before"?"hashes":"out",sha256:sha(p.join(input,manifest))}
}
if(input){
  const source=load(input,'finalsrc.json'), production=load(input,'finalprod.json'), snap4=load(input,'snap4.json')
  const keys=Object.keys(production.hashes).filter(k=>k.startsWith('src/renderer/')||k.startsWith('src/preload/'))
  for(const key of keys){
    assert.equal(source.hashes[key],production.hashes[key],key)
    assert.equal(snap4.hashes[key],production.hashes[key],key)
  }
  summary.source={files:keys.length,renderer:keys.filter(x=>x.startsWith('src/renderer/')).length,preload:keys.filter(x=>x.startsWith('src/preload/')).length,inputs:['snap4.json','finalsrc.json','finalprod.json']}
  fs.writeFileSync(p.join(__dirname,'comparison.json'),JSON.stringify(summary,null,2)+'\n')
}
console.log('Verified',summary.before.frames+summary.after.frames,'images,',summary.after.assertions,'candidate assertions',summary.source||'stored artefacts only')

