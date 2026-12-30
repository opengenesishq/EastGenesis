'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), assert=require('node:assert/strict')
const verify=process.argv.includes('--verify')
const source=process.argv.includes('--source')
const originals=process.argv.find(x=>x.startsWith('--before='))?.slice(9)
const sha=data=>crypto.createHash('sha256').update(data).digest('hex')
const read=file=>fs.readFileSync(path.join(__dirname,file))
const parse=file=>JSON.parse(read(file))
const save=(file,data)=>verify?assert.equal(read(file).toString(),data,file):fs.writeFileSync(path.join(__dirname,file),data)
const json=(f,obj)=>save(f,JSON.stringify(obj,null,2)+'\n')
const csv=(f,rows)=>save(f,'\ufeff'+rows.map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
const files=['README.md','render.cjs','fixture.tsx','compare.ps1','evidence.cjs','comparison.png','summary.json','measurements.csv','showcase/fields.json','showcase/dark-360.png','showcase/light-360.png']
const png=(file,w,h)=>{
  const b=read(file)
  assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a',file)
  assert.equal(b.readUInt32BE(16),w,file)
  if(h)assert.equal(b.readUInt32BE(20),h,file)
  else assert.ok(b.readUInt32BE(20)>0,file)
}
png('comparison.png',1720,1272)
const cols=['stage','mode','viewport','id','type','role','width','height','w','h','font','radius','bg','fg','border','scheme','appearance','cursor','disabled','readOnly','invalid','checked','required','paddingLeft','paddingRight']
const rows=[cols]
const before=parse('before/report.json'),after=parse('after/report.json'),sample=parse('showcase/fields.json')
const compare={}
const sources={}
assert.deepEqual(before.sources.map(x=>x.file),after.sources.map(x=>x.file))
assert.ok(sample.passed&&sample.frames.length===40&&sample.errors.length===0&&sample.preferences.length===2)
assert.equal(sample.browser,after.browser)
assert.equal(new Set(sample.frames.map(f=>[f.base,f.theme,f.density,f.width].join('/'))).size,40)
assert.ok(sample.frames.every(f=>f.overflow===0&&Object.values(f.ratios).every(x=>x>=4.5)))
for(const mode of ['dark','light'])png('showcase/'+mode+'-360.png',360)
const expectedModes=[]
for(const lang of ['zh','en'])for(const theme of ['light','dark'])for(const density of ['comfortable','compact'])expectedModes.push([lang,theme,density].join('-'))
for(const [r,expected,stage,root] of [[before,121,'before',originals],[after,235,'after',source?process.cwd():null]]){
  files.push(stage+'/report.json')
  assert.equal(r.stage,stage)
  assert.equal(r.browser,after.browser)
  assert.equal(r.checks.length,expected)
  assert.equal(r.total,expected)
  assert.equal(r.passed,expected)
  assert.ok(r.checks.every(x=>x.pass))
  assert.deepEqual([r.network,r.warnings,r.errors],[[],[],[]])
  assert.deepEqual(r.cases.map(x=>x.name),expectedModes)
  assert.ok(r.forced.media.forced&&r.forced.media.reduced)
  assert.equal(r.sources.length,7)
  for(const item of r.sources){
    assert.ok(item.file.startsWith('src/renderer/src/')&&!item.file.includes('..'))
    if(root)assert.equal(sha(fs.readFileSync(path.join(root,item.file))),item.sha256,item.file)
  }
  sources[stage]={inputs:r.sources.length,index:sha(JSON.stringify(r.sources)),checks:r.total,passed:r.passed,
    modes:r.cases.length,widths:[820,360],screenshots:r.cases.reduce((sum,g)=>sum+g.images.length,0)}
  for(const sample of r.cases){
    const {mode,name,base,narrow}=sample
    const height=mode.density==='comfortable'?32:28
    const f=base.fields
    assert.deepEqual(sample.typed.attempts,[])
    assert.deepEqual(sample.images.map(x=>x.file),['desktop','narrow','focus'].map(k=>name+'-'+k+'.png'))
    assert.deepEqual(sample.images.map(x=>x.width),[820,360,820])
    for(const img of sample.images){const file=stage+'/'+img.file;png(file,img.width,img.height);files.push(file)}
    for(const [view,viewport] of [[base,820],[narrow,360]]){
      assert.equal(view.width,viewport)
      assert.equal(view.overflow,0)
      assert.ok(view.labels&&view.validRefs&&view.nativeDOM&&view.errorLinked&&view.suffix.inside)
      const controls=view.fields
      assert.equal(Object.keys(controls).length,29)
      for(const [id,item] of Object.entries(controls)){
        const row={stage,mode:name,viewport,id,...item,paddingLeft:item.padding[0],paddingRight:item.padding[1]}
        rows.push(cols.map(k=>row[k]))
      }
      if(stage==='after'){
        for(const id of ['name','bare','number','native','sizeOne','placeholder','invalid','readonly']){
          const v=controls[id]
          assert.deepEqual([v.height,v.font,v.radius,v.scheme],[height,'13px','8px',mode.theme],name+' '+id)
        }
        for(const id of ['mainSwitch','sound','locked']){
          const v=controls[id]
          assert.deepEqual([v.width,v.height,v.thumb.slice(0,2),v.hit],[32,18,[14,14],[32,18]])
        }
        assert.equal(view.mark,mode.lang==='zh'?'* 必填':'* Required')
        assert.equal(sample.nested,mode.lang==='zh'?'* Required':'* 必填')
        assert.ok(controls.invalid.required&&view.suffix.hit&&view.suffix.overflow==='visible')
        assert.equal(controls.hidden.height,0)
        assert.deepEqual([controls.native.appearance,controls.number.appearance],['auto','auto'])
        assert.ok(controls.notes.height>height&&controls.multi.height>height)
        assert.ok(controls.notes.font==='13px'&&controls.code.family!==controls.notes.family)
      }else{
        assert.equal(controls.bare.height,21)
        assert.deepEqual([controls.mainSwitch.width,controls.mainSwitch.height],[40,22])
        assert.equal(controls.number.appearance,'none')
        assert.ok(!view.suffix.hit&&view.suffix.overflow==='hidden')
        assert.equal(controls.hidden.height,height)
      }
    }
    const afterRun=stage==='after'
    assert.equal(sample.selection.number,afterRun?'2':'1')
    assert.equal(sample.selection.native,'custom')
    assert.equal(sample.suffixEvent.active,afterRun?'suffix':'name')
    assert.equal(sample.suffixEvent.trace.length,afterRun?2:1)
    assert.deepEqual(sample.choices,[false,true,false,true])
    assert.deepEqual(sample.off.actions,[['sound',true,'boolean'],['main',false,'boolean']])
    assert.ok(!sample.reset.fields.sound.checked&&!sample.reset.fields.mainSwitch.checked)
    if(afterRun){
      assert.equal(sample.typed.value,'ok')
      assert.equal(sample.typed.empty,'No preference')
      assert.equal(sample.focus.suffix.shell.shadow,'none')
      assert.equal(sample.off.fields.childSwitch.opacity,'0.6')
      assert.equal(sample.off.fields.childInput.cursor,'not-allowed')
      assert.equal(sample.on.fields.childSwitch.checked,false)
    }
    ;(compare[name]??={})[stage]={
      textSize:f.name.font,bareHeight:f.bare.height,singleLineHeight:f.name.height,
      selectAppearance:[f.native.appearance,f.number.appearance],switchSize:[f.mainSwitch.width,f.mainSwitch.height],thumbSize:f.mainSwitch.thumb.slice(0,2),
      fieldsetDisabledOpacity:sample.off.fields.childSwitch.opacity,selectedNumber:sample.selection.number,emptyLabel:sample.typed.empty,
      suffixHit:base.suffix.hit,focusAfterClick:sample.suffixEvent.active,mark:base.mark,overflow:[base.overflow,narrow.overflow]}
  }
}
assert.equal(rows.length,929)
assert.notEqual(after.forced.media.switchColor,after.forced.media.thumbColor)
assert.equal(after.forced.media.transition,'0s')
const summary={scope:after.scope,browser:after.browser,sources,showcase:{frames:sample.frames.length,passed:sample.passed,fontAndColorPairs:sample.preferences.length},
  images:50,measurementRows:rows.length-1,compare,
  changedInputs:after.sources.filter(item=>!before.sources.some(x=>x.file===item.file&&x.sha256===item.sha256)).map(x=>x.file)}
json('summary.json',summary)
csv('measurements.csv',rows)
const list=files.sort().map(file=>({file,sha256:sha(read(file))}))
json('manifest.json',{files:list})
console.log(JSON.stringify({files:list.length,images:summary.images,rows:summary.measurementRows,showcase:summary.showcase,sources},null,2))

