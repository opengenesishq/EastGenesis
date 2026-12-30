'use strict'
// Read-only recomputation from the supplied JSON traces. No app, access token, or network.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict')
const src=p.resolve(process.argv[2]||p.join(__dirname,'..')),dest=process.argv[3]&&p.resolve(process.argv[3])
const read=f=>JSON.parse(fs.readFileSync(p.join(src,f+'.json'),'utf8').replace(/^\ufeff/,''))
const dump=(f,s)=>fs.writeFileSync(p.join(dest,f),s,{flag:'wx'})
const sum=read('source/summary'),inv=read('source/inventory'),r=read('results'),q=n=>Math.round(n*10)/10
const by=(frames,label,width)=>frames.find(f=>f.name===label&&f.width===width)
const snapshot=(xs,where)=>xs.flatMap(t=>t.controls.filter(where).map(c=>({frame:t.name,width:t.width,index:c.i,tag:c.el,className:c.cls,field:c.field,disabled:c.disabled,name:c.ax?.hasName,height:c.box[3],font:c.font,radius:c.radius})))
const distinct=xs=>[...new Set(xs)]
const srcData={tsx:sum.tsx,ts:sum.ts,parseErrors:sum.parseErrors,uses:sum.egConsumers,components:Object.keys(sum.egExports).length,inDemo:Object.values(sum.egExports).filter(e=>e.sample>0).length,filesWithNative:sum.filesWithNative,native:sum.native,all:sum.nativeTotal,css:sum.css.count,egRead:sum.css.egRead,panelIds:sum.registry.panels.map(k=>k.id),settingsIds:sum.registry.settings.map(k=>k.id),officeAlias:sum.registry.alias}
assert.equal(srcData.all,inv.records.length)
assert.equal(srcData.all,sum.areas.reduce((a,t)=>a+t.total,0))
assert.equal(srcData.all,Object.values(sum.native).reduce((a,b)=>a+b,0))
const out={scope:'Windows, Electron production bundle in isolated profiles. CSS px at emulated scale 1. Counts below are rendered observations, not unique controls. The AX test checks accessible names, not a screen reader. No real authorization.',source:srcData,themes:{}}
for(const theme of ['light','dark']){
 const load=type=>read('surfaces/'+type+'-'+theme+'/electron')
 const [s,c,e,a]=['shell','session','enabled','expanded'].map(load)
 for(const t of [s,c,e,a]){
  assert(t.finished&&t.exit===0&&!t.errors.length&&t.externalRequestsBlocked===0)
  assert(t.frames.every(v=>v.found&&v.axAligned&&v.theme===theme))
 }
 const f=s.frames.filter(x=>x.name.startsWith('tab-'))
 const perSetting=srcData.settingsIds.map(id=>{
  const screens=f.filter(x=>x.name==='tab-'+id)
  assert([1320,600,360].every(w=>by(screens,'tab-'+id,w)))
  return {id,widths:screens.map(z=>z.width),overflow:Object.fromEntries(screens.map(z=>{const d=z.panels['.settings-pane'];return [z.width,d[4]-d[6]]}))}
 })
 const overflow=Object.fromEntries([1320,600,360].map(w=>[w,Object.fromEntries(perSetting.filter(t=>t.overflow[w]>1).map(t=>[t.id,t.overflow[w]]))]))
 const unnamed=k=>snapshot(k,b=>b.el==='select'&&b.ax?.hasName===false)
 const normal=f.filter(t=>t.width===1320)
 const tabs=c.frames.filter(k=>k.name==='answer').map(t=>{
  const ts=t.controls.filter(v=>v.ax?.role==='tab')
  return {width:t.width,all:ts.length,unnamed:ts.filter(v=>!v.ax.hasName).length,unnamedWithCenterHit:ts.filter(v=>!v.ax.hasName&&v.hit).length}
 })
 const follow=c.frames.filter(x=>['answer','chat','detached'].includes(x.name)).map(t=>{
  const b=t.controls.find(v=>v.cls.split(/\s+/).includes('composer-send'))
  assert(b)
  const [x,y,w,h]=b.box
  return {view:t.name,width:t.width,height:t.height,sidebar:t.panels['.sidebar']?.[2]??0,chat:t.panels['.chat']?.[2]??null,tools:t.panels['.workbench-side']?.[2]??0,x,y,w,h,heightInViewport:q(Math.max(0,Math.min(y+h,t.height)-Math.max(y,0))),hit:b.hit,disabled:b.disabled}
 })
 const sends=Object.entries(e.enabled).map(([key,b])=>{const [x,y,w,h]=b.box;return {key,width:b.width,height:b.height,x:q(x),y:q(y),w,h,radius:b.radius,bg:b.bg,fg:b.svg.color,ratio:b.ratio,hit:b.hit,disabled:b.disabled,inFrame:x>=0&&y>=0&&x+w<=b.width&&y+h<=b.height}})
 const settingsStyle=snapshot(normal,b=>b.el==='select'||b.kind==='checkbox'||b.kind==='text'||b.ax?.role==='switch')
 const compactStyles=distinct(settingsStyle.map(t=>[t.tag,t.className,t.height,t.font,t.radius].join('|'))).map(k=>{
  const [tag,cls,height,font,radius]=k.split('|')
  return {tag,cls,height:Number(height),font,radius,examples:distinct(settingsStyle.filter(x=>x.tag===tag&&x.className===cls&&String(x.height)===height&&x.font===font&&x.radius===radius).map(x=>x.frame.slice(4)))}
 })
 out.themes[theme]={
  samples:{shell:s.frames.length,session:c.frames.length,enabled:sends.length,expanded:a.frames.length,observedEgNodes:[...s.frames,...c.frames,...a.frames].reduce((a,b)=>a+b.eg,0)},
  requests:{session:c.loopback,enabled:e.loopback},perSetting,overflow,settings:{unnamedSelect:unnamed(normal),expandedUnnamedSelect:unnamed(a.frames),labelClick:[...a.labelCheck.models.labels,...a.labelCheck.permissions.labels],localCancel:a.localCancel,draftKept:a.draftKept,platform:a.platform,menuKey:a.menuKey,ctrlComma:a.ctrlComma,compactStyles},
  follow,zeroHeightInMain:follow.filter(b=>b.view!=='detached'&&b.heightInViewport===0).length,hitInDetached:follow.filter(b=>b.view==='detached'&&b.hit).length,send:sends,tabs,arrow:e.tabs
 }
}
out.narrow=Object.fromEntries(Object.entries(read('desktop/narrow/electron').steps).filter(([k])=>/^(start|collapsed|expanded|draft)-360$/.test(k)).map(([k,b])=>[k,{side:b.sidebar.w,input:q(b.input.w),action:q(b.action.h),visible:q(b.action.visibleH),hit:b.action.centerHit,draftPreserved:b.draftPreserved}]))
out.keyboard=Object.fromEntries(['prior','current'].map(time=>[time,Object.fromEntries(read('desktop/keyboard-'+time+'/electron').frames.filter(x=>/^intro(-tab-\d+)?$|^cmd(-tab-\d+|-back)?$/.test(x.label)).map(x=>[x.label,x.active.label||x.active.cls]))]))
out.componentTests=r.summary
const link=(s)=>s.split(',').map(v=>'['+v+']('+v+')').join(' · ')
const lines=['# 控件复验逐项结果','','2026 年 12 月 27 日 · 与上一轮比较。三组检查存在重叠，请分开阅读。','',
'主表复用原 36 项。原二轮与原三轮列均用本轮数据复算。补测单列。判定说明见 [第四次复验](../../docs/EastGenesis-DS整改第四次独立复验-20261227.md)。','']
const verdict=x=>x==null?'—':x?'通过':'**未满足**'
for(const [name,list]of [['主表',r.cases],['沿用的补测',r.additional],['本次新增边界',r.extended]]){
 const main=list===r.cases
 lines.push('## '+name+'　'+list.filter(x=>x.pass).length+' / '+list.length,'','| 序号 | 项目 | 场景 | 上次 | '+(main?'原二轮 | 原三轮 | ':'')+'本次 | 证据 |','|---:|---|---|---|'+(main?'---|---|':'')+'---|---|')
 list.forEach((x,i)=>lines.push('| '+(i+1)+' | '+x.id+' | '+x.test.replace(/\|/g,'／')+' | '+verdict(x.previous)+' | '+(main?verdict(x.original)+' | '+verdict(x.asR3)+' | ':'')+verdict(x.pass)+' | '+link(x.evidence)+' |'))
 lines.push('')
}
lines.push('## 本次判读依据','',...r.cases.filter(v=>v.adjustment).map(t=>'- 第 '+t.n+' 项　'+t.adjustment),'','组件回调、合成模型、原型交互和实际主进程执行各有独立边界。实屏摘要见 [surface-summary.json](surface-summary.json)。','')
const json=JSON.stringify(out,null,2)+'\n'
if(dest){
 fs.mkdirSync(dest,{recursive:true})
 dump('surface-summary.json',json)
 dump('checks.md',lines.join('\n'))
}else process.stdout.write(json)
