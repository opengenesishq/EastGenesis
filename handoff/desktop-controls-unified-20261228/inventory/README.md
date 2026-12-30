# EastGenesis 桌面控件静态盘点

本目录记录 2026 年 12 月 28 日整改前的冻结版本。证据来自 `src/renderer/src` 的 188 个业务 TSX、129 个业务 TS 和 62 个业务 CSS 文件。另列组件库及开发样板，合计解析 391 份源文件。行号和列号均从 1 开始。

## 先看结论

1. 业务区有 682 处直接 `EGButton` 调用。604 处走标准按钮，78 处通过 `bare` 交给宿主布局。后者已经共用原生按钮语义、禁用和基础焦点处理。直接全部替换会增加一层 `.eg-btn__label`，可能破坏会话卡片、树行、列表和页签的直接子元素布局。
2. 439 个字段调用中，432 处已在 EG 组件内。另 7 处由浏览器直接承载，包括 2 个隐藏文件选择器、4 个范围滑块和 1 个颜色选择器。业务区直接 `<button>`、`<select>`、`<textarea>` 调用各 0 处。
3. 优先统一的两种重复操作为任务计划及需求摘要的折叠图标、窄屏面板及终端的返回按钮。另有 3 处首启示例与面板入口可在验证长文本、尺寸和图标后迁移。
4. 页签是最集中的交互差异。11 处 `role="tablist"` 对应 14 处 `role="tab"` 静态调用。5 处直接提供 `tabIndex` 和 `onKeyDown`，其余 9 处分布在 6 组视图。需结合父组件、展开属性和真实键盘行为验证。
5. 同时带旧类词的调用有 394 处按钮、259 处字段。这些类也用于布局与定位。只有命中且在层叠中生效的规则才会改变外观，须先核对选择器和计算样式。

## 78 处宿主布局按钮

详见 [逐项表格](baseline/bare-buttons.csv)。每行包含文件位置、组件、宿主、样式类、角色、事件、ARIA、禁用条件、数据属性、整改建议与验证重点。编号仅标识冻结版本。

|策略|数量|建议|
|---|---:|---|
|A 可直接复用普通按钮|4|B26、B27 使用小号图标按钮。B70、B74 共用返回控件，保留 `.workbench-panel-close` 定位及宿主回调。旧 `.icon-btn` 可先核对脚本再移除。|
|B 验证布局后迁移|3|B25 首启例句保持窄窗换行。B72、B73 使用图标参数和正文，保留左对齐及两种启动回调。|
|C 保留布局优先整改交互|15|9 个页签调用、1 个调试目标启动项、5 个需核对当前选择语义的结果行。处理键盘、状态和焦点。|
|D 保留结构按家族统一|56|共用导航、菜单、建议、结果行、分段选择与折叠样式，保留任务图、树行和快捷键录入的宿主行为。|

### 页签与状态

|检查点|冻结版本锚点|建议验证|
|---|---|---|
|浏览器标签|B45，`components/workbench/BrowserTabStrip.tsx:47–49`|组名应落在 tablist。加载、切换与关闭需要各自可达，异步期间焦点可恢复。|
|已打开文件|B54，`components/workbench/FilePanel.tsx:643–661`|文件周期切换快捷键见同文件 287–302 行。另验页签左右键、关闭后的焦点及未保存保护。|
|HTML 编辑与预览|B56、B57，`components/workbench/HtmlFileWorkspace.tsx:58–60`|两个视图共享单一 Tab 入口，切换后草稿和预览保护保持原样。|
|Office 预览|B61、B62，`components/workbench/PreviewRenderer.tsx:549–569`|视觉未就绪时跳过禁用项，结构预览可达。核对 `.btn` 对 `.eg-btn-native` 的影响。|
|合并冲突文件|B75，`components/workbench/WorktreeMergeInspector.tsx:419–430`|补组名。长路径列表和三栏内容同步，切换不触发写回。|
|演示文稿修订|B77、B78，`components/workbench/office-revision/OfficeRevisionEditor.tsx:17,25–30`|切换会调用 `onChange`。优先验证聚焦和主动切换的区别，避免仅移动焦点就改变待审内容。|
|调试目标|B46，`components/workbench/DebugPanel.tsx:83–90`|文本行更新断点路径并启动，图标入口另有 pending 禁用。两处应对齐名称与忙态。`useProjectDebugger.ts:78–81` 已有请求保护，静态差异不能证明实际重复启动。|
|结果行|B47、B51、B52、B63、B65|区分当前帧、当前文件、具体命中记录或当前任务。多条命中可属于同一文件，逐项核对语义，避免错误标注唯一当前行。|

已有键盘与焦点索引可对照 B33、B49、B53、B58、B71。B33、B58、B71 直接提供 `aria-controls`。通用面板页签见 `components/workbench/PanelTabs.tsx`。异步加载、禁用项和独立关闭按钮需要各自的边界测试。

B08 的 `Sidebar.tsx:428–451` 经父节点点击冒泡打开会话，子按钮提供焦点，更多菜单独立。直接再绑定打开事件可能造成重复切换。B04 和 B05 的上下键由 `Composer.tsx:523` 起的文本域处理。

## 字段、选择和开关

[字段明细](baseline/fields.csv) 含 439 行。旧类词按精确词统计，例 `.input-block` 单独计数。能识别显式类词及部分静态模板分支，动态运行时类仍由现场确认。

|直接调用|总数|构成与检查重点|
|---|---:|---|
|EGInput|170|166 个 bare 和 4 个带壳输入。131 个 bare 带 `.input`。核对输入高度、焦点、标签、前后缀和网格内宽度。|
|EGSelect|147|135 个 native 和 12 个选项数组模式。91 个 native 带 `.select`，13 个带 `.input`。保留分组、禁用选项和数值返回类型。|
|EGTextarea|47|24 个带 `.input`。分别检查消息输入、编辑器和表单的高度、滚动及多行换行。|
|EGCheck|57|56 个 bare，1 个自带 label。已有外层 label 的控件保持单层，检查点击只切换一次。|
|EGRadio|3|均为 bare。维持同名互斥、键盘和可见聚焦。|
|EGSwitch|8|检查受控状态、禁用和整轨可点击。即时开关与多项勾选保留用途区别。|
|原生 input|7|文件选择由代理按钮启动，范围和颜色保留浏览器原生操作，统一可见尺寸、焦点与强调色。|

`design-system/components/Fields.tsx:30,94,138,150` 的无壳及原生选项模式仍附有 EG 基类。字段中检到显式 ARIA 线索 157、外层 label 216、同文件 htmlFor 63、自带 label 1、隐藏文件代理 2。表达式同名、隐藏标签、动态内容及多控件共用标签仍需 DOM 和辅助技术核对。文件代理见 `Composer.tsx:683,722` 及 `settings/DesktopThemeSettings.tsx:72,78`，两处都在 `components/` 下。

## 宿主样式与原生语义

- 383 个标准按钮、2 个 bare 按钮含 `.btn`，另有 7 个标准按钮、2 个 bare 按钮含 `.icon-btn`。3 个链接也带 `.btn`，未计入按钮。98 处通过 `icon` 属性且无正文子节点的标准按钮都具备显式 ARIA 名称属性，该项仅核对属性存在。
- 冻结版 `styles.css:1766,2650` 已通过 `:where(:not(.eg-btn))` 排除标准按钮，但 `eg-btn-native` 仍可能命中。字段旧样式见 `styles.css:1823–1848` 和 `components/settings/settings-layout.css:56–83`。优先对照设置页复选色、输入框及选择器的焦点态、工作台浏览器和终端的尺寸与文字颜色。
- [CSS 候选](baseline/css-candidates.csv) 按 PostCSS 规则节点列出 468 行，业务 416 行。其中 255 行含相关外观或尺寸声明，27 行同时命中旧类词。逗号分组选择器算一行，条件、特异性和加载顺序均可改变结果。表格不判定实际样式覆盖。
- 65 处 `details`、64 处 `DisclosureSummary` 和两处直接 `summary` 分开计数，后两处为共享 `DisclosureSummary.tsx` 与独立 `composer/ComposerMenu.tsx`。非按钮点击点包括侧栏遮罩、例行任务遮罩及对话框、会话行事件委托，还有一个带键盘支持的 SVG 标记。详见 [非按钮点击清单](baseline/non-button-clicks.json)。

## 在其他冻结目录复跑

`scan.cjs` 和 `reviewed.json` 放在同一目录。保留 `baseline` 时可直接运行 `compare.cjs`。扫描只解析文本，依赖本机已安装的 Node、项目 TypeScript 和 PostCSS。项目目录仅需含 `src/renderer/src`，最后一个参数可指定另一处带依赖的项目根。默认从待扫项目定位依赖。

```powershell
$inventory = Join-Path $env:TEMP 'eg-controls-next-1228\inventory\archive'
$project = '请替换为待扫项目根目录'
$dependencies = '请替换为已安装依赖的项目根目录'
$out = Join-Path $env:TEMP ('eg-inventory-' + [guid]::NewGuid().ToString('N'))
node "$inventory\scan.cjs" "$project" "$out" "$dependencies"
if ($LASTEXITCODE -ne 0) { throw '控件扫描失败' }
node "$inventory\compare.cjs" "$out" "$out\delta.json"
if ($LASTEXITCODE -ne 0) { throw '控件对照失败' }
```

- `summary.json` 按业务、库和样板分列。业务调用数仅涵盖直接 JSX 位置，同一位置经循环可能渲染多次。通用头和返回、刷新、关闭组件另列，组件提取会改变直接调用数。动态 `createElement` 入口列在 `dynamic`，未推断其最终渲染树。
- `all-controls.csv` 同时列标签、选项、链接、表单等辅助节点，不能用总行数推算按钮和字段数。CSV 采用带 BOM 的 UTF-8。
- `bare-buttons.json` 用相对文件、附近命名声明及压缩空白后的 JSX 散列关联。行号变化可继续匹配。新增、修改、重名项会进入 `business.bare.unreviewed`。旧项没有精确对应时列入 `stale-review.json`，并保留原建议。
- `delta.json` 区分源码匹配、同组件及属性、同宿主、无可靠对应。候选关联需人工确认。命中旧锚点也需核对父级、CSS、运行时逻辑和行为测试。
- `verification.json` 记录本批自检。391 份源码 SHA-256 与冻结清单全部一致。切换工作目录和依赖根后重新运行，10 份核心输出逐字节一致。78 个锚点与 78 行人工结论逐项对应，基线自比对无遗漏。
- 本批只做静态盘点，未启动客户端、未触发真实授权、未执行发布。焦点、视觉、异步和脚本兼容性需按目标版本独立验证。
