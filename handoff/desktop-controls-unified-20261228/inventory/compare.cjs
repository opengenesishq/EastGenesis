// node compare.cjs FINAL_SCAN_DIRECTORY [NEW_OUTPUT_JSON] [BASELINE_SCAN_DIRECTORY]
'use strict'
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const [finalDir,output,baseDir]=process.argv.slice(2)
if(!finalDir)throw new Error('node compare.cjs FINAL_SCAN_DIRECTORY [NEW_OUTPUT_JSON] [BASELINE_SCAN_DIRECTORY]')
function load(dir){
  const read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8').replace(/^\ufeff/,''))
  for(const [file,sha] of Object.entries(read('output-hashes.json'))){
    if(path.basename(file)!==file)throw new Error('报告名必须是当前目录下的文件')
    const ours=createHash('sha256').update(fs.readFileSync(path.join(dir,file))).digest('hex')
    assert.equal(ours,sha,file+' 摘要不符，请在新目录重新扫描')
  }
  const summary=read('summary.json')
  return {summary,files:read('source-hashes.json'),bare:read('bare-buttons.json'),controls:read('controls.json').filter(x=>x.scope==='product')}
}
const a=load(baseDir||path.join(__dirname,'baseline')), b=load(finalDir)
const from=a.summary.business,to=b.summary.business
const key=row=>JSON.stringify([row.file,row.fn,row.cls,row.role,row.data.slice().sort()])
const keys=rows=>new Set(rows)
const exact=new Set(),possible=new Set()
const tabs=r=>r.role==='tab'?(r.tabIndex!==undefined&&r.keys.includes('onKeyDown')?'显式键盘与焦点索引':r.spread?'展开属性待查':'检查宿主键盘与焦点索引'):undefined
const revision=(r)=>({site:r.site,tag:r.tag,mode:r.mode,variant:r.variant,disabled:r.disabled,tab:tabs(r)})
const compared=a.bare.map(old=>{
  const record={id:old.review.code,action:old.review.label,prior:old.site,group:old.review.group,priorTier:old.review.tier}
  const same=b.bare.filter(r=>r.anchor===old.anchor)
  if(same.length===1&&a.bare.filter(r=>r.anchor===old.anchor).length===1){
    exact.add(same[0].site)
    return {...record,status:'按钮源码匹配',candidates:same.map(revision)}
  }
  let candidates=[]
  if(old.cls||old.data.length){
    const prior=a.bare.filter(r=>key(r)===key(old))
    const hit=b.controls.filter(r=>r.tag==='EGButton'&&key(r)===key(old))
    if(prior.length===1&&hit.length===1)candidates=hit
  }
  if(candidates.length===1){
    const cur=candidates[0]
    if(cur.mode==='bare') possible.add(cur.site)
    return {...record,status:cur.mode==='bare'?'同函数和属性，按钮变化待核':'同函数和属性，疑似迁至标准按钮',candidates:candidates.map(revision)}
  }
  if(old.tokens.includes('workbench-panel-close')){
    const hit=b.controls.filter(r=>r.tag==='PanelBack'&&r.file===old.file)
    if(hit.length===1)return {...record,status:'同文件 PanelBack 待核',candidates:hit.map(revision)}
  }
  const hostMatches=b.controls.filter(r=>r.tag==='EGButton'&&r.file===old.file&&r.fn===old.fn&&r.host===old.host)
  if(hostMatches.length&&hostMatches.length<=5){
    return {...record,status:'仅宿主相同，候选待核',candidates:hostMatches.map(revision)}
  }
  return {...record,status:'无可靠对应，核对删除或重构',candidates:[]}
})
const unreviewed=b.bare.filter(r=>!exact.has(r.site))
const unmatched=unreviewed.filter(r=>!possible.has(r.site))
const count=(rows,get)=>rows.reduce((acc,r)=>{const k=get(r);acc[k]=(acc[k]||0)+1;return acc},{})
function totals(r){
 const j=r.summary.business
 return {
    egButtonStandard:j.buttonModes.standard||0,egButtonBare:j.buttonModes.bare||0,
    ...Object.fromEntries(['EGInput','EGSelect','EGCheck','EGRadio','EGTextarea','EGSwitch','input','textarea','select','button','PanelHeader','PanelBack','PanelClose','PanelRefresh','EGDialogHeader','PanelTabs','PanelToggle'].map(t=>[t,r.summary.usageByScope.product[t]||0])),
    oldButtonClasses:j.legacyClassButtonSites,oldFieldClasses:j.legacyClassFieldSites,iconWithoutName:j.iconsWithoutExplicitLabel.length,
    tabs:j.tabs.count,tabHosts:j.tabs.hostCount,tabHostsWithoutDirectName:j.tabs.withoutDirectHostName.length,tabKeyAndIndex:j.tabs.explicitKeydownAndTabIndex.length,tabControls:j.tabs.explicitControls.length
 }
}
const totalA=totals(a),totalB=totals(b)
const counts=Object.fromEntries(Object.keys(totalA).map(k=>[k,{before:totalA[k],after:totalB[k],delta:totalB[k]-totalA[k]}]))
const changedFiles=[...keys([...Object.keys(a.files),...Object.keys(b.files)])].filter(p=>a.files[p]!==b.files[p])
const results={
 evidence:'直接 JSX 调用点的静态对比。按钮源码匹配不覆盖外层组件、CSS 或依赖变化。其他对应均为复核候选，不自动认定功能已修复。',
 source:{baseline:a.summary.sourceHash,current:b.summary.sourceHash},counts,changedFiles,
 baselineBreakdown:count(compared,r=>r.status),newBareSites:unreviewed.map(revision),bareWithoutCandidate:unmatched.map(revision),
 noExplicitTabKeyPair:to.tabs.noExplicitPair,unnamedTablist:to.tabs.withoutDirectHostName,
 remainingNameChecks:to.iconsWithoutExplicitLabel,comparison:compared
}
assert.equal(compared.length,a.bare.length)
assert.equal(exact.size+unreviewed.length,b.bare.length)
const data=JSON.stringify(results,null,2)+'\n'
if(output){
 fs.writeFileSync(path.resolve(output),data,{flag:'wx'})
 console.log(JSON.stringify({hash:results.source,counts,baselineBreakdown:results.baselineBreakdown,currentUnreviewed:unreviewed.length,currentWithoutCandidate:unmatched.length},null,2))
}else process.stdout.write(data)
