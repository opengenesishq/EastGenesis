'use strict'
// Run on a candidate's fresh output in the same trace schema. This suite does not perform an action in the desktop application.
const fs=require('node:fs'),p=require('node:path')
const root=p.resolve(process.argv[2]||p.join(__dirname,'..')),get=f=>JSON.parse(fs.readFileSync(p.join(root,f+'.json'),'utf8'))
const s=get('surface-summary'),tests=[],test=(id,requirement,met,detail)=>tests.push({id,requirement,met:!!met,detail})
const entries=Object.values(s.themes),each=fn=>entries.length===2&&entries.every(fn)
const pick=(t,k)=>t.send.find(x=>x.key===k),b=q=>q&&q.inFrame&&q.hit&&!q.disabled
test('route','15 个面板、21 个设置入口、旧 office 兼容值均可静态识别',s.source.panelIds.length===15&&s.source.settingsIds.length===21&&s.source.officeAlias,'仍需逐入口确认功能')
test('home','未配置模型的 360 宽默认页主操作完全可用',s.narrow['start-360'].hit&&s.narrow['start-360'].visible===s.narrow['start-360'].action,s.narrow['start-360'])
test('main','已填写追问，1320 × 860 展开和关闭右栏都能看到且命中发送',each(t=>b(pick(t,'answer-enabled'))&&b(pick(t,'chat-enabled'))),entries.map(t=>[pick(t,'answer-enabled').y,pick(t,'chat-enabled').y]))
const insideComposer=['light','dark'].every(theme=>{
 const list=get('surfaces/session-'+theme+'/electron').frames.filter(v=>v.name==='answer'||v.name==='chat')
 return list.length===10&&list.every(v=>{
   const a=v.panels['.composer'],b=v.panels['.composer-send']
   if(!a||!b)return false
   const [x,y,w,h]=b
   return x>=0&&y>=0&&x+w<=v.width&&y+h<=v.height&&x>=a[0]-.1&&y>=a[1]-.1&&x+w<=a[0]+a[2]+.1&&y+h<=a[1]+a[3]+.1
 })
})
test('main-geometry','首答后主窗五宽两种侧栏状态下，发送按钮的矩形留在视口且归属输入区',insideComposer,entries.map(t=>({zeroHeight:t.zeroHeightInMain})))
test('detached','独立窗口 1100 和 600 宽已填追问，发送可用',each(t=>b(pick(t,'detached-enabled'))&&b(pick(t,'detached-narrow'))),entries.map(t=>[pick(t,'detached-enabled').hit,pick(t,'detached-narrow').hit]))
const keys=['home-enabled','chat-tall','detached-enabled']
const styles=t=>keys.map(k=>{const u=pick(t,k);return [u.w,u.h,u.radius,u.bg,u.fg].join(' ')})
test('send','默认同主题三处发送的尺寸、形状和前后景一致',each(t=>new Set(styles(t)).size===1),entries.map(styles))
test('contrast','默认启用发送图标的前后景对比至少为 3',each(t=>keys.every(k=>b(pick(t,k))&&pick(t,k).ratio>=3)),entries.map(t=>keys.map(k=>pick(t,k).ratio)))
test('settings','两种主题下 21 个设置入口外层内容面板横向溢出 ≤ 1 px',each(t=>t.perSetting.length===21&&Object.values(t.overflow).every(w=>Object.keys(w).length===0)),entries.map(t=>t.overflow[360]))
test('names','设置下拉有名称且所测标题可聚焦控件',each(t=>!t.settings.unnamedSelect.length&&!t.settings.expandedUnnamedSelect.length&&t.settings.labelClick.length===3&&t.settings.labelClick.every(q=>q.focused)),entries.map(t=>[t.settings.unnamedSelect.length,t.settings.expandedUnnamedSelect.length]))
test('tab-names','结果页五种宽度保留可访问页签名',each(t=>t.tabs.length===5&&t.tabs.every(q=>q.all>0&&q.unnamed===0)),entries.map(t=>t.tabs.map(q=>[q.width,q.unnamed])))
test('tab-arrow','两层页签均能用右键向后移动一项',each(t=>Object.values(t.arrow).length===2&&Object.values(t.arrow).every(g=>g.after?.focus===(g.before?.focus+1)%g.before.n)),entries.map(t=>Object.values(t.arrow).map(g=>[g.before.focus,g.after.focus])))
const k=s.keyboard.current
test('intro','首启第一个 Tab 到达跳过按钮',k['intro-tab-1']==='先进入工作台',k['intro-tab-1'])
test('commands','命令面板 Tab 可达首项且可继续移动',k['cmd-tab-1']==='新建会话'&&k['cmd-tab-2']==='设置', [k['cmd-tab-1'],k['cmd-tab-2']])
test('shortcut','Windows 默认设置快捷键标注与实际键一致',each(t=>t.settings.platform==='Win32'&&t.settings.ctrlComma&&/^(ctrl|control)\+?,$/i.test(t.settings.menuKey.replace(/\s/g,''))),entries.map(t=>[t.settings.platform,t.settings.menuKey,t.settings.ctrlComma]))
test('cancel','取消通用开关恢复启动值，草稿不丢失',each(t=>t.settings.draftKept&&t.settings.localCancel.initial!==t.settings.localCancel.changed&&t.settings.localCancel.initial===t.settings.localCancel.restored),entries.map(t=>t.settings.localCancel))
const failed=tests.filter(t=>!t.met).map(t=>t.id)
console.log(JSON.stringify({purpose:'只对当前结构做回归筛查。缺陷有意覆盖较多。重构路由或标签结构时更新探针并保留等价场景。不能推算整机完成率。',tests,failed},null,2))
if(failed.length)process.exitCode=1
