# EastGenesis 桌面控件与组件统一审查

2026 年 12 月 27 日 · Windows x64 · 0.1.9 候选 · 独立审查

**结论　桌面控件尚未统一。暂停批量接入 EG 组件，优先修复追问、键盘和审批状态。** 用户打开应用后应该能直接说出任务，看完回答可以接着写。当前一条简单消息就会带出多层标题、执行说明、成果、验收和统计，反而看不到下一次发送。

[下一步整改任务书](EastGenesis-桌面简化与组件统一整改任务书-20261227.md)　·　[逐入口迁移表](../test-results/design-system-recheck-20261227/migration.csv)　·　[第四次组件复验](EastGenesis-DS整改第四次独立复验-20261227.md)　·　[证据与复跑方法](../test-results/design-system-recheck-20261227/README.md)

## 1　同一个发送动作，三套样式

下图从实际 Electron 截图原位裁出，三个位置从左到右依次为新任务、主窗追问、独立任务窗。各图都已经填入文字，按钮处于启用态。

![浅色下三处发送分别为红、金、近黑底](../test-results/design-system-recheck-20261227/crops/send-light.png)

![深色下三处发送分别为红、金、近白底](../test-results/design-system-recheck-20261227/crops/send-dark.png)

| 入口 | 实取大小和形状 | 浅色主题图标与底色 | 深色主题对比度 |
|---|---|---|---:|
| [新任务](../test-results/design-system-recheck-20261227/surfaces/enabled-light/home-enabled.png) | 34 × 34，圆角 10 | 白箭头 / `#D60000`，5.44∶1 | 5.44∶1 |
| [主窗追问](../test-results/design-system-recheck-20261227/surfaces/enabled-light/chat-tall.png) | 30 × 30，圆形 | 白箭头 / `#FFC700`，**1.56∶1** | 12.42∶1 |
| [独立任务窗](../test-results/design-system-recheck-20261227/surfaces/enabled-light/detached-enabled.png) | 30 × 30，圆形 | 白箭头 / `#161616`，18.10∶1 | 17.67∶1 |

主窗为看清控件临时增高到 1320 × 1010。常用的 1320 × 860 下按钮已经超出底边。独立窗缩至 600 时，按钮又变成 34 × 30。浅色主窗的启用图标低于本方案建议的 3∶1。[原图坐标](../test-results/design-system-recheck-20261227/crops/origin.json)和[两主题测量](../test-results/design-system-recheck-20261227/surface-summary.json)可复算。

以下源码位置以 `src/renderer/src` 为起点。组件文件位于 `components` 及其子目录。

- 首页从 `components/WelcomeView.tsx:381` 渲染。`components/welcome-simple.css:194` 单独设红色与尺寸，另有 `styles.css:2473` 和 `components/codex-desktop-shell.css:365` 的同名规则。
- 追问由 `components/Composer.tsx:739` 渲染。`styles.css:13–16,35–38,1805` 以主题指定强调色和文字色，`components/codex-desktop-shell.css:2` 把主窗强调底改成金色，浅色文字仍是白色。`components/composer/desktop-composer.css:16` 又定义了尺寸。
- `TaskWindowApp.tsx:90,108` 使用独立外壳，相同 Composer 取得另一组主题值。局部样式可以让同一组件跨窗口变样。应把动作、图标、前后景、启用状态和尺寸一起交给公共发送控件，两种窗口使用同一对语义颜色。

## 2　按用户影响排序

### P0　回复出来后，接不上下一句

复现方法为在新配置连接本机合成服务，发送“写一段读书会通知，仅返回文字。”。收到答复后输入“再简短一点。”，保留为草稿。

![现状，1320 × 860 的主窗出现自动扩写的目标、两层标签与验收统计，输入区在底边之外](../test-results/design-system-recheck-20261227/surfaces/session-light/answer-1320.png)

| 原样产品实测 | 结果 | 影响 |
|---|---|---|
| 1320 × 860，回复刚结束 | 发送按钮顶边 y≈1174，可见高度 0 | 首屏没有下一步入口 |
| 同尺寸，[已填追问](../test-results/design-system-recheck-20261227/surfaces/enabled-light/answer-enabled.png) | y≈896.7，按钮已启用但中心不可命中 | 聚焦输入框仍不能点发送 |
| 同尺寸，[关掉成果栏](../test-results/design-system-recheck-20261227/surfaces/enabled-light/chat-enabled.png) | y≈860.5，仍不可命中 | 仅关闭右栏无法解决 |
| [600 × 520](../test-results/design-system-recheck-20261227/surfaces/session-light/answer-600.png) | 左栏 228，右栏 280，正文只剩 **92** | 标题竖排，正文与控件被挤出 |
| [未连接的 360 × 520](../test-results/design-system-recheck-20261227/desktop/narrow/start-360.png) | 输入宽 76.7，连接按钮只露 5.3 / 34 | 手动折栏后输入宽 248.7，按钮才完整可点 |
| [独立窗 1100 × 820](../test-results/design-system-recheck-20261227/surfaces/enabled-light/detached-enabled.png) | y≈768.3，中心可命中 | 同一个任务换窗口，追问体验不同 |

两种主题、五档主窗宽度、有无成果栏共 20 次首答后几何采样，发送位置均落在视口下方。这里统计空输入时按钮所在位置。另用已填文字的 1320 宽样本验证实际命中。没有据此推断所有键盘发送都失败。

**定位试验**　`components/AppListView.tsx:41,75` 增加了 `.experience-pane` 与 `.experience-session`。在渲染源码中未找到二者的专属 CSS。将已构建应用放在临时配置里，仅向当前文档加两条纵向可收缩布局规则。

| 1320 × 860，同一条未发送草稿 | 工作台实际高度 | 发送按钮 y | 中心命中 |
|---|---:|---:|---|
| 原布局 | 1173.7 | 896.7 | 否 |
| 仅约束外层 | 1173.7 | 896.7 | 否 |
| [两层一起约束](../test-results/design-system-recheck-20261227/experiment/light/both-draft-1320.png) | 808 | 808.3 | 是 |

浅深两主题一致，草稿保持。另有一个容易漏掉的情况。[600 宽只修高度](../test-results/design-system-recheck-20261227/experiment/light/both-draft-600.png)时，输入容器右边是 x=320，发送按钮却从 x≈423.4 开始，点得到但已越过正文。关右栏并折左栏后正文回到 [544 像素](../test-results/design-system-recheck-20261227/experiment/light/no-panel-collapsed-600.png)。[360 宽](../test-results/design-system-recheck-20261227/experiment/light/no-panel-collapsed-360.png)仍有轻微越界。开发需同时修高度、左右栏和输入工具行。验收要检查按钮是否完整落在父容器内。此试验随窗口关闭失效，产品文件未改。[浅色试验](../test-results/design-system-recheck-20261227/experiment/light/electron.json) · [深色试验](../test-results/design-system-recheck-20261227/experiment/dark/electron.json)

### P0　键盘回归已影响实际桌面

- **首次进入。** 上次构建按一次 Tab 从“现在配置模型”到“先进入工作台”。本次前台连续 4 次 Tab 仍停在第一个按钮。
- **命令面板。** Ctrl+K 后，过去按 Tab 能到“新建会话”“设置”。本次 Tab、Tab、Shift+Tab 都停在搜索框。上下键仍能移动选中项。
- **原因。** `hooks/use-focus-trap.ts:27–42,147–160` 对顶层所有 Tab 先取消默认行为，随后只处理首尾循环。`components/CommandPalette.tsx:18–22` 仅提供 Esc 处理。`App.tsx:145` 与 `TaskWindowApp.tsx:112` 按可见状态挂载面板，问题发生在面板打开时。

对比来自两个新配置的串行前台实测。[上次按键记录](../test-results/design-system-recheck-20261227/desktop/keyboard-prior/electron.json) · [本次按键记录](../test-results/design-system-recheck-20261227/desktop/keyboard-current/electron.json)。组件未接业务也可能通过共享钩子影响产品。

### P0 接入阻断　审批与禁用状态有歧义

- **现有产品。** `components/PermissionBar.tsx:67–100` 仍用高强调“允许”和弱化“拒绝”。两种限时范围使用同一文案，范围放在 `title`。只看按钮难以分辨对象。[隔离渲染图](../test-results/design-system-recheck-20261227/screens/edges/permission-fixture.png)使用产品组件与合成请求，未接 IPC，未点击真实授权。
- **待接入组件。** 在 EGApproval 中先提交 A，未结算时换到 B，再回 A 点一次，A 的本地回调累计 **2 次**。另传 `onDiff` 时，批准、拒绝、过期和失败四种状态仍显示可用提交按钮，内部保护函数挡住了本次回调。`EGButton` 使用字符串 `aria-disabled="true"` 时，点击、回车、空格共触发 3 次，布尔值 `true` 为 0 次。[混合状态截图](../test-results/design-system-recheck-20261227/screens/edges/mixed.png) · [回调计数](../test-results/design-system-recheck-20261227/edges.json)
- **判断。** 未证明真实操作重复执行。当前应先修可用状态和请求身份，再按双窗、主进程与执行记录另验。不能将测试卡片直接接入业务审批。

### P1　设置、标签页与快捷键使用多套规则

| 问题 | 现象与定位 | 整改方向 |
|---|---|---|
| 设置目录挤占正文 | [360 宽模型偏好](../test-results/design-system-recheck-20261227/surfaces/shell-light/tab-models-360.png)目录占 180 像素。两主题均有 7 / 21 个页面外层面板横溢 | 窄窗先显示目录，点选后全宽详情，返回保留搜索与位置 |
| 下拉名称缺失 | 默认页的厂商、模型、权限三个下拉在可访问性树中无名称，点击标题无焦点。展开后再多 Drive 档位、自动调度策略，共 5 个。`SettingsModal.tsx:582,600,625,835,1034` | 一行一个有效标题，绑定真实控件。错误、提示和必填同步 |
| 同类设置排版不同 | [通用](../test-results/design-system-recheck-20261227/surfaces/shell-light/tab-general-1320.png)“运行中追问”出现两次。下拉在通用为 30 或 31.3 高，在[路由](../test-results/design-system-recheck-20261227/surfaces/shell-light/tab-routing-1320.png)为 36 高，圆角从 6 到 9。复选框有 13 和 15 两种 | 明确舒适和紧凑规格。行容器负责排版，输入负责值与键盘，避免内外各写一遍标题 |
| 同屏页签行为冲突 | `WorkbenchRoot.tsx:635–647` 外层 6 项按右键可切换，`StudioResultPanel.tsx:443–464` 内层 4 项不动。600 和 360 宽时外层 6 项均没有可访问名称 | 合并重复导航。共用页签键盘行为。`workbench/modern-workbench.css:164–168` 隐藏文字时仍保留名称 |
| 快捷键与系统不符 | [Windows 菜单](../test-results/design-system-recheck-20261227/surfaces/expanded-light/footer-menu-1320.png)显示 `⌘,`，实际 `Ctrl+,` 可用。`components/SidebarFooter.tsx:53` 写死平台符号 | 读取 `desktop-keyboard.ts` 与 `src/shared/desktop-shortcuts.ts` 的实际映射，跟随平台和用户设置 |

360 宽横溢按 `.settings-pane.scrollWidth − clientWidth > 1` 统计。控制中心 204、状态 87、用量与费用 83、外观 26、模型偏好 20、环境 13、插件 4 像素。600 与 1320 宽该项均为 0。名称检查取 Chromium 可访问性树，系统读屏仍待验证。[默认页记录](../test-results/design-system-recheck-20261227/surfaces/shell-light/electron.json) · [展开及标签点击](../test-results/design-system-recheck-20261227/surfaces/expanded-light/electron.json) · [按键与对比度](../test-results/design-system-recheck-20261227/surfaces/enabled-light/electron.json)

## 3　为什么样板做了，正式界面仍然不统一

`main.tsx:5,16–20` 导入了令牌，开发模式动态加载样板。样板展示 15 种 EG 组件。扫描 `src/renderer/src` 下除 `design-system` 外的 182 个业务 TSX、125 个 TS，未找到业务页直接使用 EG 组件。50 个业务 CSS 文件中也未发现直接读取 `var(--eg-*)` 的声明。构建入口 CSS 已含 91 个不同的 EG 变量，令牌存在与页面实际使用须分开验证。

| 代码区域 | 按钮 | 输入 | 下拉 | 多行 | 合计 |
|---|---:|---:|---:|---:|---:|
| 设置与控制中心 | 206 | 118 | 79 | 7 | 410 |
| 工作面板与资料 | 286 | 62 | 33 | 20 | 401 |
| 对话输入与窗口 | 91 | 12 | 11 | 12 | 126 |
| 连接与模型配置 | 43 | 44 | 19 | 8 | 114 |
| 首页导航与活动 | 39 | 4 | 2 | 1 | 46 |
| 审批与恢复 | 23 | 0 | 0 | 1 | 24 |
| **合计** | **688** | **240** | **144** | **49** | **1,121** |

按文件路径归类，160 个文件含原生 JSX 控件声明。条件分支也计入，循环生成的实例不重复计数。**这 1,121 处是排查清单，不能等同于缺陷数，也无需逐个包一层组件。** 现有样式类和业务封装仍有可复用部分。动态属性和外部组件需要实测。[源码摘要](../test-results/design-system-recheck-20261227/source/summary.json) · [逐行控件](../test-results/design-system-recheck-20261227/source/controls.csv) · [复合交互](../test-results/design-system-recheck-20261227/source/composites.csv) · [样式规则](../test-results/design-system-recheck-20261227/source/css-selectors.csv)

优先处理以下三类重复实现。

1. `ProviderAdvancedConfigEditor.tsx:580,588,592`、`ProviderAnthropicRuntimeSection.tsx:123,146,172` 和 `ProviderGeminiRuntimeSection.tsx:59,74,90` 各有一套选择、布尔、数字字段。提取公共字段时必须保留继承、否、零、空值、单位与上下限。
2. `settings/DesktopPreferences.tsx:12,19` 自建设置行和开关。将已有设置行收敛为单一入口，连接现有控件。普通开关、三态继承、单选和立即保存应分别处理。
3. 另有 13 处 `tablist`、5 处 `dialog` 声明、14 次 `window.confirm`、60 处 `details` 和 10 处全局键盘监听注册。优先统一按键、返回焦点、作用范围和危险操作。保留需要系统或编辑器处理的行为。静态命中仅供人工复核。[命令式交互清单](../test-results/design-system-recheck-20261227/source/imperative.csv)

## 4　建议收敛到这样的工作台

![设计提案，同类简单任务只显示原话、回答、查看过程与可继续输入的底栏](../test-results/design-system-recheck-20261227/prototype/light-1320-response.png)

默认首屏只需最近会话、一个输入区和必要操作。普通问答展示原话与回复，生成的任务说明折叠到“查看过程”。文件、终端、差异和验收由用户按需打开。需要决定、真实失败或外发范围有变化时就地提醒。不得用简化界面掩盖错误、待办或授权范围。

[新任务草稿](../test-results/design-system-recheck-20261227/prototype/draft-1320.png) · [窄窗审批](../test-results/design-system-recheck-20261227/prototype/light-360-pending.png) · [只读差异](../test-results/design-system-recheck-20261227/prototype/light-360-diff.png) · [离线交互提案](../test-results/design-system-recheck-20261227/prototype/workspace.html)

## 5　审查范围与裁决

- **本轮完成。** 静态盘点覆盖全部 15 个工作面板注册项、21 个设置项和 `office → appearance` 兼容路径。实际桌面覆盖首启、导航、搜索、命令、活动、连接、设置、合成首问、结果页、收栏、独立窗。21 个设置入口在两主题、三种宽度打开，另看 4 页展开态。其余专业面板的完整业务操作待验。
- **核验方式。** 新建临时配置，Windows 上使用新构建的 Electron。会话只连接 127.0.0.1 合成回复。每个会话采样环境仅一条模型列表请求和一条合成回复。没有访问真实服务、执行工具或批准真实请求。原型独立检查 [72 组布局与 56 项交互](../test-results/design-system-recheck-20261227/prototype/check.json)，不计入产品通过数。
- **结论。** P0-3 布局可先改。P0-2 组件批量接入暂缓。0.1.9 维持暂缓正式发布。重启恢复、冷却、审批审计、安装升级与签名沿用 2026 年 12 月 24 日 Phase 3 裁决，未在本轮重新放行。项目业务源码与原构建保持原样。
