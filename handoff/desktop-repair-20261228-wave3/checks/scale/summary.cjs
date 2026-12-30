const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'))
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const paths=['scale-report.json','shell/app-pickers.json','boundary/app-pickers.json','multiline/multiline-report.json','linecheck/line-box.json']
const reports=paths.map(read),[scale,shell,boundary,multiline,line]=reports, pixels=read('linecheck/pixel-coordinates.json')
const observed=new Map(),errors=[]
for(const t of reports) {
 if(t.root!==process.cwd())errors.push('wrong root '+t.root)
 for(const s of t.sources){
  if(observed.has(s.name)&&observed.get(s.name)!==s.sha256)errors.push('inconsistent input '+s.name)
  observed.set(s.name,s.sha256)
 }
}
const sources=Object.fromEntries(observed)
for(const [name,sha]of observed)if(digest(path.join(process.cwd(),name))!==sha)errors.push('changed since test '+name)
const screenshots=Object.fromEntries(['','shell','boundary','multiline','linecheck'].map(d=>[d||'scale',fs.readdirSync(path.join(__dirname,d,'screens')).filter(f=>f.endsWith('.png')).length]))
const boxes=line.labelInspect
const lineSummary={pairs:boxes.length,stable:boxes.filter(s=>s.stable).length,identicalAtThreshold:boxes.filter(s=>s.diff===0).length,englishIdenticalAtThreshold:boxes.filter(s=>s.name.includes('-en-')&&s.diff===0).length,englishPairs:boxes.filter(s=>s.name.includes('-en-')).length,changes:Object.fromEntries(Object.entries(pixels).filter(([key,val])=>val.length)),threshold:'Sum of absolute RGB differences >= 32 in pixels when switching clipped labels to visible overflow in the test DOM. Each measured label box remained geometrically identical.'}
const group=multiline.summary.grouping[0]
const metric={scale:scale.summary,shell:shell.summary,boundary:boundary.summary,multiline:multiline.summary,line:lineSummary}
const validation={inputCheck:errors,errors:reports.flatMap(r=>r.errors),warnings:reports.flatMap(r=>r.warnings),unexpectedNetwork:reports.flatMap(r=>r.network),unexpectedTasks:reports.filter(r=>r.simulated?.unexpectedTask).length,simulatedWrites:reports.reduce((s,r)=>s+(r.simulated?.changes||0),0),simulatedOffline:[...new Set(reports.flatMap(r=>r.simulated?.unimplemented||[]))]}
const report={browser:scale.browser,root:process.cwd(),sourceDigest:sources['src/renderer/src/components/welcome-simple.css'],scope:'Headless Chrome, real workspace components, synthetic provider and session data, isolated mocked IPC. No real service, Electron process, Windows display change, or user settings. CSS viewport/device scale emulation only. No styles patched for the layout tests. The after image of each label pair changes inline text overflow only as a diagnostic control.',reports:paths,metrics:metric,validation,screenshots,sourceWitnesses:sources}
fs.writeFileSync(path.join(__dirname,'summary.json'),JSON.stringify(report,null,2))
const lines=[
'# 工具栏定位版复验记录',
'',
'来自工作区的实际渲染组件，所有桌面 IPC 使用离线替身。Chrome 无头运行，使用 CSS 视口与 deviceScaleFactor 模拟缩放。未启动 Electron 或真实模型服务，也未修改 Windows 缩放或用户数据。',
'',
'| 范围 | 结果 | 明细 |',
'| --- | --- | --- |',
'| 七个页面状态 | '+scale.summary.pass+'/'+scale.summary.count+' 组，'+scale.summary.assertions+' 项断言 | [scale-report.json](scale-report.json) |',
'| AppListView 原窗口与键盘路径 | '+shell.summary.passedFrames+'/'+shell.summary.frames+' 组，'+shell.summary.passedSteps+'/'+shell.summary.steps+' 步 | [shell/app-pickers.json](shell/app-pickers.json) |',
'| AppListView 窄屏和 640、641 高边界 | '+boundary.summary.passedFrames+'/'+boundary.summary.frames+' 组，'+boundary.summary.passedSteps+'/'+boundary.summary.steps+' 步 | [boundary/app-pickers.json](boundary/app-pickers.json) |',
'| 实际草稿 1、5、18 行 | '+group.pass+'/'+group.tests+' 组，菜单裁切 '+group.menuClips+'，选择框裁切 '+group.fieldClips+' | [multiline/multiline-report.json](multiline/multiline-report.json) |',
'| 首启与配置按钮像素对照 | '+lineSummary.stable+'/'+lineSummary.pairs+' 组尺寸位置一致，英文 '+lineSummary.englishIdenticalAtThreshold+'/'+lineSummary.englishPairs+' 组无阈值以上差异 | [linecheck/line-box.json](linecheck/line-box.json) |',
'',
'窄屏测试包含小于主窗最小尺寸 360×520 的额外压力样本。页面状态和完整外壳测试按各自的口径统计。首启模拟针对无模型服务的界面，activateLocalCompute 在离线替身中返回失败，未执行真实连接。',
'',
'布局测试使用当前工作区原样 CSS。文字对照的第二张截图临时允许标签溢出，以检验字形裁切。差异阈值为同一像素 RGB 三通道绝对差之和至少 32。中文深色首启次按钮在 100% 和 200% 各留有一个右侧中部的红通道像素差，详见 [像素坐标](linecheck/pixel-coordinates.json)。',
'',
'运行时检查、输入摘要与各组计数见 [summary.json](summary.json)。所有脚本以项目根目录为当前目录，输出位于脚本所在临时目录。',
''
]
fs.writeFileSync(path.join(__dirname,'README.md'),lines.join('\n'))
console.log(JSON.stringify({sourceDigest:report.sourceDigest,inputs:observed.size,validation,screenshots,lineSummary},null,2))
if(errors.length||validation.errors.length||validation.warnings.length||validation.unexpectedNetwork.length||validation.unexpectedTasks||validation.simulatedWrites||scale.summary.pass!==224||[shell,boundary].some(r=>r.summary.passedSteps!==512||r.summary.passedFrames!==64)||group.pass!==54||lineSummary.englishIdenticalAtThreshold!==8||lineSummary.stable!==16)process.exitCode=1
