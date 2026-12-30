// node collect.cjs --title <title/report.json> or node collect.cjs <run-prefix>
'use strict'
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict')
const crypto=require('node:crypto')
const root=p.resolve(__dirname,'../../..')
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const digest=file=>hash(fs.readFileSync(file))
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const noProblems=doc=>{
 for(const key of ['errors','warnings','requests','network','unexpected','forbidden'])if(key in doc)assert.deepEqual(doc[key],[],key)
}
function validateTitle(doc){
 assert.equal(doc.passed,true)
 noProblems(doc)
 const main=[320,335,336,339,340,344,360,412,475,476,477,480,520,600,680,681,760,900,920,1320]
 const detached=[600,760,900,920,1320]
 const phases=['approval','sync','running','error','starting','idle','idleApproval','idleSync']
 const required=['no warnings, page errors, writes or unexpected requests']
 const matrix=[]
 for(const key of ['main-en-dark','main-zh-light','task-en-light','task-zh-dark']){
  const hosted=key.startsWith('main')
  for(const width of hosted?main:detached)for(const phase of phases)matrix.push([key,width,phase].join('/'))
  for(const suffix of ['short-name-target','untitled','keyboard-focus','full-title','focus-return',
   'touch-full-title','approval-unchanged','more-interactive','more-return','sources-open','split-approval',
   'sources-close',...(hosted?['session-switch']:[])])required.push(key+'/'+suffix)
 }
 assert.equal(doc.checks.length,451)
 assert.equal(doc.cases.length,400)
 assert.deepEqual([...doc.checks].sort(),[...matrix,...required].sort())
 assert.deepEqual(doc.cases.map(c=>[c.key,c.width,c.phase].join('/')).sort(),matrix.sort())
 for(const c of doc.cases){
  assert(c.fits&&c.controlsClear&&!c.overlap&&c.headerHeight<=44&&c.titleWidth>=112&&
   c.standardButton&&c.fullAccessibleName&&c.titleSize==='14px'&&c.statusSize==='12px'&&c.role==='status')
  assert.deepEqual(c.buttons[1],[44,44])
  if(['approval','sync','idleApproval','idleSync'].includes(c.phase))assert.equal(c.spinner,0)
 }
 return {checks:doc.checks.length,states:doc.cases.length,minTitle:Math.min(...doc.cases.map(c=>c.titleWidth)),
  maxHeader:Math.max(...doc.cases.map(c=>c.headerHeight)),mainWidths:main,detachedWidths:detached}
}
function collect(prefix){
 assert(prefix&&/^[A-Za-z0-9_-]+$/.test(prefix))
 const file=n=>p.join(__dirname,prefix+'-'+n)
 const read=n=>json(file(n))
 const commands=read('commands.json'),review=read('review/measurements.json'),edges=read('edges/measurements.json')
 const title=read('title/report.json'),compact=read('compact/report.json'),inventory=read('inventory.json'),buttons=read('buttons.json')
 const sources=read('review/sources.json')
 assert.deepEqual(sources,read('edges/sources.json'))
 assert.equal(review.sourceSHA256,edges.sourceSHA256)
 assert.deepEqual(commands.commands.map(x=>x.name).sort(),['buttons','collapse','compact','edges','inventory','review','settings','tabs','title'])
 for(const item of commands.commands){
  assert(item.code===0&&item.signal===null)
  assert.equal(digest(file(item.name+'.txt')),item.logSHA256)
 }
 const inputs={}
 for(const group of [sources,title.sources,compact.sources,commands.testSources,compact.fixtures]){
  for(const [name,sha] of Object.entries(group)){
   assert.equal(digest(p.join(root,name)),sha,'Source changed: '+name)
   inputs[name]=sha
  }
 }
 assert.equal(digest(p.join(root,'scripts/desktop-task-title-required.cjs')),title.test)
 for(const [name,sha] of Object.entries(title.screenshots))assert.equal(digest(file('title/'+name)),sha)
 for(const [name,sha] of Object.entries(compact.screens))assert.equal(digest(file('compact/'+name)),sha)
 for(const doc of [review,edges,compact,buttons,inventory])noProblems(doc)
 const summary={scope:'Isolated Chromium renderer. Synthetic sessions and IPC. Browser touch emulation only.',
   browser:edges.browser,title:validateTitle(title),inventory:inventory.totals,buttonCases:buttons.cases.length}
 assert.equal(buttons.cases.length,8)
 for(const item of buttons.cases){
  assert.deepEqual(item.sizes.more,[28,16])
  assert.deepEqual(item.sizes.close,[28,15])
  assert.deepEqual(item.sizes.closePanel,[item.density==='compact'?28:32,15])
 }
 for(const [name,n] of [['collapse',29],['tabs',60],['settings',118]]){
  const doc=read(name+'/results.json')
  noProblems(doc)
  assert(doc.passed&&doc.checks.length===n&&doc.checks.every(c=>c.ok),name)
  summary[name]=n
 }
 assert.equal(compact.cases.length,8)
 assert(compact.checks.length===296&&compact.checks.every(c=>c.ok))
 assert(compact.cases.every(c=>c.inspect.typed===422&&c.inspect.chat>=72))
 summary.compact={checks:296,layouts:8,minChat:Math.min(...compact.cases.map(c=>c.inspect.chat))}
 const actions=['more-header','more-sidebar','close-find','close-tab','close-dialog','close-panel']
 assert.equal(review.runs.length,6)
 for(const r of review.runs){
  noProblems(r.audit)
  assert.equal(r.rows.length,18)
  assert.equal(r.actions.length,15)
  assert(r.actions.every(a=>a.focusReturned!==false&&a.opened!==false&&a.entered!==false))
  assert(r.rows.every(y=>y.base.hit&&y.focus.focusVisible&&y.hover.hover&&y.base.integerAxes.join()===y.base.box.map(Math.floor).join()))
  const anchor=r.rows.find(y=>y.name==='more-header')
  for(const name of actions){
   const row=r.rows.find(y=>y.name===name)
   const side=r.coarse?44:28,icon=name.startsWith('more-')?'16px':'15px'
   assert.deepEqual(row.base.box,[side,side])
   assert.deepEqual(row.base.svg,[icon,icon,'2px'])
   assert.equal(row.base.radius,'8px')
   assert.equal(row.hover.bg,anchor.hover.bg)
   assert(row.hover.bg.includes('/ 0.09)'))
   assert.equal(row.focus.outline,anchor.focus.outline)
   assert(row.focus.outline.startsWith('2px solid ')&&row.focus.offset==='-2px'&&row.focus.shadow==='none')
   assert.equal(row.base.opacity,!r.coarse&&name==='more-sidebar'?'0':'1')
  }
 }
 summary.review={samples:review.runs.flatMap(r=>r.rows).length,actions:review.runs.flatMap(r=>r.actions).length}
 assert(edges.passed&&edges.runs.length===4)
 const rows=edges.runs.flatMap(r=>r.rows)
 let touch=0,mouse=0,terminalTouch=0
 for(const run of edges.runs){
  noProblems(run.audit)
  assert.equal(run.audit.closedTabs,7)
  assert.equal(run.audit.dock.commands,0)
  assert.deepEqual(run.rows.map(row=>row.width),[320,344,360,600,760,900,1320])
  for(const row of run.rows){
   assert(row.passed&&row.noSelection&&row.draftIntact&&row.docked.draft===422&&row.docked.chat>=72&&row.docked.gap>=0)
   assert.equal(Math.abs(row.drag.end-row.drag.start),20)
   assert.deepEqual(row.samples.filter(s=>s.name!=='terminal').map(s=>s.name).sort(),[...actions].sort())
   assert.deepEqual(row.samples.filter(s=>s.name==='terminal').map(s=>s.point),run.coarse?['top','bottom','center']:['top'])
   for(const s of row.samples){
    assert(s.hit&&s.overlaps.length===0&&s.events.every(e=>e.trusted&&e.same))
    assert.deepEqual(s.axes,s.box.slice(2))
    if(run.coarse){
     assert.deepEqual(s.axes,[44,44])
     assert.deepEqual(s.events.map(x=>x.type),['pointerdown','touchstart','pointerup','click'])
     touch++
     if(s.name==='terminal')terminalTouch++
    }else{
     assert.deepEqual(s.events.map(x=>x.type),['pointerdown','pointerup','click'])
     mouse++
    }
   }
  }
 }
 summary.edges={layouts:rows.length,drags:rows.length,mouse,touch,terminalTouch,
   minChat:Math.min(...rows.map(x=>x.docked.chat)),minDividerGap:Math.min(...rows.map(x=>x.docked.gap))}
 const outputs={}
 for(const name of fs.readdirSync(__dirname,{recursive:true})){
  const key=name.replaceAll('\\','/'),path=p.join(__dirname,name)
  if(!key.startsWith(prefix+'-')||!fs.statSync(path).isFile()||[prefix+'-summary.json',prefix+'-snapshot.json'].includes(key))continue
  outputs[key]=digest(path)
 }
 summary.sourceSHA256=review.sourceSHA256
 summary.passed=true
 const serialized=JSON.stringify({...summary,inputs,outputs},null,2)+'\n'
 if(fs.existsSync(file('summary.json')))assert.equal(digest(file('summary.json')),hash(serialized))
 else fs.writeFileSync(file('summary.json'),serialized,{flag:'wx'})
 console.log(summary)
 return summary
}
module.exports={validateTitle,collect}
if(require.main===module){
 if(process.argv[2]==='--title')console.log(validateTitle(json(process.argv[3])))
 else collect(process.argv[2])
}

