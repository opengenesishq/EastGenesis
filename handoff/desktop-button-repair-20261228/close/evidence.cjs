'use strict'
const fs = require('node:fs'),path = require('node:path'),assert = require('node:assert/strict'),crypto=require('node:crypto')
const verify=process.argv.includes('--verify'), checkLive=process.argv.includes('--source')
const beforeDir=process.argv.find(a=>a.startsWith('--before='))?.slice('--before='.length)
const read=f=>fs.readFileSync(path.join(__dirname,f))
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const save=(file,text)=>verify?assert.equal(read(file).toString(),text,file):fs.writeFileSync(path.join(__dirname,file),text)
const jsonSave=(file,data)=>save(file,JSON.stringify(data,null,2)+'\n')
const csvSave=(file,rows)=>save(file,'\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
const png=(file,w,h)=>{
  const b=read(file)
  assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
  assert.equal(b.readUInt32BE(16),w,file)
  assert.equal(b.readUInt32BE(20),h,file)
}
const files=['README.md','check.cjs','confirm.cjs','keyboard.cjs','fixture.tsx','compare.ps1','comparison.png','evidence.cjs','measurements.csv','menu-icons.csv','summary.json']
const data={scope:'离线 React，合成会话，模拟主进程。仅测外观、命中、悬停和键盘归焦。',runs:{},stages:{},viewport:[1320,820]}
const controls=['conversation','document','image','recovery','browser','browserAdd','dialog','routineDelete','settingsClear','settingsBack','draftRule','settingsCancel']
const closeNames=['conversation','document','image','recovery','browser','dialog','settingsClear']
const modes=['zh-light-comfortable','en-dark-compact','zh-dark-comfortable','en-light-compact']
const states=['base','hover','focus']
const cols=['stage','m','name','state','sel','cls','buttonType','title','label','text','theme','density','lang','width','height','hitWidth','hitHeight','hit','visible','cx','cy','icon','iw','ih','stroke','radius','fontSize','fg','bg','border','outline','offset','shadow','active','hover','focus','edge','ring','effectiveBg','contrast','screenshot']
const menuCols=['stage','m','id','name','width','height','stroke','attrWidth','attrStroke']
const rows=[cols], menu=[menuCols]
const decode=css=>{
  const match=/^rgb\(([\d, ]+)\)$/.exec(css)
  if(match)return match[1].split(',').map(v=>+v/255)
  const srgb=/^color\(srgb ([\d. ]+)\)$/.exec(css)
  assert.ok(srgb,css)
  return srgb[1].split(/\s+/).map(Number)
}
const lum=c=>decode(c).map(x=>x<=.04045 ? x/12.92 : ((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0)
const ratio=(a,b)=>{const pair=[lum(a),lum(b)].sort((x,y)=>y-x);return (pair[0]+.05)/(pair[1]+.05)}
const get=(dir,expected,screenshots)=>{
  const r=JSON.parse(read(dir+'/report.json'))
  const images=fs.readdirSync(path.join(__dirname,dir)).filter(x=>x.endsWith('.png')).sort()
  assert.equal(images.length,screenshots,dir)
  assert.equal(r.checks.length,expected)
  assert.equal(r.total,expected)
  assert.equal(r.passed,expected)
  assert.ok(r.checks.every(x=>x.pass))
  assert.deepEqual([r.warnings,r.errors,r.unexpected,r.requests],[[],[],[],[]])
  assert.ok(Object.values(r.mockDock).every(n=>n===0))
  assert.ok(r.bridge.every(x=>/^(?:listTaskActivity|getPreparationPermission|listToolCapabilityGrants|getTaskExecutionAuthority|listSessionInputs|getStudioResultSnapshot|copyDocumentAttachment|copyImageAttachment|previewOutboundContext|listBrowserTabs|listRoutineInbox|listProviderHealth)$/.test(x)))
  files.push(dir+'/report.json',dir+'/surface.html',...images.map(file=>dir+'/'+file))
  data.runs[dir]={checks:r.total,passed:r.passed,samples:r.observations.length,images:images.length,clicks:(r.userClicks||r.clicks).length,unexpected:r.unexpected,network:r.requests,errors:r.errors,warnings:r.warnings}
  return r
}
const before=get('before',56,157),after=get('after',56,157),keyboard=get('after-keyboard',112,12)
assert.deepEqual(before.checks.map(x=>x.name),after.checks.map(x=>x.name))
assert.deepEqual(keyboard.renders,after.renders)
assert.deepEqual(keyboard.userClicks,[])
assert.equal(keyboard.observations.length,52)
assert.ok(keyboard.checks[0].detail.coarse&&keyboard.checks[0].detail.touch>0)
for(const entry of keyboard.observations){
  for(const sample of [entry.fromNext,entry.fromPrev]){
    assert.ok(sample.active&&sample.focus&&sample.hitWidth>=28&&sample.hitHeight>=28)
    if(entry.name==='tab-first'||entry.name==='tab-last')assert.deepEqual([sample.offset,sample.shadow,sample.outlinePx],['-2px','none',2])
    else assert.ok(sample.outlinePx===0&&sample.shadow!=='none')
    assert.ok(sample.available>=(sample.shadow==='none'?0:4)-.5)
  }
  if(entry.name.startsWith('tab'))png('after-keyboard/'+entry.m+'-'+entry.name+'.png',1320,820)
}
data.keyboard={samples:keyboard.observations.length,focusDirections:2,boundaries:keyboard.observations.filter(x=>x.boundary).map(x=>({m:x.m,name:x.name,...x.boundary})),touch:keyboard.checks[0].detail,strip:keyboard.checks.filter(x=>x.detail?.tabs===3).map(x=>x.detail)}
assert.equal(data.keyboard.strip.length,4)
assert.ok(data.keyboard.strip.every(x=>x.width===205&&x.scrollWidth>x.clientWidth))
data.browser=after.browser
for(const stage of ['before','after']){
  const r=stage==='before'?before:after,c=get(stage+'-confirm',7,4)
  assert.deepEqual(r.renders,c.renders)
  assert.equal(r.browser,after.browser)
  assert.equal(r.observations.length,48)
  assert.equal(r.userClicks.length,4)
  assert.ok(r.userClicks.every(x=>x.trusted&&x.draftButton&&x.origin==='pointer'&&['添加规则','Add rule'].includes(x.text)))
  assert.deepEqual(c.clicks,[])
  assert.equal(c.observations.length,2)
  const snapshot=stage==='before'?beforeDir:checkLive?process.cwd():null
  if(snapshot){
    for(const s of r.renders){
      assert.ok(s.file.startsWith('src/renderer/src/')&&!s.file.includes('..'))
      assert.equal(sha(fs.readFileSync(path.join(snapshot,s.file))),s.sha256,s.file)
    }
  }
  const d=data.stages[stage]={
    rendererFiles:r.renders.length,sourceIndex:sha(JSON.stringify(r.renders)),samples:48,
    menuIcons:r.menu.length*21,unchangedHover:{},routineContrast:{},ruleContrast:{},dialogLabels:{}
  }
  png(stage+'/context-settings-menu.png',1320,820)
  assert.deepEqual(r.menu.map(x=>x.m),modes)
  for(const {m,icons} of r.menu){
    assert.equal(icons.length,21)
    for(const i of icons){
      assert.deepEqual([i.width,i.height,i.stroke,i.attrWidth,i.attrStroke],stage==='before'?[16,16,'1.6px','14','2']:[16,16,'1.8px','16','1.8'])
      const row={stage,m,...i}
      menu.push(menuCols.map(k=>row[k]))
    }
  }
  for(const key of controls){
    png(stage+'/context-'+key+'.png',1320,820)
    const group=r.observations.filter(x=>x.name===key)
    assert.deepEqual(group.map(x=>x.m),modes)
    for(const o of group){
      const {m,name,sel,base:b,hover:h,focus:f}=o
      assert.ok(!b.hover&&!b.focus&&!b.active&&h.hover&&f.focus&&f.active)
      assert.equal([b.lang,b.theme,b.density].join('-'),m)
      if(sha(read(stage+'/'+b.screenshot.file))===sha(read(stage+'/'+h.screenshot.file)))
        (d.unchangedHover[key]??=[]).push(m)
      if(name==='dialog')d.dialogLabels[m]=b.label
      if(stage==='after'){
        if(name!=='dialog'){
          const z=before.observations.find(x=>x.m===m&&x.name===name).base
          assert.deepEqual([b.label,b.title,b.text,b.disabled,b.buttonType],[z.label,z.title,z.text,z.disabled,z.buttonType])
        }else assert.equal(b.label,b.lang==='en'?'Close dialog':'关闭对话框')
        if(name==='browserAdd'){
          assert.equal(b.label,b.lang==='zh'?'新建标签':'New tab')
          assert.ok(b.icon.includes('lucide-plus')&&b.cls.includes('eg-btn--text'))
          assert.deepEqual([b.width,b.height,b.hitWidth,b.hitHeight,b.iw,b.ih,b.stroke,b.radius],[28,28,28,28,14,14,'2px','8px'])
          assert.equal(h.bg,r.observations.find(x=>x.m===m&&x.name==='browser').hover.bg)
        }
        if(name==='browser'){
          assert.ok(f.outline.startsWith('2px solid ')&&f.offset==='-2px'&&f.shadow==='none'&&f.edge>=-.5)
        }else assert.ok(f.outline.includes(' none ')&&f.shadow.includes(' 4px')&&f.edge>=3.5)
        if(closeNames.includes(name)){
          assert.equal(h.bg,r.observations.find(x=>x.m===m&&x.name==='browser').hover.bg)
          assert.ok(h.bg.includes('/ 0.09)'))
          assert.equal(b.bg,'rgba(0, 0, 0, 0)')
          assert.equal(f.bg,b.bg)
          assert.ok(b.cls.includes('eg-btn--text')&&b.icon.includes('lucide-x')&&b.icon.includes('eg-action-icon'))
        }
      }
      for(const state of states){
        const sample=o[state],{file,clip}=sample.screenshot
        assert.equal(file,m+'-'+key+'-'+state+'.png')
        assert.ok(sample.visible&&sample.hit)
        png(stage+'/'+file,clip.width,clip.height)
        const row={stage,m,name,sel,state,...sample,screenshot:stage+'/'+file}
        if(stage==='after'&&(closeNames.includes(name)||name==='draftRule')){
          const area=name==='recovery'&&b.density==='comfortable'?32:28
          const icon=name==='recovery'?16:name==='draftRule'?14:15
          assert.ok(Math.abs(sample.width-area)<.01&&Math.abs(sample.height-area)<.01)
          assert.ok(Math.abs(sample.iw-icon)<.01&&Math.abs(sample.ih-icon)<.01)
          assert.deepEqual([sample.hitWidth,sample.hitHeight,sample.stroke,sample.radius],[area,area,'2px','8px'])
          if(name==='draftRule')assert.ok(sample.icon.includes('lucide-trash')&&sample.cls.includes('eg-btn--danger'))
        }
        if(name==='routineDelete'||name==='draftRule'){
          const layer=sample.backgrounds[0]
          assert.ok(layer.opacity==='1'&&layer.image==='none')
          row.effectiveBg=layer.bg
          row.contrast=ratio(sample.fg,row.effectiveBg)
          const target=name==='routineDelete'?d.routineContrast:d.ruleContrast
          const values=target[b.theme]??={}
          if(state in values)assert.equal(values[state],row.contrast)
          values[state]=row.contrast
          if(stage==='after')assert.ok(layer.bg===sample.bg&&sample.fg==='rgb(255, 255, 255)'&&row.contrast>=4.5)
        }
        rows.push(cols.map(k=>row[k]))
      }
    }
  }
  for(const item of c.observations){
    const {theme,button,label}=item
    assert.ok(item.count===1&&item.hover&&item.matches)
    assert.equal(button.fg,label.fg)
    assert.deepEqual([button.opacity,label.opacity,label.bg],['1','1','rgba(0, 0, 0, 0)'])
    assert.ok(item.tab.hover)
    const contrast=ratio(label.fg,button.bg)
    assert.ok(Math.abs(contrast-item.ratio)<1e-8&&Math.abs(contrast-d.routineContrast[theme].hover)<1e-8)
    if(stage==='after')assert.ok(item.tab.bg.includes('/ 0.09)')&&contrast>=4.5)
    else assert.ok(item.tab.bg==='rgba(0, 0, 0, 0)'&&contrast<2)
    for(const mode of ['rest','hover'])png(stage+'-confirm/'+theme+'-full-'+mode+'.png',1320,820)
  }
}
assert.equal(data.stages.before.unchangedHover.browser.length,4)
assert.equal(data.stages.before.unchangedHover.draftRule.length,4)
assert.deepEqual(data.stages.after.unchangedHover,{})
assert.equal(rows.length,289)
assert.equal(menu.length,169)
data.totalImages=Object.values(data.runs).reduce((s,d)=>s+d.images,0)
data.measurementRows=rows.length-1
data.menuRows=menu.length-1
data.sourceChanges=after.renders.filter(f=>!before.renders.some(x=>x.file===f.file&&x.sha256===f.sha256)).map(f=>f.file)
png('comparison.png',1330,1216)
csvSave('measurements.csv',rows)
csvSave('menu-icons.csv',menu)
jsonSave('summary.json',data)
const manifest=files.sort().map(file=>({path:file,sha256:sha(read(file))}))
jsonSave('manifest.json',{files:manifest})
console.log(JSON.stringify({files:manifest.length,rows:data.measurementRows,icons:data.menuRows,screenshots:data.totalImages,stages:data.stages},null,2))
