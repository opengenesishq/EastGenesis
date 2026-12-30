'use strict'
// Run offline against the evidence directory. No application or network access.
const path=require('node:path'),fs=require('node:fs')
const root=path.resolve(process.argv[2]||path.join(__dirname,'../final'))
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name+'.json'),'utf8').replace(/^\ufeff/,''))
const desk=k=>read('desktop/'+k+'/electron')
const tests=[],check=(id,label,pass,detail)=>tests.push({id,label,pass:!!pass,detail})
const src=read('source/summary')
const themes=['light','dark'],has=(xs,ys)=>xs.length===ys.length&&ys.every(y=>xs.includes(y))
const ids=src.registry.settings.map(x=>x.id)
const run=key=>{const x=desk(key);return x.finished&&!x.errors?.length&&!x.externalRequestsBlocked&&x.exit===0}
const report={}
for(const t of themes){
 const s=desk('settings-'+t),e=desk('expanded-'+t),rows=s.frames.filter(x=>x.name.startsWith('tab-'))
 const selects=[...rows,...e.frames].flatMap(f=>f.controls.filter(c=>c.el==='select').map(c=>({page:f.name,w:f.width,ax:c.ax,aligned:f.axAligned})))
 const overflow=rows.flatMap(f=>['.settings-page','.settings-pane','.settings-pane-content'].map(k=>{const a=f.panels[k];return a?a[4]-a[6]:null}))
 const labels=Object.values(e.labelCheck).flatMap(f=>f.labels||[])
 report[t]={pages:s.tabs.length,views:rows.length,overflowMax:Math.max(...overflow),missing:overflow.filter(x=>x===null).length,axSelects:selects.length,unnamed:selects.filter(x=>!x.ax?.hasName||!x.aligned).map(x=>x.page),focusRestored:s.focusRestored}
 const r=report[t]
 check('settings-'+t,'设置入口、目录与详情，三层外壳横向溢出 ≤ 1 px',run('settings-'+t)&&has(s.tabs,ids)&&rows.length===65&&ids.every(name=>[1320,600,360].every(w=>rows.some(f=>f.name==='tab-'+name&&f.width===w)))&&r.missing===0&&r.overflowMax<=1&&s.focusRestored===s.tabs.at(-1),r)
 check('names-'+t,'默认与展开设置下拉有可访问名称，点击三处标题可聚焦',run('expanded-'+t)&&selects.length>0&&!r.unnamed.length&&labels.length===3&&labels.every(x=>x.focused&&x.control==='SELECT'))
 check('shortcut-'+t,'设置常驻快捷键与实际按键一致，个人菜单关闭回焦',e.platform==='Win32'&&e.ctrlComma&&/^ctrl\+,/i.test(e.menuKey)&&e.menuEsc==='personal-menu')
 check('cancel-'+t,'取消设置恢复开关并保留首页草稿',e.draftKept&&e.localCancel.initial!==e.localCancel.changed&&e.localCancel.restored===e.localCancel.initial)
}
const result={scope:'最终构建包含最后的设置页样式修正。检查两个主题的实际设置页、可访问名称和取消行为。',tests,passed:tests.filter(x=>x.pass).length,failed:tests.filter(x=>!x.pass).map(x=>x.id)}
console.log(JSON.stringify(result,null,2))
if(result.failed.length)process.exitCode=1
