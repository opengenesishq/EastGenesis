'use strict'
// Recalculate the 36 existing checks from captured evidence. The original R2 scorer runs verbatim first.
// No browser, live state, application packages, or customer data required.
const fs=require('node:fs'),p=require('node:path'),{spawnSync}=require('node:child_process')
const root=p.resolve(process.argv[2]||p.join(__dirname,'..'))
const read=name=>JSON.parse(fs.readFileSync(p.join(root,name+'.json'),'utf8').replace(/^\uFEFF/,''))
const prior=read('prior-36'),first=read('entry-first'),e=read('entry'),a=read('controls'),b=read('build'),d=read('dialogs'),f=read('component'),g=read('layers'),trace=read('focus-trace'),pref=read('preferences'),prod=read('production-current')
const flows=[read('chain-360'),read('chain-1320')]
for(const x of [first,e,a,d,f,g,trace,pref,...flows])if(!x.complete)throw Error('Incomplete run')
if(!prod.finished||!b.input.stableAmongThree||!b.build.runs.slice(0,2).every(r=>r.exitCode===0))throw Error('Check build and scope first')
const replay=spawnSync(process.execPath,[p.join(__dirname,'r2-original.cjs'),root],{encoding:'utf8',windowsHide:true})
if(![0,1].includes(replay.status)||!replay.stdout)throw Error('Unable to run the original scorer')
const legacy=JSON.parse(replay.stdout),cases=legacy.cases.map((x,i)=>{
 const old=prior.cases[i]
 if(old.id!==x.id||old.test!==x.test)throw Error('R2 mapping changed')
 return {n:i+1,id:x.id,test:x.test,previous:old.pass,original:x.pass,pass:x.pass}
})
if(cases.length!==36)throw Error('Missing test')
const check=(n,value,refs,explanation)=>{const row=cases[n-1];row.pass=!!value;row.evidence=refs;if(explanation)row.adjustment=explanation}
const st=d.states,fr=a.frames,head=fr[0],go=flows.map(c=>c.eventsByStep),rep=[1,2,3],steps=[2,3,4],tr=trace.timeline,wide=[1320,360]
const once=v=>v.showcases===1&&v.hosts===1&&v.flag===true
const off=v=>v.showcases===0&&v.hosts===0
const opener=wide.every(w=>rep.every(i=>once(g.entry['open'+w+'-'+i])&&off(g.entry['close'+w+'-'+i])))
const loop=rep.every(i=>['','360-'].every(s=>once(e.entry['open'+s+i])&&off(e.entry['close'+s+i])))
const tabTrace=['tab1','tab2','tab3','reverse','diffTab','diffReverse']
const seenInBackground=tabTrace.filter(k=>tr[k].events.some(v=>v[0]==='focusin'&&v[4]!=='sample dialog'))
const trials=f.matrix.flatMap(x=>x.rows)
const completeGrid=fr.length===20&&new Set(fr.map(v=>[v.width,v.height,v.theme,v.density].join('/'))).size===20
const validTypes=head.typeCounts.radio>=3&&head.typeCounts.check>=3&&['radio','checkbox'].every(k=>head.controls.filter(v=>!v.role&&v.type===k).length===head.typeCounts[k==='radio'?'radio':'check'])
const statesOK=go.every(t=>['requestedGpt3AndSecondRadio','explicitClose','cancel'].every(k=>t[k].selected.join(',')==='gpt,3'&&t[k].radio.join(',')==='false,true,false'&&t[k].checks.slice(0,2).join(',')==='false,true'&&t[k].switches.slice(0,2).join(',')==='false,true'))
const nativeScenario=(k,values)=>{const v=f.toggles[k];return v.map(s=>s.checked).join()===values&&v.every(s=>s.checked===s.switched)&&v[1].bg!==v[0].bg&&v[1].transform!==v[0].transform}
const required=head.fields.filter(x=>x.star)
const allToggles=Object.values(prod.demoProbe).every(t=>!t.host&&!t.setter)
const evidence=['build.json','entry.json','entry.json','component.json','component.json','dialogs.json','component.json','component.json','component.json','component.json','dialogs.json','dialogs.json','dialogs.json','focus-trace.json','chain-360.json','dialogs.json','component.json','component.json','controls.json','controls.json','component.json','chain-360.json','controls.json','controls.json','controls.json','component.json','component.json','component.json','component.json','controls.json','component.json','controls.json','controls.json','controls.json','controls.json','build.json']
for(const row of cases)row.evidence=evidence[row.n-1]
check(1,cases[0].original&&allToggles,'build.json,production-current.json')
check(2,once(first.entry.shortcutCold)&&once(first.entry.setTrueAfterLoad)&&once(g.entry.shortcutAfterReload)&&g.reloadObserved.events.some(z=>z.every(Boolean)),'entry-first.json,layers.json,entry.json')
cases[2].test='正常启动后连续三轮单实例开关'
check(3,opener&&loop&&off(e.entry.rapidClose)&&once(e.entry.repeatedRequests),'entry.json,layers.json','取消启动前置条件，使用前台普通快捷键。两种宽度各三轮。')
check(5,cases[4].original&&f.imports.barrel.height===32&&f.imports.barrel.background==='rgb(214, 0, 0)','component.json')
check(6,cases[5].original&&g.actions.cancelBeforeDiff.allow===4&&g.actions.cancelBeforeDiff.stored===null&&go.every(c=>c.cancel.status==='待审批'),'dialogs.json,layers.json,chain-360.json,chain-1320.json')
check(7,!/风险|来源/.test(f.cards.missing.text)&&st.risk0.risk===null,'component.json,dialogs.json')
check(8,cases[7].original&&st.risk1.risk==='低风险'&&st.risk3.risk==='高风险','component.json,dialogs.json')
check(10,cases[9].original&&f.events.keyRuns===1&&f.events.slow===1&&f.events.other===0,'component.json')
check(12,steps.every(i=>st['reset'+i].status==='待审批'&&st['reset'+i].enabled.length===4&&st['secondAttempt'+i].status==='已拒绝'),'dialogs.json','重置须恢复四个可用操作，且能实际作出下一次决定。')
check(13,cases[12].original&&st.introDiff.modal.labelResolves,'dialogs.json')
check(14,cases[13].original&&seenInBackground.length===0&&g.actions.introTab1.active==='取消'&&g.actions.introTab2.active==='删除','focus-trace.json,layers.json,dialogs.json','增加逐次 focusin 记录和三按钮次序，核对按键过程与落点。')
check(15,cases[14].original&&go.every(t=>!t.escape.dialog&&t.escape.onboarding&&t.escape.onboardingState===t.start.onboardingState),'dialogs.json,chain-360.json,chain-1320.json')
check(16,cases[15].original&&wide.every(w=>st['mouseClose'+w].active==='查看差异')&&st.deleteEscape.active==='删除示例（独立弹窗）','dialogs.json')
check(17,cases[16].original&&f.focus.nestedEscape.activeInTop&&new Set(f.focus.nestedOpen.ids).size===2,'component.json')
check(18,cases[17].original&&f.focus.longWheel.modals[0].bodyTop>0&&f.focus.longClose.active==='tall','component.json')
check(19,validTypes&&f.events.nums.some(([n,t])=>n===2&&t==='number')&&f.feeds.radios.join(',')==='false,true'&&f.feeds.check,'controls.json,component.json','按当前样板每组的实际输入数校验类型。该版有四个复选框，包含两个禁用示例。')
check(20,cases[19].original&&a.switches.filter(s=>s.n===0).length===3&&a.switches.filter(s=>s.n<2).every(s=>s.after===s.visibleAfter&&s.after!==s.before),'controls.json')
check(21,nativeScenario('uc','false,true,false')&&nativeScenario('dc','true,false,true'),'component.json','非受控开关的真实选中值、轨道底色和滑块位置都应随点击同步变化。')
check(22,cases[21].original&&statesOK&&a.checked.thirdRadio.radios[2],'controls.json,chain-360.json,chain-1320.json')
check(24,cases[23].original&&required.length===4&&required.every(x=>x.required)&&head.fields[3].descriptionExists,'controls.json')
check(25,cases[24].original&&a.prefixControl.left>a.prefixControl.affixLeft,'controls.json,component.json')
check(26,cases[25].original&&new Set(f.matrix.flatMap(m=>m.rows.map(r=>[m.theme,m.density,r.size,r.type].join('/')))).size===96,'component.json')
check(29,cases[28].original&&f.forwarding.contexts.find(t=>t.id==='c0').label.includes('上限未知'),'component.json')
check(31,trials.length===96&&trials.every(x=>x.contrast>=4.5)&&f.defaults.length===2&&f.defaults.every(t=>t.plain.contrast>=4.5&&t.iconText.contrast>=4.5),'component.json','96 个显式变体外，补测接口允许的省略 variant 的启用按钮。')
check(32,cases[31].original&&a.end.baseTheme===head.baseTheme&&a.end.baseAccent===head.baseAccent,'controls.json,preferences.json')
check(33,completeGrid&&cases[32].original&&fr.every(r=>r.rootOverflow===0&&r.noticeExamples===4&&r.pathVisibleHorizontally&&r.approvalOverflow===0),'controls.json,build.json')
const wheelOK=r=>r.start.top===0&&r.card.top>0&&r.center.hit&&r.hits.length===4&&r.hits.every(o=>o.inside&&o.hit&&!o.disabled)&&r.opened==='查看差异：文件变更'&&Math.abs(r.bottom.top-r.start.max)<=1&&r.returned.top===0&&r.bgUnchanged
check(34,completeGrid&&fr.every(wheelOK),'controls.json','每组均滚动到审批区并点击查看差异，再到底部及回顶。允许底部读数与整数滚动高度相差一像素。')
const labelOK=r=>r.btnSizes.length===3&&r.btnSizes.every(([s,h])=>s.includes(h+'px'))
const legendOK=r=>r.heightCard.includes(r.btnSizes.map(([,h])=>h).join(' · '))
check(35,completeGrid&&fr.every(r=>labelOK(r)&&legendOK(r)),'controls.json')
const verdicts=[],extra=(id,test,pass,file)=>verdicts.push({id,test,pass:!!pass,evidence:file})
extra('DS-01','刷新后直接使用快捷键，未预置开关',once(g.entry.shortcutAfterReload)&&opener,'layers.json')
extra('DS-01','仅加载公共入口时不注册演示且按钮样式完整',cases[3].pass&&cases[4].pass,'component.json')
extra('DS-02','查看差异去重，关闭后仍有四个可用操作，且允许继续决定',f.actionProbes.dedupBefore.total===2&&f.events.diffRuns===1&&f.events.duplicate===0&&f.events.diffPermit===1&&go.every(t=>t.explicitClose.available.length===4&&t.refusal.status==='已拒绝'),'component.json,chain-360.json,chain-1320.json')
extra('DS-02','空字符串、纯空格来源不显示等级或风险说明',!['blank','empty'].some(k=>/高风险|低风险|风险来源|内容应隐去/.test(f.cards[k].text)),'component.json')
extra('DS-02','未知等级与有效来源不互相矛盾',!f.cards.unknown.text.includes('来源未知')&&/未知/.test(f.cards.unknown.text)&&!f.cards.namedNoLevel.text.includes('来源未知'),'component.json')
extra('DS-02','无回调时无可用决定，运行时越过类型约束的反例',f.cards.noCallback.activeActions===0,'component.json')
extra('DS-02','调用方复查后回到待处理及新请求均可操作',f.actionProbes.rechecked.enabled===1&&f.actionProbes.swapped.enabled===1,'component.json')
extra('DS-03','前景关闭后命令面板仍留在原位',st.paletteBase.palette&&st.paletteEscape.palette&&!st.paletteEscape.modal,'dialogs.json')
extra('DS-03','独立确认取消时保留待办、焦点和首启',g.actions.cancelBeforeDiff.allow===4&&g.actions.cancelBeforeDiff.active==='删除示例（独立弹窗）'&&g.actions.cancelBeforeDiff.onboarding,'layers.json')
extra('DS-04','两个开关、复选、单选及两项下拉在宽窄窗口中保留',statesOK,'chain-360.json,chain-1320.json')
extra('DS-04','无只读警告，所有启用开关均响应点击',!a.warnings.some(s=>s.includes('checked'))&&a.switches.filter(s=>!s.disabled).every(s=>s.before!==s.after),'controls.json')
extra('DS-04','运行时冲突类型无法覆盖原生复选与单选',f.extraFields.overrideCheck==='checkbox'&&f.extraFields.overrideRadio==='radio','component.json')
extra('DS-05','独立输入有标签，分组首项能读取必填、错误和提示',head.fields.every(s=>s.labels>0)&&f.extraFields.firstInGroup.required&&f.extraFields.firstInGroup.err==='true'&&!!f.extraFields.firstInGroup.described,'controls.json,component.json')
extra('DS-05','描述引用全部有效，子控件必填与星号同步',head.fields.every(s=>!s.described||s.descriptionExists)&&f.childRequired.star===f.childRequired.required,'controls.json,component.json')
extra('DS-05','合成中文输入可提交到输入框，禁用及只读不被改写',f.syntheticComposition.text==='测试'&&f.syntheticComposition.events.some(t=>t[0]==='compositionend')&&Object.values(f.readOnly).every(t=>!t.changed),'component.json')
extra('DS-06','大号纯图标为正方形，样板图标有可访问名称',f.forwarding.buttons.some(t=>t.id==='icononly'&&t.h===40&&t.w===40)&&head.icon.filter(e=>!e.text).every(x=>x.ariaLabel||x.ariaLabelledby),'component.json,controls.json')
extra('DS-06','仅声明 aria-disabled 时也不派发',f.events.aria===0,'component.json')
extra('DS-06','长按钮文案保持开头并可正确省略',f.longText.leftOffset>=0&&f.longText.rightOffset<=0&&f.longText.labelEllipsis==='ellipsis'&&f.longText.labelOverflow!=='visible','component.json')
extra('DS-07','96 个显式组合的普通启用文字达到 4.5',trials.length===96&&trials.every(r=>r.contrast>=4.5),'component.json')
extra('DS-07','应用与样板的四种主题组合下，错误、成功和金色徽标均达到 4.5',pref.samples.filter(x=>x.ratios).every(s=>['error','ok','gold'].every(k=>s.ratios[k].contrast>=4.5)),'preferences.json')
extra('DS-07','系统主题跟随、应用级用户覆盖与恢复',pref.samples.find(t=>t.label==='system-light').baseTheme==='light'&&pref.samples.find(t=>t.label==='system-dark').baseTheme==='dark'&&pref.samples.find(t=>t.label==='custom-root').accent==='#604fbf'&&pref.samples.find(t=>t.label==='restored-root').accent==='#161616','preferences.json')
extra('DS-07','样板外普通主按钮跟随自定义强调色和界面字体',f.userPrefs.egAccent.toLowerCase()===f.userPrefs.plain&&f.userPrefs.egFont.includes('Arial'),'component.json')
extra('DS-08','开样板后首次 Tab 可在样板操作',e.focus.afterTab.inShowcase&&!e.focus.afterTab.inIntro,'entry.json')
extra('DS-08','高度卡与三档实高一致',fr.every(legendOK),'controls.json')
const summary={previousPassed:cases.filter(x=>x.previous).length,originalTabulation:cases.filter(x=>x.original).length,accepted:cases.filter(x=>x.pass).length,reopened:cases.filter(x=>x.previous&&!x.pass).length,closedFromPrior:cases.filter(x=>!x.previous&&x.pass).length,notMet:cases.filter(x=>!x.pass).length,changedFromOldScorer:cases.filter(x=>x.original!==x.pass).map(x=>x.n),focusLeakEvents:seenInBackground,wheelPass:fr.filter(wheelOK).length,wrongSizeLabels:fr.filter(x=>!labelOK(x)).length}
const unresolved=[...new Set([...cases,...verdicts].filter(s=>!s.pass).map(s=>s.id))].sort()
const report={scope:'原 36 项按交互目标判定。original 是旧脚本对新证据的机械复算。补充场景存在交叉，仅用于复核各组风险，不计入 36 项。',summary,cases,additional:verdicts,unresolved}
console.log(JSON.stringify(report,null,2))
if(unresolved.length)process.exitCode=1
