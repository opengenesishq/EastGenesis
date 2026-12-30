# EastGenesis 公共按钮横向复核

2026 年 12 月 29 日 · Windows · Chrome 离线渲染 · 合成会话

[截图对照页](review.html)　[汇总](summary.json)　[108 条明细](matrix.csv)　[初始数据](complete/measurements.json)　[最终数据](release-check/measurements.json)　[中英长标题与触摸](release-touch/measurements.json)

**6 处面板入口的触摸范围已经统一为 44×44 CSS 像素。** 在 1320、900、760、360 和 320 像素宽度，中文浅色舒适、英文深色紧凑两种环境，每种各观察初始、侧栏切换、右侧面板和底部面板四个状态。120 个可见面板开合按钮都能从中心沿水平、垂直两轴命中完整 44 像素。祖先容器未裁切按钮，邻近控件未重叠。已核对原始 CSS、两轮中间变更和最终结果。

## 哪些应该一样

以仓库 src/renderer/src 为路径起点。按钮盒与 SVG 视口用 CSS 像素计，描边列是 SVG 的计算 stroke-width。图标箭头实际指向按下后面板移动的方向。表中舒适与紧凑均为鼠标环境。

| 操作和宿主 | 舒适 / 紧凑 | 模拟触摸 | 图标 / 描边 | 键盘焦点 | 组件来源 |
|---|---|---|---|---|---|
| 侧栏、抽屉、右面板、底部面板 | 32 / 28 | 44 | PanelLeft、Right、Bottom 的 Open 或 Close，16 / 1.8 | 内描边 2 | components/PanelToggle.tsx:23 |
| 侧栏归档开合 | 行高 32 / 28 | 行高 44 | ChevronRight，14 / 1.9，展开旋转 90° | 内描边 2 | components/Sidebar.tsx:452、DisclosureChevron.tsx:8 |
| 会话行更多 | 28 / 28 | 44 | Ellipsis，16 / 2 | 外圈阴影 | components/Sidebar.tsx:364 |
| 顶栏更多 | 28 / 28 | 28 | Ellipsis，16 / 2 | 外圈阴影 | components/ChatView.tsx:264 |
| 查找、弹窗关闭 | 28 / 28 | 28 | X，15 / 2 | 外圈阴影 | components/conversation-find.tsx:151、design-system/components/DialogHeader.tsx:28 |
| 浏览器页签关闭 | 28 / 28 | 28 | X，15 / 2 | 内描边 2 | components/workbench/BrowserTabStrip.tsx:58、browser-tabs.css:11 |
| 例行任务面板关闭 | 28 / 28 | 28 | X，16 / 2 | 外圈阴影 | components/workbench/PanelHeader.tsx:51 |

上述按钮圆角均为 8。面板开合的悬停色为前景色混入 8%，更多与普通关闭混入 9%。例行任务面板使用小号 ghost，保留 1 像素边框和独立悬停底色。公共图标映射见 design-system/components/ActionIcon.tsx:5。此前通用测试用中号按钮承载 closePanel，真实 PanelClose 传入的是小号。主窗更多和普通关闭仍为 28 像素，此次 44 像素变更只覆盖面板开合，侧栏更多沿用已有触摸处理。

## 为什么需要两次检查

1. 原始样式在 components/sidebar-navigation.css 的粗指针规则中给侧栏设置 44 像素目标。原 components/panel-toggle.css 的按钮选择器权重更高，仍取 --eg-h-md。侧栏收缩、展开和抽屉关闭在模拟触摸下分别只有 32 或 28 像素。全局覆盖实验证明把所有开合按钮改成 44 像素可行，同时会增高品牌行和终端栏。[原始 CSS 证据](complete/measurements.json) · [三种覆盖比较](touch/measurements.json) · [长标题比较](long-title/measurements.json)
2. 第一次工作区调整后，终端按钮虽有 44×44 的盒子，实际纵向只有 41 像素。10 个组合均由 workbench-dock-gutter 的伪元素占据最上面三行，见 components/workbench/modern-workbench.css:211。可在 [第一轮命中数据](actual-a/measurements.json) 中检索 misses，查看 y 为 0、1、2 的命中对象。
3. 首次留出 3 像素时，静态纵轴恢复到 44，[中间数据](touch-final/measurements.json) 能复查几何结果。触摸事件存在邻近目标调整，静态命中不足以判断边缘能否触发。最终留出 8 像素后，对每种环境和窗口宽度，用浏览器 touchscreen.tap 在顶部向下 1 像素、下沿向上 1 像素、中心各触摸一次。30/30 都有可信的 pointerdown、touchstart、pointerup、click，目标均为开合按钮或其子元素，且操作后面板处于收起状态。
4. 最终采用 design-system/design-tokens.css 中的 --eg-touch-target，以及 components/panel-toggle.css 的粗指针分支。components/sidebar-navigation.css 给品牌行上下各留 2 像素并保留 macOS 顶部规则。components/workbench/panel-header.css 在带开合按钮的终端头部留 8 像素，避开拖拽条。[最终触摸明细](release-touch/measurements.json) 中 10 个终端入口的纵轴都恢复 44 像素。品牌行和顶栏高 48，终端头高 53，嵌入式右面板页签头高 45。窄窗进入整页面板时使用返回按钮，页签头保留 44 或 40。

## 标题、焦点和旧类名

- 320 和 360 像素窗口中，标题按钮分别宽 118 和 158，内部文字盒为 120 和 160，字号 14。长标题保留开头并显示省略号。触摸打开标题后，10/10 与完整原文一致、无横向溢出，Esc 回到原按钮。[320 中文](release-touch/light-comfortable-touch-320-default-actual.png) · [360 英文](release-touch/dark-compact-touch-360-default-actual.png)。主窗 360 像素及以下的粗指针模式把标题栏左右留白各从 6 减为 2，标题宽度因此多出 8 像素。主窗最小宽度为 360，详见 src/main/index.ts:136。320 为附加压力测试。另在早期 280 像素试验中，英文最后一项页签处于横向滚动区域外，原版与临时覆盖均如此。
- 6 组各 18 个状态共 108 个样本，中心、整数坐标十字轴、悬停和 Shift+Tab 后 Tab 回焦均通过。6 组各 15 条操作记录包含两处更多的 Enter 打开和 Esc 回焦、归档切换、三个方向的面板开合、抽屉开合、关闭查找和弹窗等。页签关闭仅验证样式和命中。模拟触摸组也使用鼠标事件采集悬停。两套样本有重叠，不能相加计算整机通过率。
- 归档展开时，末行半像素采样落入下一条会话。下一行起点与归档按钮底边完全相等，整数像素采样全部命中，未测出实际几何重叠。初始鼠标环境下侧栏更多透明，悬停或键盘进入会话行后可见，触摸环境常显。命中结果要结合 opacity 判断。
- [当前静态盘点](inventory-current.json)覆盖 697 处业务 EGButton，其中 68 处使用 bare，285 处仍带 btn 或 icon-btn 等旧类。styles.css:2588 起的 icon-btn 旧规则排除了 .eg-btn。顶栏更多继续带 icon-btn，鼠标下与侧栏更多的盒子、图标、悬停底色和焦点样式一致。归档行经 bare 保留整行布局。旧类计数与实际视觉缺陷数分开记录。折叠检查另有 6 处面板、72 处详情和 11 处内联箭头，该脚本附带的 29 项渲染与触摸检查也通过。
- [窗口专项记录](../touch/title-verified/report.json) 单独覆盖主窗与 600 像素独立任务窗。独立窗通过 components/conversation-layout.css 为两个 44 像素按钮、间距和右边距预留空间。[中文](../touch/title-verified/task-zh-dark-600.png) · [英文](../touch/title-verified/task-en-light-600.png)。本目录 108 条采样来自主窗和局部组件。

## 复验与范围

在含既有依赖和本机 Chrome 的项目根目录运行。脚本只允许创建新命名的子目录，名称需未被占用。首次采集的原始结果保留供对照。

```powershell
node scripts/desktop-collapse-controls-required.mjs
node scripts/desktop-control-inventory-required.mjs
node test-results/agent-resilience-20261228/controls-review/current.cjs repeat-controls
node test-results/agent-resilience-20261228/controls-review/verified-touch.cjs repeat-touch
node test-results/agent-resilience-20261228/controls-review/report.cjs repeat-controls repeat-touch repeat-report
```

使用 test-results/desktop-button-repair-20261228/close/fixture.tsx 的合成数据和模拟接口，在内存加载当前 React App 和 CSS。浏览器使用临时档案、离线模式、请求拦截和禁止外连的 CSP。最终两次采集均未注入修正样式，页面错误、警告、外部请求及未实现的模拟接口调用均为零。触摸使用浏览器模拟，当前结论仅限本机渲染。没有使用个人资料、实际终端、真实审批、安装包或实体触屏，未验证 macOS、系统级缩放及跨窗口交互。

[按钮截图总图](comparison.png)采用现场裁切，个别早期截图在焦点重绘前抓取。对照页仅展示焦点可辨的代表图，原始数据保留每次采样的计算样式。

完整输入指纹见 [初始清单](complete/sources.json)、[最终清单](release-check/sources.json)。两轮源码间还有任务计划相关文件变动，样式覆盖实验用于单独判断尺寸影响。trial 为探索采样，measured 为一次因菜单焦点等待超时而中断的试跑，complete 为修正等待方式后完整重跑。preview 记录调整终端留白前的临时规则。final 与 touch-final 保留 3 像素版本。edge-a 记录 8 像素的顶部触摸初测。verified 和 verified-touch 为 8 像素的首次完整实测，current 和 current-touch 为主窗留白调整后的中间采样。最终依据为 release-check 与 release-touch。两组均用同一份 462 项输入清单，并逐文件复核 SHA-256 与当时工作区一致。
