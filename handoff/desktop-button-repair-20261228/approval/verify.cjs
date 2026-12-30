'use strict'
// Run from the same built EastGenesis copy as measure.cjs.
const fs=require('node:fs'),crypto=require('node:crypto'),path=require('node:path'),assert=require('node:assert/strict')
const folder=path.resolve(process.argv[2]||__dirname)
const r=JSON.parse(fs.readFileSync(path.join(folder,'measurement.json'),'utf8'))
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
for(const [name,hash] of Object.entries(r.sha256))assert.equal(sha(name.includes('/')?name:path.join(__dirname,name)),hash,name)
for(const name of r.screens)assert.ok(fs.statSync(path.join(folder,name)).size>0,name)
assert.equal(r.errors.length+r.warnings.length+r.blocked.length+r.forbidden.length,0)
assert.equal(r.records.length,96)
const product=r.records.filter(row=>['chat','plan','rewind','routine'].includes(row.mode))
assert.equal(product.length,48)
assert.equal(r.records.filter(row=>row.disabled||row.default.cut||row.default.hover||row.default.focus||!row.hover.hover||!row.focus.focus).length,0)
const affected=product.filter(row=>row.withoutLegacyBorder&&row.withoutLegacyBorder!==row.hover.border)
const key=row=>row.mode+' / '+row.label
const names=[...new Set(affected.map(key))]
for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
 const items=r.records.filter(x=>x.theme===theme&&x.density===density)
 assert.equal(items.length,24)
 const base=items.filter(x=>x.mode==='chat'&&x.i<3)
 assert.equal(base.length,3)
 for(const property of ['height','padding','radius','border','bg','color','font','weight','shadow','outline'])for(const state of ['default','hover','focus'])assert.equal(new Set(base.map(x=>x[state][property])).size,1,'permission '+property+' '+state)
}
const checks=[]
const test=(name,ok,details)=>checks.push({name,ok:!!ok,details})
const neutral=['height','padding','radius','border','bg','color','font','weight','shadow','outline']
const match=(rows,state,properties=neutral)=>properties.every(key=>new Set(rows.map(x=>x[state][key])).size===1)
test('Original .btn:hover declaration does not alter any EG button',affected.length===0,names)
for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
 const id=theme+' '+density
 const g=r.records.filter(x=>x.theme===theme&&x.density===density)
 const main=g.filter(x=>x.mode==='chat'&&x.i<3)
 const sample=g.filter(x=>x.mode==='sample'&&x.i>0)
 const diff=g.find(x=>x.mode==='sample'&&x.i===0)
 const refGhost=g.find(x=>x.mode==='reference'&&x.label==='ghost'),refDanger=g.find(x=>x.mode==='reference'&&x.label==='danger')
 const danger=g.find(x=>x.mode==='delete'&&x.i===2)
 const close=g.find(x=>x.mode==='delete'&&x.i===0)
 const legacy=g.filter(x=>x.mode==='routine'&&x.i===0||x.mode==='rewind'||x.mode==='chat'&&x.i===3)
 const legacyChanged=legacy.filter(x=>x.hover.border!==(x.mode==='rewind'&&x.i===2?refDanger:refGhost).hover.border)
 test(id+' five former legacy hover overrides match EG references',legacy.length===5&&!legacyChanged.length,legacy.map(x=>({label:x.label,border:x.hover.border})))
 test(id+' three sample decisions remain neutral',sample.length===3&&sample.every(x=>x.className.includes('eg-approval__decision')&&!x.className.includes('danger'))&&sample.every(x=>x.default.bg!==danger.default.bg),sample.map(x=>x.label))
 for(const state of ['default','hover','focus']){
  test(id+' '+state+' product and sample have equal priority',match([...main,...sample],state),Object.fromEntries(neutral.filter(key=>!match([...main,...sample],state,[key])).map(key=>[key,[main[0][state][key],...sample.map(x=>x[state][key])]])))
 }
 test(id+' independent delete and read-only diff retain separate semantics',danger.className.includes('eg-btn--danger')&&danger.default.bg===refDanger.default.bg&&diff.className.includes('eg-btn--ghost')&&!diff.className.includes('eg-approval__decision'))
 test(id+' modal close retains EG text sm icon and focus',close.className.includes('eg-btn--text')&&close.className.includes('eg-btn--sm')&&close.className.includes('eg-btn--icon')&&close.focus.focus&&close.label==='关闭对话框'&&Math.abs(close.default.width-close.default.height)<1)
 const n=r.narrow.find(x=>x.theme===theme&&x.density===density)
 test(id+' independent nested theme 360px maintains readable decisions',n.host!==theme&&n.overflow<=1&&n.decisions.length===3&&n.decisions.every(x=>x.visible&&!x.clipped&&!x.style.cut&&!x.style.parentOverflow&&neutral.every(k=>x.style[k]===main[0].default[k])),n.decisions.map(x=>({text:x.text,visible:x.visible,clipped:x.clipped,bg:x.style.bg,font:x.style.font,height:x.style.height})))
 test(id+' diff dialog is read-only and restores keyboard focus',n.dialogTitle.includes('查看差异')&&n.dialogButtons.length===1&&n.dialogButtons[0]==='关闭对话框'&&n.after.status==='待审批'&&n.after.focus==='查看差异'&&n.after.available===3,n.after)
}
for(const [index,actions] of r.defaultActions.entries()){
 const submit=actions.filter(x=>x.className.includes('eg-approval__decision'))
 test((index?'Explicit primary, gold and danger override':'Default approval')+' shares neutral appearance',actions.length===5&&submit.length===3&&match(submit,'style')&&submit.every(x=>!/(danger|primary|gold)/.test(x.className)),submit.map(x=>({name:x.label,className:x.className})))
}
for(const row of r.languages){
 const language=row.input.language||row.input.parentLanguage||row.input.documentLang
 test('Close label and focus in '+JSON.stringify(row.input),row.label===(/^en/i.test(language)?'Close dialog':'关闭对话框')&&row.icon&&row.type==='button'&&row.tab&&row.shiftTab&&row.returned,row.label)
}
const summary={hashes:Object.keys(r.sha256).length,screens:r.screens.length,product:product.length,...r.summary,legacyBorderChanged:affected.length,affected:names,passed:checks.filter(x=>x.ok).length,total:checks.length,failed:checks.filter(x=>!x.ok)}
fs.writeFileSync(path.join(folder,'verified.json'),JSON.stringify({summary,checks},null,2)+'\n')
console.log(JSON.stringify(summary,null,2))
if(summary.failed.length)process.exitCode=1
