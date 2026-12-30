'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const read=s=>JSON.parse(fs.readFileSync(path.join(__dirname,s),'utf8').replace(/^\uFEFF/,''))
const composer=read('composer/measurements.json'), more=read('more/measurements.json'), interactions=read('interactions/interactions.json'), side=read('sidebar/after.json')
let hashes={}
for(const data of [composer,more,interactions]) {
  assert.deepEqual(data.changedInputs,[])
  assert.deepEqual(data.errors,[]);assert.deepEqual(data.warnings,[]);assert.deepEqual(data.network,[])
  for(const {name,sha256} of data.sources){
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex'),sha256,name)
    if(name in hashes) assert.equal(hashes[name],sha256,name)
    hashes[name]=sha256
  }
}
for(const [data,n] of [[composer,120],[more,20]]) {
  for(const key of ['controls','hover','tab','hit'])assert.equal(data.summary[key],n,key)
}
assert.deepEqual(interactions.summary.failed,[])
assert.equal(interactions.summary.total,66)
assert.equal(side.mismatches,0);assert.equal(side.total,18)
const comparisons=[]
for(const sample of more.samples){
  const a=sample.buttons.chatMore,b=sample.buttons.sideMore
  for(const key of ['hover','focus']){
    for(const prop of ['dims','radius','svg','opacity','bg','color','shadow'])assert.deepEqual(a[key][prop],b[key][prop],sample.name+' '+key+' '+prop)
  }
  for(const [name,button]of Object.entries(sample.buttons)){
    const icon=['chatMore','sideMore'].includes(name)?16:14
    for(const mode of ['rest','hover','focus']){
      assert.deepEqual(button[mode].dims,[28,28]);assert.equal(button[mode].radius,'8px')
      assert.deepEqual(button[mode].svg.icon,[icon,icon]);assert.equal(button[mode].svg.stroke,'2px')
    }
    assert.ok(button.focus.focus&&button.focus.shadow!=='none')
    assert.equal(button.hover.bg,a.hover.bg)
  }
  const controls=composer.samples.filter(s=>s.theme===sample.theme&&s.density===sample.density).map(s=>s.controls.model)
  assert.equal(controls.length,5)
  const home=controls[0]
  assert.deepEqual(home.rest.dims,[96,sample.density==='compact'?28:32]);assert.equal(home.rest.font[0],'13px');assert.equal(home.rest.radius,'8px')
  for(const action of controls){
    for(const key of ['rest','hover','tab']){
      for(const prop of ['dims','radius','bg','color','shadow','svg'])assert.deepEqual(action[key][prop],home[key][prop],sample.name+' '+key+' '+prop)
    }
    for(const prop of ['font','gap','padding'])assert.deepEqual(action.rest[prop],home.rest[prop])
    assert.ok(action.tab.focus&&action.tab.shadow!=='none')
  }
  comparisons.push({name:sample.name,more:{size:a.rest.dims,icon:a.rest.svg.icon,radius:a.rest.radius,hover:a.hover.bg},messages:{size:sample.buttons.copy.rest.dims,icon:sample.buttons.copy.rest.svg.icon},model:{matches:controls.length,size:home.rest.dims,hover:home.hover.bg,radius:home.rest.radius,font:home.rest.font[0],gap:home.rest.gap,padding:home.rest.padding}})
}
const screens=['composer','more','interactions'].map(s=>fs.readdirSync(path.join(__dirname,s,'screens')).filter(f=>f.endsWith('.png')).length)
assert.deepEqual(screens,[140,40,5])
const shared = {controlPairs:0,statesChecked:0,focusRings:0,fields:['shadow','bg','color','dims','radius','svg','font','padding','gap']}
for(const a of composer.samples)for(const [key,control] of Object.entries(a.controls)) {
  assert.ok(control.tab.focus && (control.tab.shadow!=='none' || /solid/.test(control.tab.outline)),a.name+' '+key+' focus')
  shared.focusRings++
  for(const b of composer.samples.filter(s=>s.name>a.name&&s.theme===a.theme&&s.density===a.density&&s.running===a.running&&s.controls[key])) {
    shared.controlPairs++
    for(const mode of ['rest','hover','tab']){
      shared.statesChecked++
      for(const prop of shared.fields)assert.deepEqual(control[mode][prop],b.controls[key][mode][prop],a.name+' '+b.name+' '+key+' '+mode+' '+prop)
    }
  }
}
for(const s of more.samples)for(const name of ['retry','edit'])for(const mode of ['rest','hover','focus']){
  for(const prop of ['shadow','bg','color','dims','radius','font','padding','gap','opacity','filter'])assert.deepEqual(s.buttons.copy[mode][prop],s.buttons[name][mode][prop],s.name+' '+name+' '+mode+' '+prop)
}
console.log(JSON.stringify({sourceCount:Object.keys(hashes).length,sourceDrift:0,stylesSha256:hashes['src/renderer/src/styles.css'],shared,summary:{composer:composer.summary,more:more.summary,interactions:interactions.summary,sidebar:{total:side.total,mismatches:side.mismatches}},screens,comparisons},null,2))
