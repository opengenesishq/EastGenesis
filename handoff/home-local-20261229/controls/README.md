# EastGenesis 更多与关闭按钮复验

2026 年 12 月 29 日 · Windows x64 · 本地 Chrome · 合成会话

[同屏查看顶栏、侧栏和面板](isolated-edges/light-comfortable-touch-1320-panel.png) · [查看改前记录](../../agent-resilience-20261228/controls-review/README.md) · [合并校验与文件摘要](isolated-summary.json) · [输入副本清单](isolated-snapshot.json) · [九个脚本的命令和退出码](isolated-commands.json)

**两处“更多”和四处关闭在鼠标下为 28 × 28，在浏览器模拟粗指针下为 44 × 44。** 记录的 224 次坐标激活均命中目标按钮。复验还发现，拖高终端时长草稿会盖住按钮上方 18 像素。限制草稿高度后，28 组拖拽都成功改变 20 像素，草稿保留 422 字，消息区最少 152.7 像素，草稿框与分隔条之间保留 14 像素。

## 同类动作对比

下表的截图来自浅色舒适密度下的模拟触摸布局。切换键盘焦点后截取 60 × 60 像素的现场图。不同按钮所在行的底色可不同。查看[深色同屏](isolated-edges/dark-compact-touch-1320-panel.png)、[计算样式及两轴命中](isolated-review/measurements.json)和[每次按下、抬起、点击的实际目标](isolated-edges/measurements.json)。

| 操作与维护位置 | 改前 | 改后 | 粗指针边长 | 图标与描边 |
| --- | --- | --- | --- | --- |
| 顶栏更多 · ChatView | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-more-header-focus.png) | ![改后](isolated-review/light-comfortable-touch-more-header-focus.png) | 28 → 44 | Ellipsis 16 / 2 |
| 侧栏更多 · Sidebar | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-more-sidebar-focus.png) | ![改后](isolated-review/light-comfortable-touch-more-sidebar-focus.png) | 44 → 44 | Ellipsis 16 / 2 |
| 查找关闭 · ConversationFindBar | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-close-find-focus.png) | ![改后](isolated-review/light-comfortable-touch-close-find-focus.png) | 28 → 44 | X 15 / 2 |
| 弹窗关闭 · EGDialogHeader | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-close-dialog-focus.png) | ![改后](isolated-review/light-comfortable-touch-close-dialog-focus.png) | 28 → 44 | X 15 / 2 |
| 浏览器标签关闭 · BrowserTabStrip | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-close-tab-focus.png) | ![改后](isolated-review/light-comfortable-touch-close-tab-focus.png) | 28 → 44 | X 15 / 2 |
| 例行任务面板关闭 · PanelClose | ![改前](../../agent-resilience-20261228/controls-review/release-check/light-comfortable-touch-close-panel-focus.png) | ![改后](isolated-review/light-comfortable-touch-close-panel-focus.png) | 28 → 44 | X 16 → 15 / 2 |

所有数值以 CSS 像素计。保留小号 EGButton 与 EGActionIcon，统一使用文字型图标按钮、圆角 8、前景色混入 9% 的悬停底色和 2 像素内侧焦点。面板关闭沿用 closePanel 名称，和普通关闭共用同一个 X 图形。真实 PanelClose 采用小号，常规按钮专项另保留中号 closePanel 检查。侧栏的更多按钮与会话按钮并排占位，键盘进入、鼠标悬停或菜单展开时显示，粗指针下常显。关闭运行信息同步采用相同样式，尚未单独测试该入口。

左右与底部面板的六处开合继续使用方向图标 16、描边 1.8，鼠标舒适或紧凑分别 32、28，粗指针 44。归档内容展开仍用 14、1.9 的箭头。附件移除、清空输入、取消编辑、返回、审批与删除保持各自的交互。本轮没有把其他页面所有使用 X 的操作等同为普通关闭。[静态清单](isolated-inventory.json)还保留 68 处 bare 按钮以及 284 处带旧类名的按钮，两类统计可能重叠。

## 现场和复验

1. [英文窄窗首次失败](title-first/report.json)中，320 宽时标题仅 110，审批提示换行，标题栏增高至 56。减小间隔并根据标题栏宽度切换资料入口后，[320 英文](isolated-title/main-en-dark-320.png)与[320 中文](isolated-title/main-zh-light-320.png)的标题实宽均为 116，344 宽为 126，360 宽为 142。上轮模拟触摸 320 和 360 宽分别为 118、158。保留原验收下限 112 和最大栏高 44，长标题可以打开全文并按 Esc 回焦。[标题记录](isolated-title/report.json)覆盖原 339 项，加入 335、336 等临界宽度后共 451 项，含主窗和独立窗 400 种状态。每个状态额外断言“更多”实宽和实高均为 44。
2. 在 [344 × 840 失败现场](edges-third/light-comfortable-touch-344-failed.png)，将终端从 360 拖到 380 高，[纵轴只命中 26](edges-third/measurements.json)。[修复后](isolated-edges/light-comfortable-touch-344-docked.png)，仅在终端嵌入对话下方时，以实际对话区高度的 30% 限制可滚动草稿，最大 330。终端开合按钮横纵轴均命中 44。浅色中文该组实点上沿 (310, 469)、下沿 (310, 511)、中心 (310, 490)，事件均落在目标按钮内。边缘以距边界 1 像素计，浏览器可能对最终 click 坐标微调，明细逐个保留。
3. 320、344、360、600、760、900、1320 七种宽度各跑四组，覆盖中文浅色舒适模拟触摸、英文深色紧凑模拟触摸、中文深色舒适鼠标、英文浅色紧凑鼠标。共 98 次鼠标和 126 次模拟触摸坐标激活，后者含 42 次终端开合。每次检查相邻控件交叠、整数坐标十字轴、可信事件及实际效果。窄窗侧栏打开菜单后，Esc 只关闭菜单并回焦，抽屉继续打开。浏览器页签用模拟接口核对关闭对象与焦点回到新建按钮。另有 [108 个基线样本与 90 条操作](isolated-review/measurements.json)，包括 Enter、Esc、Shift+Tab 和 Tab、悬停以及开合。两项测试包含相同场景，不合并成整机通过率。
4. 原有[展开计划、两项审批与 422 字草稿](isolated-compact/report.json)的 8 组窗口、296 项检查通过，消息区最少 72。另有[按钮 8 组](isolated-buttons.json)、[开合 29 项](isolated-collapse/results.json)、[页签 60 项](isolated-tabs/results.json)、[设置 118 项](isolated-settings/results.json)。未产生外部请求，未执行实际终端命令或模型、支付、审批操作。

## 复跑和边界

在项目根目录使用已安装依赖，参数换成未用过的名称。脚本在临时目录复制项目源码与合成夹具，复用已安装依赖。只将测试证据和摘要复制到本目录。命令中的 `isolated` 是本轮证据前缀。

```powershell
node test-results/home-local-20261229/controls/snapshot.cjs repeat
node test-results/home-local-20261229/controls/collect.cjs --title test-results/home-local-20261229/controls/isolated-title/report.json
```

保留早期采集。edges-first 的键盘接口不兼容，edges-second 与 edges-debug 找到了非活动的同名按钮，改为核对实际焦点元素。edges-third 复现终端遮挡。edges-fourth 的两个模拟环境共享了浏览器草稿存储，改为每组独立上下文并检查初始草稿为空。edges-fifth 全部跑通。首次合并的 [verified 系列](verified-commands.json)九个命令均正常退出，但采样期间工作区发生变化，未作为共同版本证据。本批以 isolated 系列的同一输入副本为准。副本内的 2,080 个文件在测试期间保持不变。复制后外部工作区的 WelcomeView.tsx、PersonalTaskRecoveryPanel.tsx 和 local-plan-dispatch-required.cjs 有变动，后续整合版需单独复跑。

本轮仅验证本机渲染。真实触屏、系统缩放、读屏、中文输入法、跨显示器、macOS、真实浏览器与终端服务、安装版仍需另验。局部复验不代表通过发布验收。

