'use strict'
// Independent R4 rereading. Preserve R2 and R3 scorers unmodified. This command only reads supplied JSON.
const fs=require('node:fs'),p=require('node:path'),{spawnSync}=require('node:child_process')
const dir=p.resolve(process.argv[2]||p.join(__dirname,'..')), read=f=>JSON.parse(fs.readFileSync(p.join(dir,f+'.json'),'utf8').replace(/^\ufeff/,''))
const old=read('prior-r3'),run=spawnSync(process.execPath,[p.join(__dirname,'r3-original.cjs'),dir],{encoding:'utf8',windowsHide:true})
if(![0,1].includes(run.status)||!run.stdout)throw Error('Legacy scorer failed '+run.stderr)
const base=JSON.parse(run.stdout),g=read('layers-front'),d=read('dialogs'),e=read('entry'),f=read('component'),ed=read('edges'),first=read('entry-first'),common=read('controls')
const flow=[360,1320].map(w=>read('chain-'+w).eventsByStep),st=d.states,rows=base.cases
if(!g.complete||!ed.counts||ed.errors.length||ed.blocked||rows.length!==36||base.additional.length!==24)throw Error('Incomplete capture')
const cases=rows.map((v,i)=>{
 const prev=old.cases[i]
 if(v.n!==prev.n||v.id!==prev.id||v.test!==prev.test)throw Error('Mismatched R3 case')
 return {...v,previous:prev.pass,asR3:v.pass}
})
const adjust=(i,pass,evidence,adjustment)=>Object.assign(cases[i-1],{pass:!!pass,evidence,adjustment})
const once=t=>t.hosts===1&&t.showcases===1&&t.flag===true,off=t=>t.hosts===0&&t.showcases===0
const visible=Object.values(g.actualVisibility||{}).length===8&&Object.values(g.actualVisibility).every(s=>s.focused&&s.visible==='visible')
const reopened=visible&&g.reloadObserved.events.length===1&&g.reloadObserved.events[0].every(Boolean)&&once(g.entry.shortcutAfterReload)
const loops=[1320,360].every(w=>[1,2,3].every(k=>once(g.entry['open'+w+'-'+k])&&off(g.entry['close'+w+'-'+k])&&once(e.entry['open'+(w===1320?'':'360-')+k])&&off(e.entry['close'+(w===1320?'':'360-')+k])))
adjust(2,reopened&&once(first.entry.shortcutCold)&&once(first.entry.setTrueAfterLoad)&&once(g.entry.shortcutCold),'entry-first.json,layers.json,layers-front.json','保留重载后窗口隐藏且未收到键事件的试跑。用新配置复跑，确认窗口可见、有焦点并收到受信按键。')
adjust(3,reopened&&loops&&g.afterLoops.events.length===13&&g.afterLoops.events.every(a=>a.every(Boolean))&&once(e.entry.repeatedRequests)&&off(e.entry.rapidClose),'entry.json,layers-front.json','前台两宽各三次，辅以独立焦点模拟的循环与快速开关。')
const usable=r=>r.buttons.filter(b=>!b.disabled).map(b=>b.text)
const hasAll=r=>['仅本次允许','拒绝'].every(k=>usable(r).includes(k))
const settledClean=Object.keys(ed.settled).length===4&&Object.values(ed.settled).every(r=>!usable(r).some(v=>/允许|拒绝/.test(v)))
adjust(9,cases[8].asR3&&settledClean,'component.json,edges.json','纯决定正常。另传 onDiff 时，已批准、已拒绝、已过期、失败的页面仍有可聚焦的提交按钮。点击后被保护函数拦下。')
const settledDemo=x=>x.every(v=>v==='查看差异')
adjust(11,[2,3,4].every(i=>st['decision'+i].status===(i===4?'已拒绝':'已批准')&&settledDemo(st['decision'+i].enabled))&&flow.every(s=>s.refusal.status==='已拒绝'&&s.once.status==='已批准'&&s.timed.status==='已批准'&&s.once.log.includes('仅本次')&&s.timed.log.includes('限时')&&['refusal','once','timed'].every(k=>settledDemo(s[k].available))),'dialogs.json,chain-360.json,chain-1320.json','按样板的提交型决定计数。保留只读查看差异符合本轮要求。')
adjust(12,cases[11].asR3&&flow.every(s=>['escape','explicitClose','secondClose','refusalReset','onceReset','timedReset'].every(k=>s[k].status==='待审批'&&s[k].available.length===4)),'dialogs.json,chain-360.json,chain-1320.json','重置后四项均能操作，三条路径可连续验证。')
adjust(14,!base.summary.focusLeakEvents.length&&[1,2,3].every((i,j)=>g.actions['introTab'+i].active===['取消','删除','关闭对话框'][j])&&g.actions.introBack.active==='删除','focus-trace.json,layers-front.json,dialogs.json','沿用 R3 的按键过程标准。不能只检查焦点最终留在弹窗里。')
adjust(17,cases[16].asR3&&f.focus.nestedOpen.modals.length===2&&f.focus.nestedEscape.modals.length===1&&f.focus.nestedEscapeAgain.modals.length===0,'component.json','此项只验层数与上层区域。返回具体触发点另计。')
const add=base.additional.map((v,i)=>({...v,index:i+1,previous:old.additional[i].pass}))
add[0].pass=reopened&&loops
add[0].evidence='layers-front.json'
add[5].test='缺少可选回调时无可用决定'
add[6].test='旧调用方只换对象和标题，不传 requestId 时也能切换到下一操作'
add[6].evidence='component.json,edges.json'
add[6].pass=add[6].pass&&hasAll(ed.switches.noid[2])
add[8].pass=g.actions.cancelBeforeDiff.allow===4&&g.actions.cancelBeforeDiff.active==='删除示例（独立弹窗）'&&g.actions.cancelBeforeDiff.onboarding
add[8].evidence='layers-front.json'
const more=[]
const addRisk=(id,test,pass,evidence)=>more.push({id,test,pass:!!pass,evidence})
const changes=ed.switches.stale
addRisk('DS-02','显式请求标识 A 切 B 可用。调用方按 ID 回写 A 时，B 仍可单独决定',hasAll(changes[2])&&hasAll(changes[3])&&changes[3].request==='B'&&ed.counts.staleB===1,'edges.json')
addRisk('DS-02','尚未结算的 A 切到 B 再切回 A，原决定不重复回调',ed.counts.swappedA===1,'edges.json')
addRisk('DS-02','verify 默认只读，失败可核对，待处理时核对不锁提交',ed.verify['bad-verify'].wasPresent&&ed.counts.afterVerify===1,'edges.json')
addRisk('DS-02','verify 显式 submit=false，失败可核对，待处理时核对不锁提交',ed.counts.verifyExplicit===1&&ed.counts.afterExplicit===1,'edges.json')
addRisk('DS-02','有只读入口时，结算后提交动作在视觉和行为上均不可用',settledClean,'edges.json')
addRisk('DS-03','嵌套内层和外层关闭后分别返回各自的原始按钮',f.focus.nestedEscape.active==='second'&&f.focus.nestedEscapeAgain.active==='first','component.json')
addRisk('DS-06','布尔和字符串形式的 aria-disabled 均阻断激活',ed.aria.yes.after.count===0&&ed.aria.text.after.count===0,'edges.json')
const keyboard=read('desktop/keyboard-current/electron'),at=key=>keyboard.frames.find(x=>x.label===key)
addRisk('DS-03','正式首启顺序按 Tab 移到跳过按钮',at('intro-tab-1').active.cls.includes('onboarding-skip'),'desktop/keyboard-current/electron.json')
addRisk('DS-03','正式命令面板 Tab 可到菜单项目',at('cmd-tab-1').active.cls.includes('command-palette-item'),'desktop/keyboard-current/electron.json')
const summary={previousPassed:cases.filter(x=>x.previous).length,originalTabulation:base.summary.originalTabulation,r3Tabulation:base.summary.accepted,accepted:cases.filter(x=>x.pass).length,newlyNotMet:cases.filter(x=>x.previous&&!x.pass).map(v=>v.n),closedFromPrior:cases.filter(x=>!x.previous&&x.pass).map(v=>v.n),notMet:cases.filter(x=>!x.pass).map(v=>v.n),changedFromR3Replay:cases.filter(x=>x.asR3!==x.pass).map(x=>x.n),wheelPass:base.summary.wheelPass,wrongSizeLabels:base.summary.wrongSizeLabels,additionalMet:add.filter(x=>x.pass).length,supplementaryMet:more.filter(x=>x.pass).length}
const unresolved=[...new Set([...cases,...add,...more].filter(v=>!v.pass).map(v=>v.id))].sort()
console.log(JSON.stringify({scope:'R4 同一批观测。previous 为第三次复验结果，original 为 R2 原脚本机械复算，asR3 为原 R3 脚本对新记录复算。数字存在交叉。仅用于控件接入判定。',summary,cases,additional:add,extended:more,unresolved},null,2))
if(unresolved.length)process.exitCode=1
