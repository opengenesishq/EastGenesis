'use strict'
// Run from project root. Source checks are read-only. Checks recorded evidence, does not drive the app.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict'), crypto=require('node:crypto')
const file=n=>path.join(__dirname,n)
const read=n=>JSON.parse(fs.readFileSync(file(n),'utf8').replace(/^\uFEFF/,''))
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const src=read('source.json'), map={}
function visit(k) {
  if(!fs.existsSync(k))return
  if(fs.statSync(k).isDirectory()) for(const child of fs.readdirSync(k))visit(k+'/'+child)
  else map[k]=hash(fs.readFileSync(k))
}
src.scope.forEach(visit)
assert.equal(hash(Object.keys(map).sort().map(k=>k+'\t'+map[k]+'\n').join('')),src.current,'The measured source snapshot has changed')
assert.equal(src.current,src.build)
const changes=read('changes.json')
for(const x of changes)assert.equal(map[x.path],x.after,x.path)
const desktop=read('render/electron.json')
assert.ok(desktop.finished&&desktop.exit===0&&desktop.checks.every(x=>x.pass)&&!desktop.errors.length)
assert.equal(desktop.frames.length,48)
assert.equal(new Set(desktop.frames.map(x=>x.name)).size,12)
for(const {name,base,hover,focus,density} of desktop.frames){
  assert.ok(base.hit&&hover.hover&&focus.focus&&fs.existsSync(file('render/'+hover.png))&&fs.existsSync(file('render/'+focus.png)),name)
  if(['新任务','活动','设置','设置目录首项','设置目录次项','最近会话搜索'].includes(name))
    assert.deepEqual([base.h,base.iw,base.stroke],[density==='compact'?28:32,16,'1.8px'],name)
  if(name==='清空搜索')assert.deepEqual([base.w,base.h,base.iw,base.stroke],[28,28,15,'2px'])
  assert.notEqual(focus.shadow==='none',focus.outline.includes(' none '),name+' single focus treatment')
}
const close=read('close/after/report.json'),summary=read('close/summary.json')
for(const item of Object.values(summary.runs))assert.equal(item.checks,item.passed)
assert.equal(close.observations.length,48)
for(const {base,hover,focus,name} of close.observations){
  assert.ok(base.hit&&hover.hover&&focus.focus,name)
  const size={conversation:15,document:15,image:15,browser:15,browserAdd:14,dialog:15,settingsClear:15,draftRule:14,recovery:16}[name]
  if(!size)continue
  const side=name==='recovery'&&base.density==='comfortable'?32:28
  assert.deepEqual([base.hitWidth,base.hitHeight,Math.round(base.iw),base.stroke,base.radius],[side,side,size,'2px','8px'],name)
}
const pressed=read('pressed/results/report.json')
assert.ok(pressed.checks.every(x=>x.pass)&&pressed.observations.length===4&&pressed.dialogs.length===4&&!pressed.deleteAttempts.length)
assert.ok(pressed.observations.every(x=>x.ratio>=4.5))
for(const item of [...close.renders,...pressed.renders])assert.equal(map[item.file],item.sha256,item.file)
const nav=read('nav/verification.json'),settings=read('settings/summary.json'),wb=read('workbench/comparison.json')
assert.ok(!nav.sourceDrift&&!nav.summary.interactions.failed.length&&!nav.summary.sidebar.mismatches)
for(const x of nav.comparisons) {
  assert.deepEqual(x.more.size,[28,28])
  assert.deepEqual(x.more.icon,[16,16])
  assert.deepEqual(x.messages.icon,[14,14])
  assert.equal(x.more.radius,'8px')
  assert.equal(x.model.matches,5)
}
assert.equal(settings.total,2658)
assert.ok(!settings.sourceMismatch&&!settings.failures)
const toolbar=read('toolbar/final-LMB2lp/results.json')
assert.ok(toolbar.checks.every(x=>x.pass)&&!toolbar.summary.glyphPixels&&!toolbar.summary.rawOverflow)
for(const [k,v] of Object.entries({...wb.inputs,...toolbar.sources}))assert.equal(map[k],v,k)
assert.ok(wb.checks.every(x=>x.pass)&&wb.result==='passed')
const groups=Object.keys(wb.results).map(folder=>read('workbench/'+folder+'/'+(folder.startsWith('files/')?'report':folder.startsWith('additional/')?'additional':'buttons')+'.json'))
const dual=['normal','reverse','narrow'].map(k=>read('approval/'+k+'/result.json'))
for(const x of [...groups,...dual])assert.ok(x.result==='passed'&&!x.errors.length&&!x.warnings.length)
const approval=read('approval/after/verified.json'), legacy=read('approval/after/comparison.json').status
assert.ok(approval.checks.every(x=>x.ok)&&legacy.remainingGray===0&&legacy.matchedPreviousNeutralizedBorder===20)
const smoke=read('workspace/latest.json'), matrix=read('contracts/buttons.json')
assert.ok(smoke.status==='passed'&&!smoke.providerCalls&&matrix.cases.length===8&&matrix.errors.length===0)
assert.ok(read('forms/fields.json').passed&&read('controls/desktop-settings-controls.json').passed&&read('contracts/eg-approval.log').passed)
const visible=read('contracts/desktop-collapse-controls.log')
const checks=xs=>xs.reduce((n,x)=>n+x.checks.length,0)
const result={source:src.current,files:changes.length,electron:desktop.frames.length,workspace:smoke.checks.length,
  collapseSites:visible.panelSites.length,disclosures:visible.summaries,actionCases:matrix.cases.length,settings:settings.total,
  nav:nav.summary,pairedControls:nav.shared,close:close.observations.length,keyboard:summary.runs['after-keyboard'].passed,
  cancelChecks:pressed.passed,dialogs:pressed.dialogs.length,deleteCalls:pressed.deleteAttempts.length,activeRatios:pressed.observations.map(x=>x.ratio),
  workbench:checks(groups),workbenchComparison:wb.checks.length,toolbar:toolbar.summary,
  approval:approval.summary.passed,legacyBorderCorrections:legacy.matchedPreviousNeutralizedBorder,simulatedTwoPage:checks(dual)}
console.log(JSON.stringify(result,null,2))
if(process.argv.includes('--record'))fs.writeFileSync(file('verification.json'),JSON.stringify(result,null,2)+'\n')
