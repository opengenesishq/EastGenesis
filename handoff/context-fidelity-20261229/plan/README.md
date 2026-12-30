# 计划、目标和审批的按压复验

2026 年 12 月 29 日 · Windows · Chrome 159 · 隔离档案 · 真实 React 组件，合成数据和回执

**31 组按压通过。预算刷新时保留原操作，目标、版本、审批或接收方变化时取消旧操作。** 另外验证了长按 Enter、20 步计划的键盘滚动和预算输入。不连接真实模型，不产生费用。

[原版记录](baseline/report.json) · [修复版记录](verified/report.json) · [复跑脚本](../../../scripts/plan-budget-press-required.cjs) · [文件摘要](manifest.json)

## 从按下到抬起

| 场景 | 原版 | 修复版 |
| --- | --- | --- |
| 预算读取、读取失败、待核对、恢复，18 组 | 7 组原控件仍收到点击，11 组未收到。原控件收到点击的组里也存在 1 像素按压位移或更大的预算变化。 | 18 组在按压期间按钮坐标保持不变，原控件各收到一次可信点击，触发预期操作。 |
| 计划、审批状态或回执、模型、实际路由、同标识连接、目标变化，13 组 | 13 组都收到了本应取消的旧点击。包括在 v1 按下、v2 抬起，模拟审批回调收到了 v2。 | 13 组旧操作均取消，焦点回到计划或持续目标标题。两组换版测试分别用鼠标和空格重新确认，均只批准 v2 一次。 |
| 长按 Enter | 同一版本的审批回调调用 2 次。 | 审批回调调用 1 次。 |

在 360 像素宽的执行面板里，预算返回时“查看执行计划”的上边缘由 559.86 移到 698.72 像素。改后先给预算区留出行高，只在用户按住下方控件期间固定当前高度，回执仍即时更新，释放后恢复自然高度。每次按下重新测量。英文待核对提示变长、缩短后连续按压也能命中。

| 同尺寸截图 | 按下 | 预算返回，尚未抬起 |
| --- | --- | --- |
| 原版 | [读取中](baseline/review-down.png) | [目标下移](baseline/review-held.png) |
| 修复版 | [读取中](verified/review-down.png) | [坐标保持](verified/review-held.png) |

## 键盘与费用区

- 20 步合成计划，宽 320、344、360、600、760、900、1320。每种宽度各测中文浅色舒适和英文深色紧凑，共 14 组。原版从“编辑目标”按 Tab 会跳过滚动容器。改后可见焦点落入详情，End 到底、Home 回顶，固定操作区位置不变，末个刷新按钮与操作区相距 4 至 4.5 像素。可看 [320 中文](verified/end-320-zh.png)、[320 英文](verified/end-320-en.png) 和 [600 中文](verified/end-600-zh.png)。窄窗到末尾时首行可能只显示一部分，可向上滚动。
- [费用汇总](verified/budget-summary/report.json)通过 38 项检查，含 32 组嵌入宽度和样式搭配。[收费截止与编辑](verified/deadline/ui.json)通过 6 项，覆盖并发更新、保留未编辑时间和金额字段。
- 输入位置由 Chromium 的鼠标、键盘事件产生。用真实组件接收合成的异步数据，读取浏览器记录的命中对象和模拟动作。按压测试将两个等宽组件并排渲染，按表中宽度测量单个面板。键盘测试调整浏览器视口。没有进行系统级触摸、输入法、读屏、跨显示器或安装版验证。未以此证明真实跨进程竞争、后端只结算一次或真实账单。
- 早期 [before](before/report.json) 和 [after](after/report.json) 仅有 29 组。补测同一面板第二次按压时发现缓存旧高度，已改为每次重测。最终对照采用同一版 31 组脚本，结果不与早期试跑重复计数。

## 复跑

在含源文件、资源和现有依赖的隔离副本根目录运行。若默认浏览器路径不可用，可通过环境变量 `CHROME_PATH` 指定本机 Chromium。每条命令使用独立临时档案和合成样本。

```powershell
$evidence = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))
node scripts/plan-budget-press-required.cjs $evidence
node scripts/task-budget-summary-ui-required.cjs (Join-Path $evidence 'budget-summary')
node scripts/goal-billing-deadline-ui-required.cjs (Join-Path $evidence 'deadline')
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json
$evidence
```

原版按压复现退出码 1。修复版四条命令退出码均为 0。基线与修复版使用同一批隔离源码，仅替换此次修改文件。文件摘要覆盖本专项修改文件、复跑脚本和最终结果。
