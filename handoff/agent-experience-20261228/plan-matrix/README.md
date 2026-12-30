# 任务计划与公共按钮复验

2026 年 12 月 28 日，Windows，Chrome 159.0.8154.113，设备像素比 1。复验范围为会话中的计划卡与共用按钮。计划界面采用仓库实际 AppListView，临时计划由 TaskPlanContractStore 创建。Electron 桥接、账户、消息、审批回执和执行状态均为本地合成数据。浏览器只在内存中接收测试页面，未打开个人会话，未触发真实执行、模型调用或外发。

## 结论

- [最终计划复验](snapshot/report.json) 的 320 项检查通过，覆盖中英文、深浅主题、紧凑与舒适密度 8 种组合，每种检查 5 个状态。40 张截图无浏览器错误、警告或外部网络请求。计划卡 338 px 可用宽度，保留 264 或 276 px 聊天区域，卡片内长列表可滚动。
- 232 个计划标题栏及操作区按钮的坐标和尺寸与修复前一致。192 个带文字的实例中，标签裁切累计差异从 1404 个像素降至 0。见[局部放大图](plan-glyphs.png)、[修复前](run3/en-dark-compact-shared.png)、[修复后](snapshot/en-dark-compact-shared.png)。
- [公共按钮复验](snapshot-glyphs/results.json) 的 20 项检查通过。9 种样式含默认态，3 档尺寸，4 种主题和密度组合，5 种标签场景，共 540 个实例。432 个短标签与临时解除裁切时的字形一致，108 个固定 144 px 宽度的长标签保持单行省略。与仅修复左右边缘的版本相比，540 个按钮外部尺寸、坐标不变。见[浅色样例](snapshot-glyphs/light-comfortable.png)和[深色样例](snapshot-glyphs/dark-compact.png)。
- [公共按钮脚本](snapshot-buttons.json) 通过 8 组主题、密度和样式加载顺序组合，每组 15 个图标动作，另查了禁用、焦点、强制颜色和减弱动效。[列表脚本](snapshot-lists/results.json) 通过 96 项，覆盖记忆、主题、状态、定时任务和收件箱。[折叠脚本](snapshot-collapse.log) 静态核对了 6 个面板入口、70 个 summary 和 11 个行内箭头。

## 场景与守护范围

| 实际操作与样例 | 验证结果 |
| --- | --- |
| [目标与交付物一致](snapshot/zh-dark-compact-shared.png) | 目标只显示一次。步骤标题省去模板中重复的目标，展开后仍可读完整原文。 |
| [仅批准](snapshot/zh-light-comfortable-approved.png) | Tab 从调整计划依次进入仅批准和批准并执行，Shift+Tab 能回退。空格触发仅批准只产生 1 个审批请求。回车执行已批准计划产生 1 个执行请求。 |
| [目标变化](snapshot/en-light-comfortable-different.png) | 当前目标与计划目标分列，二者各出现一次。批准并执行只产生 1 次审批和 1 次执行，版本、摘要和会话均匹配。 |
| [执行失败](snapshot/en-dark-comfortable-failed.png) | 模拟执行的等待、运行、成功和失败状态可显示。父会话、执行标识或任务图标识不匹配时，状态不串入当前卡片。 |
| [独立交付物](snapshot/zh-light-compact-custom.png) | 改版后旧的失败提示消失。独立的 summary.csv 以及长自定义步骤标题仍在文档内容中。 |

测试数据使用 90 条追加的长聊天消息和 10 个计划步骤，最后一版增加了第 11 个长标题步骤。第 1 版和第 3 版之间插入一次交付物变更后再恢复原内容，两版内容摘要相同，执行标识不同。每组均验证切版后旧进度不会覆盖新计划。

## 裁切定位与证据

每个状态先保存正常渲染，再临时将操作按钮标签的 overflow 改为 visible，仅作当前帧的对照，随即移除。比较按钮内部相同坐标的两帧，任一 RGB 通道差值超过 4 计 1 个像素。长文省略单独检查，没有把主动截短计入缺损。数字只说明这些浏览器场景下的裁切，不代表所有字体和缩放比例。

| 正式源码快照 | 计划断言 | 累计差异像素 |
| --- | --- | --- |
| [原始标签](run3/report.json) | 280 / 320 | 1404 |
| [行高 1.4](verified/report.json) | 284 / 320 | 244 |
| [行高与左右各 1 px](final/report.json) | 320 / 320 | 0 |
| [行高与四侧各 1 px](accepted/report.json) | 320 / 320 | 0 |
| [同步全局样式后复跑](snapshot/report.json) | 320 / 320 | 0 |

仅修复左右时，独立的 [540 按钮样例](glyphs-position/results.json) 仍发现 12 个小号半粗体标签在特定位置丢失字母 y 的下沿，共 48 个像素。四侧各加 1 px 内边距、等量抵销外边距后，全部归零。试验目录含临时注入的候选值，正式结论只采纳未注入候选样式的源码运行结果。

[分阶段核对](summary.json) 汇总截图哈希与按钮位置。[最终复查](snapshot-summary.json) 对比最后两次运行的输入和产物。 最后一次复查中，453 份源码及资源输入与采样时一致。两轮 40 张全屏图中有 10 张存在差异，共 37 个像素，均在计划按钮之外，详见[边界记录](screenshot-differences.json)。计划卡测量值和 540 个公共按钮的测量结果一致。

## 复跑

在仓库根目录用 PowerShell 执行。使用新的结果目录，保留历史记录。

```powershell
$path = 'test-results/agent-experience-20261228/plan-matrix'
$name = 'repeat-' + [System.Guid]::NewGuid().ToString('N')
node --import tsx "$path/review.cjs" "$PWD" "$name"
node "$path/label-paint.mjs" "$path/$name-glyphs"
node scripts/desktop-button-controls-required.mjs "$path/$name-buttons.json"
node scripts/desktop-control-lists-required.mjs "$path/$name-lists"
node scripts/desktop-collapse-controls-required.mjs
```

本轮的[计划复验脚本](review.cjs)复用[目标夹具](../../agent-core-repair-20261228/planux/goal/fixture.tsx)、[审批夹具](../../agent-core-repair-20261228/planux/actions/fixture.tsx)和[版本切换样本](matrix.tsx)。[标签脚本](label-paint.mjs)使用[独立按钮样本](label-paint.jsx)。本报告不覆盖其他设备像素比、真实模型结果、实际授权及执行成功率，也不构成安装包发布验收。
