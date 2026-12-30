'use strict'
// Run offline against the evidence directory. No application or network access.
const path=require('node:path'),fs=require('node:fs')
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'))
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name+'.json'),'utf8').replace(/^\ufeff/,''))
const desk=k=>read('desktop/'+k+'/electron')
const tests=[],check=(id,label,pass,detail)=>tests.push({id,label,pass:!!pass,detail})
const themes=['light','dark'],both=fn=>themes.every(fn)
const build=read('build'),src=read('source/summary'),app=read('production-current'),kb=desk('keyboard-current')
const frames=Object.fromEntries(kb.frames.map(v=>[v.label,v])),label=id=>frames[id].active.label
const ids=src.registry.settings.map(x=>x.id),has=(xs,ys)=>xs.length===ys.length&&ys.every(y=>xs.includes(y))
const run=key=>{const x=desk(key);return x.finished&&!x.errors?.length&&!x.externalRequestsBlocked&&x.exit===0}
const ok=x=>!!x&&x.contained&&x.over<=1&&x.hit
const send=x=>ok(x)&&!x.disabled&&x.cls.includes('eg-btn')
const sam=t=>desk(t).enabled
const sizes=[1440,1320,1024,800,600,360]
const trace=(t,n)=>sam(t)[n]
const media=themes.flatMap(t=>Object.values(sam(t)))
const old=read('source/before').answer
const hidden=['run-1CpssC','run-giURTD'].map(k=>read('checks/hidden/'+k+'/evidence'))
const dual=['normal','reverse','narrow'].map(k=>read('checks/approval/'+k+'/result'))
const matches=e=>Object.entries(e.sources||e.sha256).filter(([k])=>build.input.sha256[k]).every(([k,v])=>build.input.sha256[k]===v)
check('denial','独立 Electron 双窗隔离拒绝，单窗防重、跨窗一次结算，主进程和桥接接口未改',
  hidden.every(h=>h.result==='passed'&&h.checks.length===33&&h.checks.every(c=>c.pass)&&!h.callsToExecutor&&!h.errors.length&&!h.blocked.length&&matches(h))&&build.input.mainUnchanged&&build.input.ipcUnchanged)
check('late','有序、乱序与窄窗，拒绝、核对、迟到和键盘回焦',
  dual.every((d,i)=>d.result==='passed'&&d.checks.length===[46,47,51][i]&&d.checks.every(c=>c.met)&&!d.executorAttempts&&d.transport.every(c=>c.allow===false)&&!d.errors.length&&matches(d)))
const keys=['home-enabled','chat-enabled','detached-enabled']
const style=x=>[x.box[2],x.box[3],x.radius,x.bg,x.fg,x.svg?.stroke].join('/')
const arrows=a=>a.before.focus===a.before.selected&&a.after.focus===(a.before.focus+1)%a.before.n&&a.after.selected===a.after.focus&&a.restored.focus===a.before.focus&&[a.before,a.after,a.restored].every(s=>s.order.filter(z=>z===0).length===1&&s.order[s.selected]===0)
check('candidate','源码同源，主进程与 IPC 接口未变，8 条命令通过，生产无样板标记',build.input.stableAmongThree&&build.input.mainUnchanged&&build.input.ipcUnchanged&&build.build.runs.length===8&&build.build.runs.every(r=>!r.exitCode)&&!build.build.markerMatches.length&&build.build.componentMatches.length>0&&Object.values(app.demoProbe).every(x=>!x.host&&!x.setter),build.input.rootDigests.workspace)
check('route','15 面板、21 设置入口与旧 office 映射可识别',src.registry.panels.length===15&&ids.length===21&&src.registry.alias)
check('intro','首启 Tab 可达跳过与三个示例，反向回到跳过',label('intro-tab-1')==='先进入工作台'&&new Set([1,2,3,4].map(i=>label('intro-tab-'+i))).size===4&&[1,2,3].every(i=>label('intro-back-'+i)===label('intro-tab-'+(4-i)))&&!frames['intro-exit'].intro)
check('commands','命令面板正反向、方向键与退出回焦',frames['cmd-down'].selected==='app:settings'&&frames['cmd-up'].selected==='app:new-session'&&label('cmd-tab-1')==='新建会话'&&label('cmd-tab-2')==='设置'&&label('cmd-back')==='新建会话'&&!frames['cmd-exit'].cmd&&frames['cmd-exit'].active.tag==='TEXTAREA'&&kb.frames.every(f=>f.focus&&f.events.filter(x=>x.event!=='focusin').every(x=>x.trusted===true)))
const n=desk('narrow').steps
check('home','360 首启、连接和空配置草稿可用，放宽后保留文本',run('narrow')&&[n['intro-360'].cta,n['intro-360'].skip,n['start-360'].action,n['draft-360'].action].every(x=>x.fullyInside&&x.centerHit)&&[360,600,800,1024,1320].every(w=>n[w===360?'draft-360':'default-'+w].draftPreserved),n['start-360'].action)
check('main','两主题首答、手动展开和关闭成果后追问命中，普通答复无误报',both(t=>run(t)&&desk(t).loopback.reply===1&&!desk(t).loopback.other&&!trace(t,'answer-enabled').side&&trace(t,'panel-1320').side&&trace(t,'panel-restored').side&&!trace(t,'chat-enabled').side&&['answer-enabled','panel-1320','chat-enabled'].every(k=>send(trace(t,k))&&trace(t,k).preserved&&!trace(t,k).incorrectFailure&&!trace(t,k).extraInstructions)),{before:old.box,after:trace('light','answer-enabled').box})
check('draft','每主题 18 个位置记录，草稿在调整尺寸后保留，长文本内部滚动',media.length===36&&media.every(ok)&&both(t=>sizes.every(w=>{const x=trace(t,w===1320?'chat-enabled':'chat-'+w);return send(x)&&x.preserved&&x.width===w})&&trace(t,'long-360').scroll&&trace(t,'long-360').draft===1206&&trace(t,'back-1320').preserved&&!trace(t,'panel-auto-600').side&&trace(t,'panel-back-600').preserved))
check('detached','独立窗 1100 和 600 宽输入与发送可用',both(t=>['detached-enabled','detached-narrow'].every(k=>send(trace(t,k))&&trace(t,k).preserved)))
check('send','三处发送同形同色，舒适 32，紧凑 28',both(t=>new Set(keys.map(k=>style(trace(t,k)))).size===1&&keys.every(k=>send(trace(t,k))&&trace(t,k).box.slice(2).every(x=>x===32))&&trace(t,'compact-1320').box.slice(2).every(x=>x===28)),themes.map(t=>style(trace(t,keys[0]))))
check('contrast','三处启用发送图标对比 ≥ 3',both(t=>keys.every(k=>trace(t,k).ratio>=3&&trace(t,k).svg.stroke===trace(t,k).fg)),{before:old.ratio,now:trace('light','answer-enabled').ratio})
check('tab-arrow','两层页签键盘移动、选中、反向恢复与单个顺序焦点',both(t=>Object.values(desk(t).tabs).length===2&&Object.values(desk(t).tabs).every(arrows)))
check('drawer','窄窗抽屉可 Esc 关闭并回焦',both(t=>desk(t).drawer.closed&&desk(t).drawer.focus.includes('desktop-open-sidebar')))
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
const queue=desk('queue'),seq=queue.enabled,stop=seq['running-stop'],save=seq['running-save']
check('queue','360 宽手动保存补充要求，保存与停止按钮均命中且不重叠',run('queue')&&queue.behavior==='manual'&&send(stop)&&send(save)&&[0,1].some(i=>stop.box[i]+stop.box[2+i]<=save.box[i]||save.box[i]+save.box[2+i]<=stop.box[i])&&seq['after-save'].draft===0&&ok(seq['after-save'])&&queue.pending.length===1&&queue.pending[0]&&queue.pendingAfterReply.length===1&&queue.pendingAfterReply[0]&&queue.requestsBeforeRelease===1&&queue.loopback.reply===1,{stop:stop.box,save:save.box,posts:queue.loopback.reply})
check('files','两个本地文档的添加与移除，未发送',queue.attachmentControl?.label==='添加图片或文本文件'&&queue.attachmentControl.hit&&['width','height','size'].every(k=>queue.attachmentControl[k]===32)&&queue.rejectedOutside&&queue.documents===2&&queue.cleared&&['attachments-360','attachments-1320','attachments-cleared'].every(k=>send(seq[k])&&seq[k].preserved)&&queue.loopback.reply===1)
const rt=desk('routes')
check('routing','单厂商按规则收敛，两厂商时三种范围实际选中，保留草稿',run('routes')&&both(t=>desk(t).routing[0].active==='provider'&&desk(t).routing.slice(1).every(x=>x.active===x.requested))&&rt.available===2&&rt.routing.length===4&&rt.routing.every(x=>x.requested===x.active)&&rt.draftKept&&rt.loopback.reply===0&&rt.fallback.other===0,rt.routing)
for(const t of themes){
 const id=t==='light'?'pilot':'pilot-dark',p=desk(id)
 check('search-'+t,'搜索输入、Esc 清空、Esc 关闭与回焦，两种宽度',run(id)&&[p.wideSearch,p.narrowSearch].every(a=>a.initial.focused&&a.typed.value==='查找草稿'&&a.cleared.value===''&&a.cleared.shown&&a.closed.button&&!a.closed.shown))
 check('language-'+t,'语言选择取消、键盘选择、保存并重启，英文设置宽窄检查',p.initial.value==='zh'&&p.fromCancel.value==='en'&&p.restored.value==='zh'&&p.fromKeyboard.value==='en'&&p.relaunched&&p.afterRestart.value==='en'&&p.afterRestart.cls.includes('eg-select')&&p.frames.length===3&&p.frames.every(f=>f.controls.length>0&&f.panels['.settings-pane-content'][4]-f.panels['.settings-pane-content'][6]<=1),p.afterRestart)
 const v=desk('panels-'+t),tabCounts=v.frames.map(f=>{const a=f.controls.filter(c=>c.ax?.role==='tab');return {w:f.width,tabs:a.length,named:a.filter(c=>c.ax.hasName).length,aligned:f.axAligned}})
 check('main-geometry-'+t,'六种宽度，宽窗展开或窄窗自动收起，返回后保持输入与发送可用',run('panels-'+t)&&sizes.every(w=>['responsive-','closed-'].every(prefix=>{const x=v.enabled[prefix+w];return send(x)&&x.width===w&&x.preserved&&(prefix!=='closed-'||!x.side)})),sizes)
 const tools=v.resultTools||[]
 const states=tools.map(({w,before:b,opened:o,closed:c})=>({w,
   valid: [b,o,c].every(x=>x.width===w&&x.headerNamed&&x.groupMatch&&x.over<=1&&x.plain&&x.details)
     &&!b.expanded&&!b.visible&&o.expanded&&o.visible===6&&o.hit&&o.named&&has(o.ids,['diff','files','preview','browser','terminal','tasks'])
     &&!c.expanded&&!c.visible}))
 check('result-tools-'+t,'六种宽度摘要标题唯一、无零值占位和英文状态，六个带名工具可按 Enter 展开并折叠',has(states.map(x=>x.w),sizes)&&states.every(x=>x.valid),states)
 check('tab-names-'+t,'六种宽度成果详情两层页签有可访问名称',has(tabCounts.map(x=>x.w),sizes)&&tabCounts.every(x=>x.tabs===10&&x.named===10&&x.aligned),tabCounts)
}
const history=read('checks/history/current')
check('session-history','23 项会话状态和 18 项侧栏交互，历史重建、乱序、快速点击与焦点',history.total===41&&history.checks.length===41&&!history.mismatches&&history.checks.every(c=>c.matched))
const result={scope:'Windows Electron 正式构建，隔离用户、回环模拟服务、CSS 内容区。仅覆盖列出的页面和交互。',tests,passed:tests.filter(x=>x.pass).length,failed:tests.filter(x=>!x.pass).map(x=>x.id)}
console.log(JSON.stringify(result,null,2))
if(result.failed.length)process.exitCode=1
