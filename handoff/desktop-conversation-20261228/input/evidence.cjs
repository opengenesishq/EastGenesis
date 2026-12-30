'use strict'
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path')
const dir=__dirname,args=process.argv.slice(2)
const read=file=>fs.readFileSync(path.join(dir,file))
const json=file=>JSON.parse(read(file).toString('utf8'))
const sha=data=>crypto.createHash('sha256').update(data).digest('hex')
const all=['before','current','css','menus']
const summary={}
const files=['fixture.tsx','render.cjs','model.cjs','evidence.cjs','README.md']
const reports={}
const before=args.find(s=>s.startsWith('--before='))?.slice(9)
const built=args.includes('--built')
const sources=args.includes('--source')||built
for(const set of all){
 const data=reports[set]=json(set+'/report.json')
 const old=set==='before',menu=set==='menus',css=menu||set==='css'
 files.push(set+'/report.json')
 assert.equal(data.label,set)
 assert.equal(data.built,css)
 assert.equal(data.lightRun,false)
 assert.equal(data.samples.length,18)
 assert.equal(data.screens.length,menu?15:27)
 assert.equal(new Set(data.samples.map(x=>x.key)).size,18)
 for(const field of ['errors','warnings','blockedNetwork','attempts'])assert.deepEqual(data[field],[],set+'/'+field)
 for(const [file,expected] of Object.entries(data.hashes)){
  if(!file.includes('/'))assert.equal(sha(read(file)),expected,file)
  else if(file.startsWith('src/')&&((old&&before)||(!old&&sources)))assert.equal(sha(fs.readFileSync(path.resolve(old?before:process.cwd(),file))),expected,set+' '+file)
  else if(file.startsWith('out/')&&built)assert.equal(sha(fs.readFileSync(path.resolve(file))),expected,set+' '+file)
 }
 const tests=data.samples.flatMap(x=>x.checks)
 const failures=tests.filter(x=>!x.pass)
 assert.equal(tests.length,data.totals.checks)
 assert.equal(failures.length,data.totals.failed)
 if(old){
  assert.equal(failures.length,21)
  assert.ok(failures.every(x=>/^(resize|restore|pane)-last-line$/.test(x.name)))
 }else assert.equal(failures.length,0,set+' failed')
 const meta=summary[set]={scenarios:data.samples.length,measurements:tests.length,failed:failures.length,images:data.screens.length}
 if(!menu){
  assert.equal(data.limits.length,2)
  const gap=sample=>Math.max(...['resize','restore','pane'].map(n=>sample.steps[n]?.bottomGap||0))
  meta.missedLastLines=data.samples.flatMap(x=>['resize','restore','pane'].filter(n=>x.steps[n]?.bottomGap>2)).length
  meta.maxLastLineGap=Math.max(...data.samples.map(gap))
  meta.capsPassed=data.limits.filter(x=>x.pass).length
  assert.equal(meta.missedLastLines,old?21:0)
  if(!old)assert.equal(meta.capsPassed,2)
  for(const s of data.samples){
   assert.equal(s.ime.length,2)
   assert.ok(s.ime.every(x=>!x.prevented&&x.sameText))
   assert.equal(s.events.filter(x=>x.kind==='insertLineBreak').length,2)
   assert.equal(s.steps.ime.match,true)
   if(!old)assert.equal(s.steps.short.input.h,36)
   assert.ok(s.steps.reading.bottomGap>20)
   assert.ok(Math.abs(s.steps.reading.input.scrollY-s.steps['reading-resize'].input.scrollY)<=2)
   assert.deepEqual(s.steps.selected.selection,s.steps['selected-resize'].selection)
  }
 }else{
  meta.escClosed=data.samples.filter(s=>s.escapeClosed).length
  meta.returnedToModel=data.samples.filter(s=>s.closed.focused).length
  assert.equal(meta.escClosed,18)
  assert.equal(meta.returnedToModel,18)
  assert.ok(data.samples.filter(s=>s.cfg.surface!=='home').every(s=>s.checks.some(t=>t.id==='returns-to-more'&&t.pass)))
  meta.modelMaxShift=Math.max(...data.samples.flatMap(s=>['opened','closed'].flatMap(key=>['x','y','w','h'].map(k=>Math.abs(s[key].model[k]-s.initial.model[k])))))
  assert.ok(meta.modelMaxShift<=1)
  meta.sameAutoLabelPairs=0
  for(const s of data.samples.filter(s=>s.cfg.surface==='home')){
   const peer=data.samples.find(t=>t.key===s.key.replace('home-','chat-'))
   for(const n of ['initial','opened','closed']){
    assert.equal(peer[n].labelText,s[n].labelText)
    assert.ok(Math.abs(peer[n].model.x-s[n].model.x)<=1)
    assert.ok(Math.abs(peer[n].arrowInset-s[n].arrowInset)<=1)
   }
   meta.sameAutoLabelPairs++
  }
 }
 for(const screen of data.screens){
  const file=set+'/'+screen,png=read(file)
  assert.equal(png.readUInt32BE(0),0x89504e47)
  assert.ok(png.readUInt32BE(16)>=360&&png.readUInt32BE(20)>=420)
  files.push(file)
 }
}
const src=x=>Object.fromEntries(Object.entries(x.hashes).filter(([k])=>k.startsWith('src/')))
assert.deepEqual(src(reports.current),src(reports.css),'CSS and source builds used different renderer sources')
assert.deepEqual(src(reports.current),src(reports.menus),'model position fixtures used different renderer sources')
const css=x=>Object.fromEntries(Object.entries(x.hashes).filter(([k])=>k.startsWith('out/')))
assert.deepEqual(css(reports.css),css(reports.menus),'model and input checks used different CSS')
const manifest={summary,files:Object.fromEntries(files.sort().map(name=>[name,sha(read(name))]))}
if(args.includes('--create'))fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
else assert.deepEqual(json('manifest.json'),manifest,'archive integrity failed')
console.log(JSON.stringify({summary,archiveFiles:files.length,sourceCompared:sources,buildCompared:built,baselineCompared:!!before,manifest:sha(read('manifest.json'))},null,2))