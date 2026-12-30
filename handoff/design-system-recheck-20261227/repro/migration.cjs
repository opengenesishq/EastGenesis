'use strict'
// This is the proposed per-entry review, with measured data from the matching desktop version.
// The route keys and source links are verified against the static inventory every time.
const fs=require('node:fs'),p=require('node:path'),assert=require('node:assert/strict')
const src=p.resolve(process.argv[2]||p.join(__dirname,'..'))
const load=f=>JSON.parse(fs.readFileSync(p.join(src,f+'.json'),'utf8'))
const inv=load('source/inventory'),stats=load('surface-summary'),reg=inv.registry,rows=[]
const title=['范围','入口或原 ID','展示名称','建议批次','源码位置（相对 src/renderer/src）','声明位置','共用控件与页面规则','必须保留或复验的操作','现有证据范围','复查文件（相对本目录）','进度']
function append(scope,id,label,priority,source,definition,parts,test,evidence,from){
 for(const f of source.split(' · '))assert(inv.sourceFiles.some(t=>t.file===f.split(':')[0]),f)
 for(const f of from.split(' · '))assert(fs.statSync(p.join(src,f)).isFile(),f)
 rows.push([scope,id,label,priority,source,definition,parts,test,evidence,from,'待实施'])
}
const both=(k)=>'surfaces/'+k+'-light/electron.json · surfaces/'+k+'-dark/electron.json'
const obs=both('shell'),sess=both('session'),go=both('enabled'),key='desktop/keyboard-current/electron.json · desktop/keyboard-prior/electron.json',srcFile='source/summary.json'
const main=[
 ['intro','首次进入','P0','components/experience/FirstLaunchProviderOnboarding.tsx','分层对话框、主次按钮','首项 Tab 到先进入工作台，反向回首项，Esc 后仍可重新配置','正式首启与上一候选对照',key],
 ['home','新任务与连接','P0 → P1','components/WelcomeView.tsx · components/ProviderQuickSetup.tsx','共用输入区、连接按钮、服务选择','未连接先写草稿，连接后返回。按用户选择发送一次，路由和范围保持','未连接窄窗、合成服务首问','desktop/narrow/electron.json · '+go],
 ['chat','工作台与追问','P0 → P1','components/AppListView.tsx · components/workbench/WorkbenchRoot.tsx · components/ChatView.tsx · components/Composer.tsx','标题、消息、附件、输入区、发送与停止','有无右栏均能输入，发送在输入壳内，停止不重发。文本回复不强开验收面板','正式主窗与隔离高度试验分列',sess+' · experiment/light/electron.json'],
 ['taskWindow','独立任务窗','P0 → P1','TaskWindowApp.tsx · components/Composer.tsx','复用同一标题、消息、输入和审批，仅添加置顶和返回','主窗与独立窗核对任务身份、发送与待办。返回保留草稿，关闭不替代停止','真实独立窗与合成会话。未验证授权同步',go],
 ['palette','命令面板','P0','components/CommandPalette.tsx · hooks/use-focus-trap.ts','搜索、命令项、焦点和快捷键','Ctrl+K 打开，方向键可用，Tab 顺序可达，Esc 只关顶层并回焦','正式面板与上一候选对照',key],
 ['navigation','侧栏、搜索与历史','试点 → P1','components/Sidebar.tsx · components/SidebarFooter.tsx · components/SessionContextMenu.tsx','搜索框、会话行、菜单、平台键名','搜索与取消保留草稿，归档和恢复保持会话身份，菜单跟随自定义快捷键','搜索、侧栏、菜单和取消在隔离配置观察',obs+' · '+both('expanded')],
 ['activity','活动与通知','P1','components/studio/ActivityCenter.tsx','筛选、未读、空态、返回','通知落到对应事件，已读不改变待审批，返回保留筛选','空活动页和通知脚本诊断，原命令失败',obs+' · notification-control.json'],
 ['approval','审批与范围','P0 组件 → 专项','components/PermissionBar.tsx · design-system/components/Agent.tsx','审批详情、只读核对、决定、等待结果、限时范围','A→B→A、并发、拒绝、过期、未知、双窗均按请求校验。真实路径独立验收','源码及模拟卡片，无真实授权','edges.json · screens/edges/permission-fixture.png'],
 ['recovery','异常与恢复','专项','components/TaskRecoveryModal.tsx · components/TaskEffectRecoveryPanel.tsx · components/ModelAttemptRecoveryPanel.tsx','故障说明、检查结果、冷却与重试','重启、429 与结果不确定分别核实。核对不得隐式重发','本轮静态盘点，业务待测','source/controls.csv'],
 ['settings','设置容器和设置搜索','P0 → P1','components/SettingsModal.tsx · store/settings-navigation.ts','目录与详情、返回、设置行、保存与取消','360 宽单页返回搜索和原项，切换分组不串改，保存失败保留值','21 个默认入口、两主题、部分展开',obs+' · '+both('expanded')]
]
for(const [id,n,w,files,target,test,scope,proof]of main)append('核心路径',id,n,w,files,'按任务归类',target,test,scope,proof)
const work={
 execution:['执行进展','步骤折叠、进度与停止','切回任务仍显示真实运行状态，停止后可查原因'],
 result:['成果与核对','共用标签、状态、工具目录','简单问答不强开。已有成果可查版本和依据，键盘切换后可返回'],
 diff:['变更差异','代码查看、工具栏、危险操作确认','只读比较不改变审批。撤销前明确对象与范围'],
 terminal:['终端','分隔条、会话菜单、运行状态','保留终端原生键位，调整高度不挤掉输入，退出码可核对'],
 browser:['浏览器','页签、地址、导航、站点权限','前进后退、切换及关闭后焦点明确。站点与下载权限不扩大'],
 sources:['资料来源','引用行、筛选与定位','从引用跳到原文再返回，丢失来源可识别'],
 knowledge:['知识库','搜索、选择、导入进度','任务与项目范围清楚，取消不误导入，失败可恢复'],
 files:['文件与开发工具','树、编辑标签、查找、工具菜单','保留编辑器、测试与调试键位及未保存更改。切文件后回到原位'],
 preview:['预览','预览模式、放大、返回','长页与 Office 修订局部滚动，预览和确认交付分开'],
 worktree:['工作树','列表、冲突标签、确认','分支、目录和冲突状态明确，合并与清理有确认和结果'],
 pluginRegistry:['插件和技能','搜索、来源、启停、信任确认','看清来源和作用域，安装与启用分别确认。拒绝不生效'],
 subagent:['子任务','父子列表、运行与终止','切回父任务不丢进展，终止的对象准确'],
 sidechat:['辅助对话','共用输入与附件、独立草稿','切换不覆盖主对话草稿，发送目标与引用明确'],
 routine:['定时任务','日期、周期、启停、确认','保留时区、执行范围、历史和失败说明。取消不保存'],
 memory:['记忆','列表、来源、学习与撤销','项目与任务范围分清，查看不触发学习，撤销有回执']
}
const setting={
 general:['通用','标签、下拉和开关','只读一次运行中追问标签。语言或其他非敏感设置可取消、保存、重启验证'],
 profile:['个人资料','字段、单选、提示','点击名称聚焦对应字段，空值和取消符合原有语义'],
 appearance:['外观','主题、密度、色值、范围','预览、撤销及恢复默认，字号和强调色在两个窗口一致'],
 voice:['语音','服务选择、输入、语言','听写先回草稿，提示外发范围，取消不自动发送'],
 notifications:['通知','开关、消息级别、折叠项','关闭、恢复及点击通知定位。测试替身与系统通知各自留证'],
 providers:['厂商与模型','查询、服务行、字段、连接回执','保留继承值、范围和凭据脱敏。连接失败保留草稿'],
 models:['模型偏好','单选、继承下拉、备用配置','默认和高级下拉均有名称，切换不扩大外发单位范围'],
 routing:['智能路由','模板、条件行、预演与保存','预演不发送，切换跨厂商需保持明确授权。保存后指明生效范围'],
 usage:['用量与费用','标签、筛选、明细表','单位和币种可读，未知值不记成零，明细局部滚动'],
 permissions:['权限','默认模式、范围、复选','分清新任务默认、当前任务、一次性和限时。取消不改变权限'],
 plugins:['插件与技能','列表、信任、详情','工作区与全局分开，禁用可恢复，保留原插件入口'],
 control:['控制中心','状态、列表与操作确认','长标识可复制，窄窗无整页横移，取消不触发命令'],
 environment:['环境','状态、路径、开关','本机与 WSL 可区分，长路径可查，诊断信息脱敏'],
 terminal:['文件与终端','范围、复选、说明','选择目录可取消，保留终端快捷键和实际作用范围'],
 git:['Git','输入、文本区、操作','长分支名、提交说明及中文换行保留，动作明确无误触'],
 browser:['浏览器','地址、站点规则、选择','保留表单提交和站点范围，异常输入给出对应错误'],
 archived:['归档','搜索、行菜单、恢复确认','恢复后原任务可定位，分页筛选与错误提示保留'],
 data:['数据保留','数值、复选、保留期限与确认','保留 0、空值和限制。清理有预检且需明确确认'],
 migrate:['迁移','来源、路径、预检与结果','来源和目标可确认，取消不执行，失败可返回核对'],
 status:['状态','诊断清单、状态、复制','长字段折行，空数据与失败分开，不暴露密钥或私人路径'],
 feedback:['反馈与诊断','多行输入、复选、发送确认','可预览脱敏内容，取消不外发，失败保留草稿']
}
assert.deepEqual(reg.panels.map(t=>t.id).sort(),Object.keys(work).sort())
assert.deepEqual(reg.settings.map(t=>t.id).sort(),Object.keys(setting).sort())
for(const t of reg.panels){
 const [label,target,test]=work[t.id],measured=t.id==='result'
 append('工作面板',t.id,label,measured?'P1':'P2',t.file,'components/workbench/panels.ts:'+t.line,target,test,measured?'已看结果页默认态与两层标签。交付动作待验':'静态入口，待逐页操作验证',measured?go+' · '+sess:srcFile)
}
for(const [id,[n,target,test]] of Object.entries(setting)){
 const t=reg.settings.find(x=>x.id===id)
 const gap=stats.themes.light.overflow[360][id]||0
 const adv=['models','permissions','usage','notifications'].includes(id)
 const phase=id==='general'?'试点 → P2':['models','permissions','providers','appearance','routing'].includes(id)?'P1':'P2'
 append('设置',id,n,phase,t.file+':'+t.render,t.file+':'+t.line,target,test,'已打开两主题默认页，360 宽面板横溢 '+gap+' px'+(adv?'，另看展开态':'')+'。保存与业务待测',obs+(adv?' · '+both('expanded'):''))
}
assert(reg.alias)
append('兼容入口','office','旧外观入口','P2','components/SettingsModal.tsx','旧值 → appearance','兼容解析','旧链接落到外观，设置搜索、来源和返回位置保持','静态映射，待深链复测',srcFile)
const csv=[title,...rows].map(row=>row.map(v=>'"'+String(v).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
process.stdout.write('\ufeff'+csv)
