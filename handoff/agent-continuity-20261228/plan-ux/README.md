# 计划审核、执行和对话空间复验

2026 年 12 月 28 日，Windows 桌面版。**本次覆盖的计划界面和本地审批流程通过。** 运行中同时显示长草稿、计划和工具授权卡时，八组窗口原有消息区高度均为 0，现为 87～315 px。下面两张图来自同一尺寸的实际渲染，使用合成会话。

![360×520 执行中带授权卡的前后对照](plan-approval-space.png)

## 行为变化

- 待批准的计划默认展开。只批准后保留执行和撤销入口。当前会话、计划版本与执行回执匹配时，排队、运行、成功自动收起为一行。仍可手动展开，也可从执行面板回到计划。因执行自动收起的面板在失败后恢复展开。未擅自提交决定。
- 长计划只滚动内容，审核入口和操作区保持可见。执行过程中收起不可用操作。编辑时先显示计划字段，保留底部保存、取消按钮。进入编辑聚焦目标，取消后回到调整按钮。手工折叠仍保留修改内容。
- 比较计划版本号及内容摘要。版本 1 改成版本 2，再恢复到相同内容的版本 3 时，保留旧草稿供核对并停用保存。取消后可重新编辑版本 3。[查看过期草稿](verified/zh-360-520-stale.png)
- 当前目标与计划目标按原文区分。审核首屏优先列出高或严重风险及计划、步骤声明的数据外发并去重。对应步骤标题标注风险。分级和外发来自原计划，未增加推断或改变授权。[中文宽屏](verified/zh-1320-860-risk.png) · [英文窄屏](verified/en-344-481-risk.png)
- 计划仍使用 EGButton 和 DisclosureChevron。折叠图标静止时为 14 × 14 px、描边 1.9 px。窄屏保留目标入口。英文小于 410 px 的卡片在有执行按钮时将调整入口缩为带名称的铅笔图标，优先显示完整的两种批准操作。[英文收起](verified/en-344-481-folded.png) · [窄屏编辑](verified/en-344-481-editing.png)

改动限于 [TaskPlanWorkbench.tsx](../../../src/renderer/src/components/experience/TaskPlanWorkbench.tsx)、[TaskPlanReview.tsx](../../../src/renderer/src/components/experience/TaskPlanReview.tsx)、[task-plan-workbench.css](../../../src/renderer/src/components/experience/task-plan-workbench.css)。[隔离构建和源文件的 SHA256](source-matches.json) 一致。

## 实测消息区高度

各组含 90 条历史消息、10 步计划、16 行草稿和 1 张工具授权卡。按浏览器中 `.chat-scroll` 的边界测量，单位为 CSS 像素。修复前后同组草稿长度、授权卡和输入区高度一致。高度包含运行提示，不能等同于可读文字行数。

| 语言和尺寸 | 原执行中 | 现执行中 | 手动展开后 |
|---|---:|---:|---:|
| 英文 344 × 481 | 0 | 87 | 35 |
| 英文 360 × 520 | 0 | 116 | 60 |
| 中文 360 × 520 | 0 | 121 | 66 |
| 中文 360 × 780 | 0 | 248 | 145 |
| 英文 520 × 560 | 0 | 145 | 83 |
| 英文 600 × 520 | 0 | 114 | 58 |
| 中文 920 × 610 | 0 | 151 | 79 |
| 中文 1320 × 860 | 0 | 315 | 198 |

极小窗口主动展开时消息空间仍紧张，授权和输入保留可操作。收起计划可恢复空间。[手动展开示例](verified/zh-360-520-inspect.png)

## 验证记录

| 范围 | 结果 | 证据及边界 |
|---|---|---|
| 同组审核、编辑、执行及版本切换 | 116/200 → 200/200，新增 96/96，合计 296/296 | [修复前](before/report.json) · [复验](verified/report.json) · [核验日志](checks.log)。同名断言对照，使用本地临时 TaskPlanContractStore 和实际 React 组件，模拟 Electron 的审批和执行消息。两次快照间也有并行开发，源文件摘要可查。 |
| 计划操作及异常处理 | 27 场景，112/112 | [结果](actions-final/report.json)。含双击、会话切换、读写失败、只读、重做、目标和交付要求变更。 |
| 中英文、深浅色、紧凑及舒适 | 8 组，320/320 | [结果](matrix-final/report.json)。原脚本 [312/320](matrix1/report.json) 在失败状态恢复展开时截取动画中的箭头。[复验脚本](settled-matrix.cjs) 等待有限时长动画完成，保持原像素阈值。 |
| 独立 Electron 计划确认 | 11/11 | [报告](plan-confirmation-ui/latest.json)。临时数据，实际点击待批准计划、批准和撤销。 |
| 独立 Electron 任务编译 | 14/14 | [报告](mission-compile-ui/latest.json)。核对编辑版获批、四个工作项与原对话。 |
| 通用折叠及按钮 | 6 个面板入口、70 个折叠摘要、11 个行内箭头，按钮 8 组 × 15 动作 | [折叠检查](collapse.log) · [按钮检查](buttons-verified.json)。Chrome 首次未能启动临时配置，改用脚本支持的 EG_CHROME 指定可执行文件和 Puppeteer 自建临时配置，重跑通过。 |
| 隔离构建 | Web 类型检查和 electron-vite build 退出 0 | [类型](web-tsc.log) · [构建](build.log)。仍有静态与动态导入混用和包体积提示。 |

以上 Chrome 测试报告均无页面异常、警告或意外请求。Electron 用本地构建和临时工作区，未请求模型、外发文件或运行真实多步任务。未测真人计时、屏幕阅读器、安装版和实际提供商长任务。没有据此判断整机可发布。

## 复验入口

在仓库根目录用 PowerShell 执行。检查脚本会核对三份当前源码、最终夹具、213 个截图摘要和两份 Electron 嵌套报告。复跑使用新目录以保留原证据。

```powershell
$evidence='test-results/agent-continuity-20261228/plan-ux'
$runId=[Guid]::NewGuid().ToString('N')
node "$evidence/check-evidence.cjs"
node --import tsx "$evidence/review.cjs" "$PWD" "review-$runId"
node --import tsx "$evidence/settled-matrix.cjs" "$PWD" "matrix-$runId"
node test-results/agent-core-repair-20261228/planux/actions/review.cjs "$PWD" "../../../agent-continuity-20261228/plan-ux/actions-$runId"
& "$evidence/compare.ps1" -After "review-$runId" -Name "comparison-$runId.png"
```

桌面流程在新建的隔离仓库副本执行，副本含 src、resources、scripts、包配置及本地依赖。临时用户目录、应用数据目录和 CAOGEN_REPO_ROOT 均指向副本下对应目录，未替换工作区的 out。

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.web.json --noEmit --composite false --incremental false
node node_modules/electron-vite/bin/electron-vite.js build
node scripts/desktop-collapse-controls-required.mjs
node scripts/desktop-button-controls-required.mjs
node scripts/plan-confirmation-ui-required.mjs
node scripts/mission-compile-ui-required.mjs
```
