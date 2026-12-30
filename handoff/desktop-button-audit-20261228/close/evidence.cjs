'use strict'
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto')
const verify=process.argv.includes('--verify')
const read=file=>fs.readFileSync(path.join(__dirname,file))
const save=(file,text)=>verify?assert.equal(read(file).toString(),text):fs.writeFileSync(path.join(__dirname,file),text)
const sha=bin=>crypto.createHash('sha256').update(bin).digest('hex')
const json=file=>JSON.parse(read(file))
const files=['README.md','check.cjs','confirm.cjs','fixture.tsx','compare.ps1','comparison.png','evidence.cjs','measurements.csv','summary.json']
const capture=json('controls/report.json'), confirm=json('verification/report.json')
const description={
  purpose:'只读审查采集有效性与基线测量，不代表异常通过验收',
  browser:capture.browser, viewport:[1320,820],
  sources:capture.renders.length, sourceListDigest:sha(JSON.stringify(capture.renders)),
  runs:{}, unchangedHover:{}, hitArea:{}, routineHover:{}
}
assert.equal(capture.renders.length,378)
assert.deepEqual(confirm.renders,capture.renders)
assert.deepEqual(capture.sources,confirm.sources)
assert.equal(capture.browser,confirm.browser)
if(process.argv.includes('--source')){
  for(const {file,sha256} of capture.renders){
    assert.ok(file.startsWith('src/renderer/src/') && !file.includes('..'))
    assert.equal(sha(fs.readFileSync(file)),sha256,file)
  }
  console.log('Confirmed source hashes:',capture.renders.length)
}
const png=(file,w,h)=>{
  const buf=read(file)
  assert.equal(buf.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(buf.readUInt32BE(16),w,file)
  assert.equal(buf.readUInt32BE(20),h,file)
}
png('comparison.png',1392,1288)
for(const [dir,r,expected,expectedPng] of [['controls',capture,47,143],['verification',confirm,4,4]]){
  const screenshots=fs.readdirSync(path.join(__dirname,dir)).filter(x=>x.endsWith('.png')).sort()
  assert.equal(screenshots.length,expectedPng)
  assert.equal(r.checks.length,expected)
  assert.ok(r.checks.every(x=>x.pass))
  assert.equal(r.total,expected)
  assert.equal(r.passed,expected)
  assert.deepEqual([r.warnings,r.errors,r.unexpected,r.requests],[[],[],[],[]])
  assert.ok(r.bridge.every(x=>/^(?:listTaskActivity|getPreparationPermission|listToolCapabilityGrants|getTaskExecutionAuthority|listSessionInputs|getStudioResultSnapshot|copyDocumentAttachment|copyImageAttachment|previewOutboundContext|listBrowserTabs|listRoutineInbox|listProviderHealth)$/.test(x)))
  files.push(dir+'/report.json',...screenshots.map(file=>dir+'/'+file))
  description.runs[dir]={captureChecks:r.total,passed:r.passed,observations:r.observations.length,screenshots:screenshots.length,clicks:(r.userClicks||r.clicks).length,network:r.requests,unexpected:r.unexpected,errors:r.errors,warnings:r.warnings}
}
assert.equal(capture.userClicks.length,4)
assert.ok(capture.userClicks.every(x=>x.trusted&&x.origin==='pointer'&&x.cls==='eg-btn eg-btn--ghost eg-btn--sm btn btn-ghost btn-sm'&&!x.label))
assert.deepEqual(confirm.clicks,[])
assert.equal(capture.observations.length,44)
const cols=['m','name','state','sel','cls','buttonType','title','label','text','theme','density','lang','width','height','hitWidth','hitHeight','hit','visible','cx','cy','icon','iw','ih','stroke','radius','fontSize','fg','bg','border','outline','offset','shadow','active','hover','focus','overflow','screenshot']
const rows=[cols.join(',')], quote=v=>'"'+String(v??'').replaceAll('"','""')+'"'
const controls=['conversation','document','image','recovery','browser','dialog','routineDelete','settingsClear','settingsBack','draftRule','settingsCancel']
const modes=['zh-light-comfortable','zh-dark-comfortable','en-light-compact','en-dark-compact']
for(const key of controls){
  png('controls/context-'+key+'.png',1320,820)
  const set=capture.observations.filter(x=>x.name===key)
  assert.deepEqual(set.map(x=>x.m).sort(),[...modes].sort())
  const same=[]
  for(const obs of set){
    const {m,name,sel,base:b,hover:h,focus:f}=obs
    assert.ok(!b.hover&&!b.focus&&!b.active&&h.hover&&f.focus&&f.active)
    assert.equal([b.lang,b.theme,b.density].join('-'),m)
    if(sha(read('controls/'+b.screenshot.file))===sha(read('controls/'+h.screenshot.file)))same.push(m)
    const areas=description.hitArea[name]??={}
    areas[m]={hitWidth:b.hitWidth,hitHeight:b.hitHeight,svgWidth:b.iw,svgHeight:b.ih,radius:b.radius,label:b.label||b.text}
    for(const state of ['base','hover','focus']){
      const sample=obs[state],{file,clip}=sample.screenshot
      assert.equal(file,m+'-'+key+'-'+state+'.png')
      assert.ok(sample.visible&&sample.hit)
      png('controls/'+file,clip.width,clip.height)
      const row={m,name,state,sel,...sample,screenshot:'controls/'+file}
      rows.push(cols.map(col=>quote(row[col])).join(','))
    }
  }
  if(same.length)description.unchangedHover[key]=same
}
for(const key of ['browser','draftRule'])assert.equal(description.unchangedHover[key].length,4)
for(const item of Object.values(description.hitArea.browser))assert.deepEqual([item.hitWidth,item.hitHeight,item.svgWidth],[23,22,12])
assert.equal(confirm.observations.length,2)
const decode=css=>{
  const match=/^rgb\(([\d, ]+)\)$/.exec(css)
  if(match)return match[1].split(',').map(v=>+v/255)
  const srgb=/^color\(srgb ([\d. ]+)\)$/.exec(css)
  assert.ok(srgb)
  return srgb[1].split(/\s+/).map(Number)
}
const lum=c=>decode(c).map(x=>x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0)
for(const obs of confirm.observations){
  assert.ok(obs.count===1&&obs.hover&&obs.matches)
  assert.equal(obs.button.fg,obs.label.fg)
  assert.equal(obs.button.opacity,'1')
  assert.equal(obs.label.opacity,'1')
  assert.equal(obs.label.bg,'rgba(0, 0, 0, 0)')
  assert.ok(obs.tab.hover&&obs.tab.bgHover===''&&obs.tab.bg==='rgba(0, 0, 0, 0)')
  const pair=[lum(obs.label.fg),lum(obs.button.bg)].sort((a,b)=>b-a)
  const ratio=(pair[0]+.05)/(pair[1]+.05)
  assert.ok(Math.abs(ratio-obs.ratio)<1e-8&&ratio<2)
  description.routineHover[obs.theme]={foreground:obs.label.fg,background:obs.button.bg,contrast:ratio,reference:4.5,meetsThreshold:ratio>=4.5}
  const repeats=capture.observations.filter(x=>x.name==='routineDelete'&&x.hover.theme===obs.theme)
  assert.equal(repeats.length,2)
  assert.ok(repeats.every(x=>x.hover.fg===obs.label.fg&&x.hover.bg===obs.button.bg))
  for(const state of ['rest','hover'])png('verification/'+obs.theme+'-full-'+state+'.png',1320,820)
}
assert.equal(rows.length,133)
description.dataRows=rows.length-1
save('measurements.csv','\ufeff'+rows.join('\r\n')+'\r\n')
save('summary.json',JSON.stringify(description,null,2)+'\n')
const manifest=files.sort().map(file=>({path:file,sha256:sha(read(file))}))
save('manifest.json',JSON.stringify({files:manifest},null,2)+'\n')
console.log(JSON.stringify({files:manifest.length,runs:description.runs,unchangedHover:description.unchangedHover,contrast:description.routineHover}))
