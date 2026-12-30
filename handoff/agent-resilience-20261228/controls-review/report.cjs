'use strict'
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),assert=require('node:assert/strict')
const [a='release-check',b='release-touch',out]=process.argv.slice(2)
for(const n of [a,b,out].filter(Boolean))assert(/^[a-zA-Z0-9_-]+$/.test(n))
const root=out?path.join(__dirname,out):__dirname
if(out)fs.mkdirSync(root)
const dest=n=>path.join(root,n),load=d=>require('./'+d+'/measurements.json')
const src=load(a),touch=load(b),before=load('complete'),rel=out?'../':''
const cases=src.runs.flatMap(r=>r.rows),actions=src.runs.flatMap(r=>r.actions),all=touch.runs.flatMap(r=>r.rows.flatMap(q=>q.details)),panels=all.filter(x=>x.panel),taps=touch.runs.flatMap(r=>r.actions.filter(q=>q.events)),titles=touch.runs.flatMap(r=>r.actions.filter(q=>q.name==='full-title'))
assert.equal(src.sourceSHA256,touch.sourceSHA256)
for(const stage of [src,touch]){
 assert.equal(stage.warnings.length+stage.errors.length+stage.requests.length,0)
 for(const run of stage.runs)assert(!run.audit.unexpected.length&&!run.audit.mockDock.commands&&!run.audit.mockDock.stop)
}
assert.equal(cases.length,108)
for(const row of cases){
 assert(row.base.hit&&row.focus.focusVisible&&row.focus.focused&&row.hover.hover&&row.focus.opacity==='1'&&(row.focus.shadow!=='none'||row.focus.outline.includes('solid')),row.name)
 assert.deepEqual(row.base.integerAxes,row.base.box)
}
assert.equal(actions.length,90)
for(const e of actions)assert(e.focusReturned!==false&&e.closed!==false&&e.opened!==false&&e.entered!==false)
assert.equal(panels.length,120)
for(const p of panels)for(const pair of [p.integerAxes,p.hitAxes,p.box.slice(2)])assert.deepEqual(pair,[44,44])
for(const btn of all)assert(btn.hit&&!btn.clipped.length&&!btn.collisions.length)
assert.equal(titles.length,10)
for(const t of titles)assert(t.exact&&t.noOverflow&&t.focusReturned)
for(const point of ['top','center','bottom'])assert.equal(taps.filter(q=>q.name===point).length,10)
for(const t of taps){
 assert(t.test&&t.closed&&t.events.every(e=>e.trusted&&e.target.includes('panel-toggle')))
 assert.deepEqual(t.events.map(e=>e.type),['pointerdown','touchstart','pointerup','click'])
}
const manifest=require('./'+a+'/sources.json'), sourceCount=Object.keys(manifest).length
assert.deepEqual(manifest,require('./'+b+'/sources.json'))
const digest=v=>require('node:crypto').createHash('sha256').update(v).digest('hex')
assert.equal(digest(JSON.stringify(Object.entries(manifest))),src.sourceSHA256)
for(const [p,hash] of Object.entries(manifest))assert.equal(digest(fs.readFileSync(path.resolve(__dirname,'../../..',p))),hash,p)
const titleWidths=touch.runs.map(r=>r.rows.filter(q=>q.state==='default').map(q=>[q.width,q.containers.flatMap(c=>c.children).find(c=>c.name.includes('chat-title')).box[2]]))
const summary={sourceCount,allSourceFilesMatched:true,titleWidths,sourceSHA256:src.sourceSHA256,browser:src.browser,measurements:cases.length,normalActions:actions.length,coarsePanels44px:panels.length,terminalTapChecks:taps.length,fullTitleChecks:titles.length,pageErrors:0,externalRequests:0,unexpectedMockCalls:0,limitations:'Offline React with simulated IPC and coarse pointer. Groups overlap. No installation or physical device testing.'}
fs.writeFileSync(dest('summary.json'),JSON.stringify(summary,null,2)+'\n')
const labels={
 'side-collapse':'收起侧栏','side-expand':'展开侧栏','drawer-open':'打开抽屉','drawer-close':'关闭抽屉','open-right':'展开右侧面板','close-right':'收起右侧面板','right-internal':'页签栏内收起','open-bottom':'展开底部面板','close-bottom':'收起底部面板','bottom-internal':'终端栏内收起','archive-open':'展开归档','archive-close':'收起归档','more-sidebar':'侧栏更多','more-header':'顶栏更多','close-find':'关闭查找','close-tab':'关闭页签','close-dialog':'关闭弹窗','close-panel':'关闭任务面板'
}
const csv=[['环境','位置','选择器','按钮类','宽','高','图标','SVG 宽','SVG 高','描边','圆角','初始不透明度','悬停底色','Tab 焦点','轮廓','轮廓偏移','焦点阴影','中心命中','整数水平','整数垂直','半像素水平','半像素垂直']]
for(const r of src.runs)for(const {name,sel,base:s,hover:h,focus:f} of r.rows)csv.push([r.key,labels[name],sel,s.cls,...s.box,s.icon,...s.svg,s.radius,s.opacity,h.bg,f.focusVisible,f.outline,f.offset,f.shadow,s.hit,...s.integerAxes,...s.hitAxes])
fs.writeFileSync(dest('matrix.csv'),'\ufeff'+csv.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n')
const sample=(stage,key,name)=>stage.runs.find(r=>r.key===key).rows.find(row=>row.name===name)
const show=(stage,key,name)=>sample(stage,key,name).base.box.join('×')
const pic=(directory,key,name,mode)=>'<img width="60" height="60" alt="'+labels[name]+'" src="'+rel+directory+'/'+key+'-'+name+'-'+mode+'.png">'
const l='light-comfortable-mouse',d='dark-compact-mouse',t='light-comfortable-touch',u='dark-compact-touch'
const rows=Object.keys(labels).map((name,i)=>{
 const s=sample(src,l,name)
 const coarse=['side-expand','right-internal'].includes(name)?t:u
 const key=name==='side-collapse'?u:['more-sidebar','archive-close'].includes(name)?l:d
 const updated=show(src,coarse,name)!==show(before,coarse,name)
 return '<tr><td><small>'+String(i+1).padStart(2,'0')+'</small>'+labels[name]+'</td><td>'+pic(a,l,name,'hover')+'</td><td>'+pic(a,key,name,'focus')+'</td><td>'+show(src,l,name)+' / '+show(src,d,name)+'</td><td>'+s.base.svg[0].replace('px','')+' / '+s.base.svg[2].replace('px','')+'</td><td>'+(name==='close-panel'?'—':pic('complete',coarse,name,'focus'))+'</td><td>'+pic(a,coarse,name,'focus')+'</td><td class="'+(updated?'up':'')+'">'+(updated?show(before,coarse,name)+' → ':'')+show(src,coarse,name)+'</td><td>'+(s.focus.shadow==='none'?'2 px 内描边':'外圈阴影')+'</td></tr>'
}).join('')
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src '+ "'none'; img-src 'self' file:; style-src 'unsafe-inline'"+'"><title>EastGenesis 公共按钮复核</title><style>*{box-sizing:border-box}body{margin:0;color:#26272a;background:#f6f6f5;font:14px/1.55 "Microsoft YaHei",sans-serif}main{max-width:1230px;margin:auto;padding:30px}header{border-top:4px solid #aa2823;padding-top:14px}b,a{color:#95211b}h1{margin:8px 0;font-size:29px}p{margin:8px 0 18px}a{margin-right:20px}.wrap{overflow:auto;background:white;border:1px solid #ddd}table{border-collapse:collapse;width:100%;min-width:1060px;text-align:center;font-variant-numeric:tabular-nums}th{background:#323438;color:white;padding:12px 4px}td{height:65px;border-bottom:1px solid #e5e6e8;padding:3px 5px}td:first-child{text-align:left;font-weight:600}small{margin:0 12px;color:#898989;font-weight:400}td img{display:block;margin:auto;object-fit:contain}.up{color:#95211b;font-weight:bold}footer{margin-top:16px;color:#505357}section{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}figure{margin:0}figcaption{margin:9px 0}</style><main><header><b>EastGenesis　/　2026.12.29　/　离线实测</b><h1>收缩、展开、更多与关闭</h1><p>触摸时，面板开合按钮统一为 44×44。鼠标下继续按密度显示。终端顶部留出 8 像素后，靠近拖拽条的触摸也能正确收起面板。</p></header><p><a href="matrix.csv">108 条样本</a><a href="'+rel+a+'/measurements.json">计算样式</a><a href="'+rel+b+'/measurements.json">触摸事件</a><a href="'+rel+'README.md">范围与复跑方法</a></p><div class="wrap"><table><thead><tr><th>控件位置</th><th>浅色悬停</th><th>焦点示例</th><th>鼠标舒适 / 紧凑</th><th>图标 / 描边</th><th>触摸改前</th><th>触摸改后</th><th>触摸尺寸</th><th>焦点形式</th></tr></thead><tbody>'+rows+'</tbody></table></div><footer>原始截图按 1∶1 裁切，归档行保留箭头一端。盒子尺寸以 CSS 像素计。触摸对照中，浅色为舒适，深色为紧凑。面板关闭改前截图未拍到焦点，保留计算尺寸。</footer><h2>窄窗长标题</h2><section><figure><img src="'+rel+b+'/light-comfortable-touch-320-default-actual.png" alt="中文窄窗"><figcaption>中文界面 320 px · 标题按钮 '+titleWidths[0].find(v=>v[0]===320)[1]+' px</figcaption></figure><figure><img src="'+rel+b+'/dark-compact-touch-360-default-actual.png" alt="英文窄窗"><figcaption>英文界面 360 px · 标题按钮 '+titleWidths[1].find(v=>v[0]===360)[1]+' px</figcaption></figure></section><p>10 组标题均可打开全文，按 Esc 返回原入口。设备为本机离线 Chrome，使用模拟接口与触摸输入，尚待实体设备复核。</p></main></html>'
fs.writeFileSync(dest('review.html'),html)
async function screenshot(){
 const browser=await require('puppeteer-core').launch({channel:'chrome',headless:true,pipe:true,args:['--disable-background-networking','--disable-sync','--disable-extensions','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{const p=await browser.newPage();await p.setOfflineMode(true);await p.setViewport({width:1240,height:950});await p.goto(pathToFileURL(dest('review.html')).href);assert(await p.evaluate(()=>document.images.length===73&&[...document.images].every(i=>i.naturalWidth>0)));await p.screenshot({path:dest('comparison.png'),fullPage:true})}
 finally{await browser.close()}
}
screenshot().then(()=>console.log(summary)).catch(e=>{console.error(e);process.exitCode=1})

