'use strict'
// From a project copy with puppeteer-core and Chrome installed, run node <path to this file>.
const fs = require('node:fs'), path = require('node:path'), {pathToFileURL} = require('node:url')
const pp = require('node:module').createRequire(path.resolve('package.json'))('puppeteer-core')
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8').replace(/^\uFEFF/,''))
const save = (name,text) => fs.writeFileSync(path.join(__dirname,name),text)
const screenshot = (src,alt,w,h,x=0,y=0,scale=1) =>
  '<a class="shot" title="打开原图" href="'+src+'" style="width:'+w*scale+'px;height:'+h*scale+'px"><img alt="'+alt+'" src="'+src+'" style="transform:scale('+scale+') translate(-'+x+'px,-'+y+'px)"></a>'
function pair(old,dir,params,other=params) {
  return [screenshot('before/'+old,'修前',...params),screenshot(dir+'/'+old,'修后',...other)]
}
function close(name,mode='light',scale=1.6) {
  const file='zh-'+mode+'-comfortable-'+name+'-hover.png'
  return ['before','after'].map(stage=>screenshot('close/'+stage+'/'+file,stage,54,40,19,14,scale))
}
const join=(a,b)=>a.map((v,i)=>v+b[i])
const more=position=>pair('light-comfortable-'+position+'More-hover.png','nav/more/screens',[68,68,6,6,.91])
const glyph = stage => screenshot('toolbar/final-LMB2lp/comparison/'+stage+'-5x.png',stage,258,106,258,6,.78)
const rows=[
  ['计划任务 · 删除','悬停　浅色 / 深色',join(close('routineDelete','light',1.48),close('routineDelete','dark',1.48)), '白字配深红底','浅色对比度 1.51 → 7.16<br>深色对比度 1.95 → 7.21'],
  ['更多 · 两处并排','悬停　顶栏 / 侧栏',join(more('chat'),more('side')), '图标 16，圆角 8','两个按钮均为 28 × 28<br>同一悬停色叠在各自底色上'],
  ['浏览器 · 关闭页签','悬停　浅色',close('browser'),'点击区 23 × 22 → 28 × 28','关闭图标 12 → 15，描边 2<br>滚动区域的焦点框向内绘制'],
  ['配额 · 刷新','默认　浅色',pair('light-comfortable-quota-default.png','settings/archive',[42,42,0,0,1.52]), '字符箭头改为统一图标','与网关、用量和插件相同<br>图标 14，描边 2，点击区 28 × 28'],
  ['WebDAV · 取消','默认　浅色',pair('light-comfortable-davcancel-default.png','settings/archive',[62,43,0,0,1.5],[64,43,0,0,1.5]), '灰色小字恢复为正文色','字号 11 → 12，宽 48 → 50<br>与账单页的取消按钮一致'],
  ['首页 · 选择模型','悬停　浅色',pair('home-light-comfortable-ready-hover-model.png','nav/composer/screens',[194,80,6,11,.89],[197,80,15,11,.89]), '同文案宽度 85.5 → 96','圆角 0 → 8，与聊天和任务窗<br>共用同一套悬停及聚焦样式'],
  ['浏览器 · 英文标签','浅色　字母下沿局部放大',[glyph('before'),glyph('after')],'保留字母 g 的下沿','工具栏按钮高度仍为 28<br>8 组中英文字形对照通过'],
  ['设置目录 · 通用','键盘焦点　Electron',pair('settings-light-comfortable-1-focus.png','render',[244,46,0,0,.88]), '导航描边 1.6 → 1.8','与新任务、活动同为 16 像素图标<br>舒适高 32，紧凑高 28'],
  ['语音 / 清空搜索','键盘焦点　Electron',join(pair('home-light-comfortable-4-focus.png','render',[46,46,0,0,1.43]),pair('search-dark-compact-0-focus.png','render',[42,42,0,0,1.43])),'去掉叠加的外轮廓','常规模式只绘制一套焦点环<br>系统强制配色时保留可见轮廓']
]
const paths=[
  ['消息和模型','nav/control-comparison.png','nav/README.md'],
  ['关闭和移除','close/comparison.png','close/README.md'],
  ['设置和插件','settings/settings-before-after.png','settings/findings.md'],
  ['工作台','workbench/files/run-pjhYFK/diff-narrow.png','workbench/README.md'],
  ['审批与回退','approval/overview.png','approval/README.md'],
  ['桌面实屏','render/settings-light-comfortable.png','render/electron.json']
]
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>EastGenesis · 桌面按钮修前与修后</title><style>'+
'*{box-sizing:border-box}body{margin:0;color:#212327;background:#f3f4f6;font:14px/1.55 "Microsoft YaHei",sans-serif}main{width:min(100%,1060px);margin:22px auto}#hero,section{background:white;padding:26px 32px}h1{margin:3px 0 8px;font-size:28px;letter-spacing:-.5px}p{margin:0;color:#575d67}small{font-size:12px;color:#585f6b}header{border-left:4px solid #c71919;padding-left:16px;margin-bottom:20px}header b{font-size:12px;letter-spacing:.8px;color:#aa1818}.row{display:grid;grid-template-columns:21% 24% 24% 31%;align-items:center;border-bottom:1px solid #e6e8ec;min-height:91px}.row>div{padding:8px 12px;min-width:0}.row strong,.row small{display:block}.row strong{font-size:15px;margin-bottom:3px}.row .meta{padding-left:22px}.shot{display:inline-block;flex:none;overflow:hidden;position:relative}.shot img{position:absolute;transform-origin:top left;left:0;top:0}.shot:hover,.shot:focus-visible{outline:2px solid #a82821;outline-offset:1px}.pair{display:flex;gap:8px;align-items:center;justify-content:center}#hero .head{min-height:36px;background:#f0f2f5;font-weight:600}.head div:nth-child(3){color:#086143;background:#e0f3ea}footer{margin-top:16px;color:#5c6169;font-size:12px}a{color:#12624e}section{margin-top:18px}h2{font-size:19px;margin:0 0 12px}.links{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.links div{background:#f3f5f7;padding:12px}.links b{display:block}.links a{margin-right:14px;font-size:13px}section p{margin-top:14px}'+
'@media(max-width:940px){main{margin:0 auto}#hero,section{padding:18px 12px}.row{grid-template-columns:1fr 1fr;padding:12px 0}.row>div:first-child,.row .meta{grid-column:1/-1;padding:4px 6px}.head>div:first-child,.head>div:last-child{display:none}.head{padding:0}.row>div.pair{padding:6px 0}.row small br{display:none}.row small br:after{content:" "}.links{grid-template-columns:1fr 1fr}.row .meta small br{display:block}.head{position:sticky;top:0;z-index:1}h1{font-size:23px}}@media(max-width:500px){.pair .shot{zoom:.71} .links{grid-template-columns:1fr}}@media(max-width:339px){.pair .shot{zoom:.6}}@media print{body{background:#fff}main{margin:0}.row{break-inside:avoid}}'+
'</style><main><article id="hero"><header><b>EastGenesis　/　桌面端　·　2026.12.28</b><h1>桌面公共按钮整改对照</h1><p>每行使用相同的放大比例，标注为实测 CSS 像素。点击截图可看原图。</p></header>'+
'<div class="row head"><div>位置与状态</div><div class="pair">修前</div><div class="pair">修后</div><div class="meta">实测变化</div></div>'+
rows.map(([name,state,[left,right],label,desc])=>'<div class="row"><div><strong>'+name+'</strong><small>'+state+'</small></div><div class="pair">'+left+'</div><div class="pair">'+right+'</div><div class="meta"><strong>'+label+'</strong><small>'+desc+'</small></div></div>').join('')+
'<footer>前七行来自 Chrome 离线渲染的产品组件，末两行来自 Electron 隔离生产构建。使用合成数据和临时用户。图标描边为 SVG 的 stroke-width 值。</footer></article>'+
'<section><h2>按页面查看原图和复验记录</h2><div class="links">'+paths.map(([n,p,f])=>'<div><b>'+n+'</b><a href="'+p+'">查看截图</a><a href="'+f+'">复验记录</a></div>').join('')+
'</div><p><a href="README.md">完整说明</a>　<a href="verification.json">数据校验</a>　<a href="changes.json">改动清单</a>　<a href="pressed/README.md">取消删除</a>　<a href="toolbar/README.md">浏览与调试</a></p></section></main></html>'
save('review.html',html)
;(async()=>{
 const browser=await pp.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 try{
  const page=await browser.newPage()
  await page.setOfflineMode(true)
  await page.goto(pathToFileURL(path.join(__dirname,'review.html')).href)
  const results=[]
  for(const width of [1320,1024,800,600,520,360,320]){
   await page.setViewport({width,height:990,deviceScaleFactor:1})
   const x=await page.evaluate(async()=>{
    const images=Array.from(document.images)
    await Promise.all(images.map(i=>i.decode()))
    await document.fonts.ready
    return {images:images.length,width:innerWidth,scroll:document.documentElement.scrollWidth,bad:[...document.querySelectorAll('.pair')].filter(e=>e.scrollWidth>e.clientWidth+1).length}
   })
   if(width===1320)await (await page.$('#hero')).screenshot({path:path.join(__dirname,'comparison.png')})
   results.push(x)
  }
  console.log(results)
  if(results.some(x=>x.bad||x.width!==x.scroll))throw Error('report overflow')
  save('layout.json',JSON.stringify(results,null,2)+'\n')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
