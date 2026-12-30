'use strict'
// 在此目录内重建离线横向对照。浏览报告无需 Node 或网络。
const fs=require('node:fs'),p=require('node:path'),read=n=>JSON.parse(fs.readFileSync(p.join(__dirname,n),'utf8'))
const inv=read('inventory.json'), live=read('render/electron.json').frames
const panels=read('workbench/run-YLlCVv/buttons.json').frames
const settings=read('settings/measure.json').result
const ct=read('close/controls/report.json').observations
const pic=(src,label,meta,crop=null,scale=1.8)=>({src,label,meta,crop,scale})
const cut=(name,label,meta,state='base',theme='light')=>{
 const b=ct.find(n=>n.m==='zh-'+theme+'-comfortable'&&n.name===name).base
 const w=b.width+12
 return pic('close/controls/zh-'+theme+'-comfortable-'+name+'-'+state+'.png',label,meta,[Math.round(46-w/2),13,w,42])
}
const set=(key,label,meta,theme='light',state='default')=>pic('settings/archive/'+settings.find(r=>r.theme===theme&&r.density==='comfortable'&&r.key===key).states[state].image,label,meta,key==='usage'?[3,2,36,38]:null)
const nav=(label,meta,title=label)=>{
 const x=live.find(n=>n.name===label&&n.theme==='light'&&n.density==='comfortable'),b=x.base
 return pic('render/'+x.key+'.png',title,meta,[Math.floor(b.x),Math.floor(b.y)-4,102,40])
}
const compose=(surface,mode,action,label,meta)=>pic('composer/screens/'+surface+'-light-comfortable-ready-'+mode+'-'+action+'.png',label,meta,null,.76)
const panel=(view,state,action,label,meta)=>{
 const h=panels.find(x=>x.name===view+'-light-400'&&x.state===state).controls[action]
 return pic('workbench/run-YLlCVv/'+view+'-light-400-'+state+'.png',label,meta,[Math.floor(h.x)-5,Math.floor(h.y)-5,Math.ceil(h.w)+10,h.h+10],1.75)
}
const group=(tag,name,info,path,cards)=>({tag,name,info,path,cards})
const rows=[
 group('优先修复','删除 · 悬停','红色文字叠加深红底，两个主题下都难以辨认。','close/verification/report.json',[
 cut('routineDelete','计划任务 · 常态','42 × 28　透明底'),
 cut('routineDelete','浅色 · 悬停','对比度 1.51 ∶ 1','hover'),
 cut('routineDelete','深色 · 悬停','对比度 1.95 ∶ 1','hover','dark')]),
 group('图标','刷新 · 设置','三个按钮都是 28 × 28，内部用了字符和两种尺寸的图标。','settings/findings.md',[
 set('quota','授权额度','字符 ↻　字号 17'),
 set('gateway','本地网关','RefreshCw　15 × 15'),
 set('usage','使用统计','RefreshCw　14 × 14')]),
 group('图标','更多 · 悬停','都是 28 × 28 和描边 2。图标大小、圆角和悬停底色却不同。','more/measurements.json',[
 pic('more/screens/light-comfortable-chatMore-hover.png','聊天顶栏','Ellipsis 17　圆角 8　浅红底',[6,6,68,68],1.1),
 pic('more/screens/light-comfortable-sideMore-hover.png','侧栏会话','Ellipsis 16　圆角 6　浅灰底',[6,6,68,68],1.1)]),
 group('尺寸','关闭 · X','对话查找和恢复中心可按层级分档。页签关闭缺少悬停反馈。','close/comparison.png',[
 cut('browser','浏览器页签','23 × 22　图标 12　圆角 4'),
 cut('conversation','对话查找','28 × 28　图标 15　圆角 8'),
 cut('recovery','恢复中心','32 × 32　图标 16　圆角 8')]),
 group('描边','导航 · 16 px','三个图标实际边长相同。设置目录把 14 / 2 覆盖为 16 / 1.6。','render/electron.json',[
 nav('新任务','16 × 16　描边 1.8'),nav('活动','16 × 16　描边 2'),nav('设置目录首项','16 × 16　描边 1.6','设置目录 · 通用')]),
 group('局部样式','文字 · 取消与刷新','页面的 span 规则改到了按钮内部。三个按钮外壳字号均为 12。','settings/findings.md',[
 set('cancel','账单对账 · 取消','50 × 28　标签 12　正文色'),
 set('davcancel','WebDAV · 取消','48 × 28　标签 11　灰色'),
 set('retention','数据保留 · 刷新','67 × 28　标签 11　灰色')]),
 group('局部样式','边框 · 刷新','深色悬停。历史和插件的组件属性、类名与尺寸相同。','settings/settings-buttons.png',[
 set('browser','浏览历史','边框 #666666','dark','hover'),
 set('plugin','插件工作台','边框透明','dark','hover'),
 set('ghost','公共组件对照','边框 #3D3D46','dark','hover')]),
 group('局部样式','模型 · 悬停','首页入口缺少同样的底色反馈。主聊天与任务窗已一致。','composer/README.md',[
 compose('home','hover','model','首页','宽 85.5　圆角 0　字号 13.5'),
 compose('chat','hover','model','主聊天','宽 96　圆角 8　字号 13'),
 compose('task','hover','model','独立任务窗','宽 96　圆角 8　字号 13')]),
 group('焦点','发送 · 键盘','图标均为 ArrowUp 18 / 2.2。主窗口叠加了外壳的轮廓线。','composer/compare-light.png',[
 compose('home','tab','send','首页','公共焦点环 + 2 px 外框'),
 compose('chat','tab','send','主聊天','公共焦点环 + 2 px 外框'),
 compose('task','tab','send','独立任务窗','公共焦点环')]),
 group('尺寸','运行 · 测试','两处 Play 均为 14 / 2。建议统一行高与边框，保留必要的文案。','workbench/README.md',[
 panel('diff','idle','run','差异页 · 运行','117 × 28　透明边框'),
 panel('tests','idle','run','测试页 · 运行','30 × 30　灰色边框'),
 panel('tests','idle','refresh','测试页 · 刷新','30 × 30　灰色边框')]),
 group('图标','运行 · 忙碌','同一模拟测试运行时，两个页面使用了不同的等待图标。','workbench/README.md',[
 panel('diff','busy','run','差异页 · 运行中','LoaderCircle　不透明度 0.55'),
 panel('tests','busy','run','测试页 · 运行中','RefreshCw　不透明度 0.5'),
 panel('diff','idle','refresh','差异页 · 刷新','文字按钮　50 × 28')]),
 group('语义','审批 · 拒绝','产品决定保持同等醒目。建议样板跟随产品，区分拒绝和破坏性操作。','approval/README.md',[
 pic('approval/light-comfortable-chat-focus.png','产品审批 · 拒绝','中性　62 × 32　字重 500',[702,36,71,44]),
 pic('approval/light-comfortable-sample-focus.png','开发样板 · 拒绝','危险色　50 × 28　字重 500',[297,359,62,42]),
 pic('approval/light-comfortable-rewind-hover.png','产品回退 · 悬停','危险色　旧样式加灰边',[600,470,100,42])]),
 group('图标','消息 · 悬停','热区同为 28 × 28，描边都为 2。建议让复制也跟随同组尺寸。','more/measurements.json',[
 pic('more/screens/light-comfortable-copy-hover.png','复制','Copy　13 × 13',null,1),
 pic('more/screens/light-comfortable-retry-hover.png','重新生成','RefreshCw　14 × 14',null,1),
 pic('more/screens/light-comfortable-edit-hover.png','编辑','Pencil　14 × 14',null,1)]),
 group('保留','保存 · 内容差异','主色、字号和高度一致。带图标后自然变宽，保留这种差异。','settings/findings.md',[
 set('billing','账单对账','50 × 28　文字'),
 set('webdav','WebDAV','68 × 28　图标与文字'),
 set('primary','公共组件对照','50 × 28　文字')])
]
const more=fs.existsSync(p.join(__dirname,'more/README.md'))
const safeJson=d=>JSON.stringify(d).replaceAll('<','\\u003c').replaceAll('>','\\u003e')
const html=fs.readFileSync(p.join(__dirname,'template.html'),'utf8').replace('/*PAYLOAD*/',()=>safeJson({rows,live,buttons:inv.buttons,summary:inv.summary,more}))
fs.writeFileSync(p.join(__dirname,'review.html'),html)
