# EastGenesis 桌面公共按钮横向审查

2026 年 12 月 28 日 · 整改前基线 · 仅审查，未改产品代码

[打开离线对照页](review.html)　[六组截图](comparison.png)　[按钮清单](buttons.csv)　[样式候选](styles.csv)　[数据核验](verification.json)

**优先修计划任务“删除”悬停时的红字红底，再处理“更多”、刷新和关闭。** 按钮已共用 React 入口。图标由调用页面传入，部分按钮让页面决定全部样式，容器选择器还能改写图标、标签、边框和焦点。这三处都需要收口。

## 同一个操作在不同位置的表现

数值为 CSS 像素。描边取 SVG 的 stroke-width，按 24 单位视图框记录。图标放大后线条也会变粗。示例中的 17 / 2 与 16 / 2 换算到屏幕坐标约为 1.42 与 1.33。按原始测量比较，截图为阅读方便做了放大。下文路径相对 `src/renderer/src/`。

| 位置与操作 | 横向对比 | 原因与优先改动 |
| --- | --- | --- |
| [计划任务删除](close/verification/light-full-hover.png) | 中文舒适 42×28，标签 12。悬停文字对比度浅色 1.51∶1、深色 1.95∶1 | `styles.css:14853` 改红字，`design-system/components.css:62` 改深红底，`components/routines/routine-editor.css:27` 只处理常态。危险按钮成对管理字色与背景 |
| [更多](more/more.png) | 聊天顶栏 / 侧栏会话均为 28×28。Ellipsis 17 / 16，描边都为 2，圆角 8 / 6，浅色悬停为淡红 / 浅灰 | `components/ChatView.tsx:247` 用 text + icon-btn，`components/Sidebar.tsx:446–450` 用 bare + session-action。统一按钮内部，保留侧栏按行显示与键盘可见行为 |
| [图标刷新](settings/settings-buttons.png) | 授权额度、网关、用量均为 28×28。一个使用字号 17 的字符 ↻，其余两个使用 15 和 14 的 RefreshCw | `components/settings/ProviderAuthorizationQuota.tsx:27`、`ProviderGatewayPanel.tsx:27`、`ProviderUsageDashboard.tsx:335`。统一同档图标和忙碌反馈 |
| [文字刷新](settings/findings.md) | 历史与插件均为 ghost sm、50×28、类名相同。深色历史边框 #3D3D46 → #666666，插件两态均透明，公共对照边框保持 #3D3D46 | `styles.css:1775` 和 `components/workbench/plugin-registry.css:67` 分别接管了悬停与常态。保留换行，移除同档按钮的局部颜色规则 |
| [关闭、清空、移除](close/comparison.png) | 页签 23×22 / X 12 / 圆角 4，查找 28×28 / X 15 / 圆角 8，恢复中心舒适 32×32 / X 16 / 圆角 8。搜索清空 28×28 / X 13。页签和权限草稿移除四组悬停图均与静止图一致 | `components/workbench/browser-tabs.css:9–10` 使用未取到值的 --bg-hover。权限草稿由 `components/settings/settings-layout.css:52` 覆盖。分小号、中号，保留清空、移除、丢弃变更各自的文字与确认逻辑 |
| [导航图标](render/home-light-comfortable.png) | 新任务、活动、设置目录实测图标边长均 16，描边 1.8 / 2 / 1.6。舒适高 32，紧凑高 28 | `components/ChatHeaderIcons.tsx:75–77`、`components/Sidebar.tsx:490`、`components/settings/desktop-settings.css:38`。最后一条把通用目录声明的 14 / 2 改成 16 / 1.6。[设置实屏](render/settings-light-comfortable.png) |
| [取消、数据保留刷新](settings/findings.md) | 账单与 WebDAV 取消同文案同类名，外壳字号均 12。内部标签分别 12 正文色与 11 次要色，按钮 50×28 与 48×28。数据保留也出现 11 像素灰字 | `styles.css:7693,10612–10615` 的容器 span 规则作用到按钮子节点。把说明样式限定在实际说明元素 |
| [选择模型](composer/compare-rows.png) | 同一文案下首页宽 85.5、圆角 0、无悬停底色。主聊天与任务窗宽 96、圆角 8、悬停有底色 | `components/welcome-simple.css:46–56` 中的层级未命中 `components/composer/desktop-composer.css:74–104`。三个位置共用触发器样式 |
| [发送、语音与焦点](composer/compare-light.png) | 发送 ArrowUp 18 / 2.2、语音 Mic 16 / 2 已跨窗口一致。主窗口部分按钮有 2 像素额外轮廓，任务窗仅有组件焦点阴影 | `components/codex-desktop-shell.css:333–334` 与 `design-system/components.css:44` 同时生效。由一处负责可见焦点，保留原生控件与强制颜色模式的轮廓 |
| [运行同一测试](workbench/README.md) | 差异页 117×28、透明边框，测试页 30×30、灰边，Play 均 14 / 2。运行反馈分别为 LoaderCircle 与旋转的 RefreshCw | `components/workbench/DiffPanel.tsx:103–105,409–410` 对比 `TestPanel.tsx:22–30,64–72`。统一外壳高度、状态和反馈，命令名已可见时允许纯图标 |
| [审批与回退](approval/overview.png) | 产品中允许、限时允许和拒绝同等醒目。样板把拒绝画成危险按钮。关闭旧边框声明并复原后，工具卡查看差异、回退弹窗关闭/取消/回退代码、计划任务取消共 5 处 × 4 组合有变化 | 产品 `components/conversation-layout.css:94–100` 的中性决定组应保留。样板与组件默认值对齐产品，`styles.css:1775` 的悬停覆盖单独清理 |

## 建议的整改顺序与验收

以下数值为建议稿，当前产品未应用。可以在现有 EGButton 上增加小号和中号图标约定及按用途复用的封装。页面管理位置、可见条件和业务动作。禁止靠一条全局 svg 规则改动所有图标。

| 顺序 | 改动范围 | 验收条件 |
| --- | --- | --- |
| P0 可读性 | 先修删除的悬停前景与背景，单独提交 | 浅深主题、舒适和紧凑下，启用时常态、悬停、按下、键盘焦点的 12 像素文字对比度均建议 ≥ 4.5∶1。保留原确认流程，取消不触发删除 |
| P1 公共操作 | 同类“更多”统一 28×28、16 / 2、圆角 8。工具栏刷新、复制、编辑建议 28×28、14 / 2。小号关闭 28×28、15 / 2，抽屉关闭 32 或紧凑 28、16 / 2。导航统一 16 / 1.8 | 相同用途、同档位在四种组合下比较实际热区、图标、描边、圆角、边框及悬停颜色。窄页签不裁切，键盘可到达，无障碍名称含目标。已有触屏大热区不缩小 |
| P1 局部样式和状态 | 先收窄 span、.btn:hover 和外壳焦点规则，再逐组迁移更多、刷新和取消。统一等待、禁用与图标反馈 | 同类文字与图标继承预期颜色，实测子节点字号符合标准。仅一套清晰焦点反馈，加载不抖动、不重复提交。检查原生、bare、图标与文字按钮，保留不可用状态和强制颜色可见性 |
| P2 布局与语义 | 统一模型触发器，样板跟随产品审批。保留主发送、首启主操作和破坏性操作各自的层级 | 同文案同层级达到同一视觉效果。允许与拒绝同权重。带图标的保存可随内容变宽。文字按钮允许本地化换行。未保存草稿、关闭、丢弃变更和执行决定都保留原交互 |
| 后续回归 | 将同类对照样本纳入已有桌面验证 | 记录使用状态和最终样式，比较 SVG、内部标签及按钮盒。按四种主题密度查常态、悬停、焦点、按下、禁用及适用的加载态，补窄屏、高缩放和真实键盘操作。组件引用计数单独报告 |

## 证据与覆盖范围

- [源码清单](inventory.json) 检查 150 个业务文件的 682 处 EGButton 使用点，588 处完整样式、94 处 bare。418 处含 btn 或 btn-*，其中 408 处完整样式、10 处 bare。另有 17 处带 icon-btn，各类别可重叠。清单和组件接入扫描逐点比对了文件、行列、模式与可识别类名。复用组件只计定义处，含已完成面板折叠的公共定义。未把它列为新问题。
- [图标统计](summary.json) 中，直接识别的 X 有 12–16 五档，RefreshCw 有 13–16 四档。6 处动态类未完全枚举、2 处含展开属性。24 处设计系统内部或样板调用单列。字符、条件分支和包装组件可能需要人工确认。[样式候选表](styles.csv) 遍历 64 份 CSS，列出 582 条相关选择器记录，含按钮类、原生选择器及已定位的父层 span。候选只用于查找源码，最终样式需要看真实渲染。
- [Electron 记录](render/electron.json) 对同源正式构建跑了两轮，使用隔离临时用户，首启、首页、设置和搜索中 12 个位置 × 4 种主题密度，共 48 组静止数据逐项一致。第二轮附悬停与可见焦点截图。用按键切换输入模式后定点聚焦，不覆盖整条 Tab 顺序。两轮未使用真实账号或保存设置。当前工作区已有 out 与隔离构建分开，结论仅对应校验过的构建。
- 其余为 Chrome 离线实际组件和模拟数据。[关闭与删除](close/README.md) 44 组另加 2 次复测，[更多与消息](more/README.md) 20 个实例，[输入区](composer/README.md) 120 个实例，[设置](settings/findings.md) 56 组含 8 组对照，[工作台](workbench/README.md) 36 个面板状态，[审批](approval/README.md) 96 组含 48 组产品。统计单位和样本存在重叠，不合并为缺陷数或覆盖率。
- 未改业务源码，未发起真实删除、授权、任务执行或对外发布。未对全部 682 处进行逐页实测，未验证已安装版本和修后效果。本次结果用于整改前定位。

## 本地查阅与复核

双击 `review.html`，保留同级证据目录。横向对照支持分类筛选与原图，桌面实测支持切换主题和密度，源码清单可按文件名、图标、类名检索。也可直接使用 CSV。

在带有项目依赖和 Chrome 的工作区根目录，可用下列命令重建清单、对照页与核验记录。命令会更新报告目录中的同名生成文件。历史页面采样脚本依赖当时的隔离构建和目录布局，复查截图与清单无需重新运行 Electron。

```powershell
$review = 'test-results/desktop-button-audit-20261228'
node "$review/scan.cjs"
node "$review/report.cjs"
node "$review/verify.cjs"
```

`verify.cjs` 以相邻目录 `desktop-panel-toggles-20261228/build.json` 的源文件摘要为基准，可追加原独立构建根目录来核对产物。版本变化后应采集新基线。[核验记录](verification.json) 的通过仅表示采集和报告检查成功。
