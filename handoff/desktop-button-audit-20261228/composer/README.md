# EastGenesis 输入区按钮横向复核

[浅色舒适](compare-light.png) · [深色紧凑](compare-dark.png) · [输入区全貌](compare-rows.png) · [实测数据](measurements.json) · [逐项差异](comparison.json) · [输入核验](verification.json)

**复现了两类差异。** 其他共用操作的图标、热区与悬停效果在采样场景内一致。下表中的尺寸均为 CSS 像素，路径以 `src/renderer/src/` 为起点。

| 差异 | 同一操作的实测结果 | 位置与建议 |
|---|---|---|
| 选择模型 | 同为“厂商内自动”，首页宽 85.5、圆角 0、左右内边距 0、字号 13.5、图文间距 4。悬停保持透明。主聊天与任务窗宽 96、圆角 8、左右各 6、字号 13、图文间距 5。悬停有浅灰或深灰底。4 种主题和密度组合都能复现。 | `components/welcome-simple.css:46–56` 的首页入口位于另一层容器中，未命中 `components/composer/desktop-composer.css:74–104` 的直接子项规则。为三处模型入口共用触发器样式，保留首页的下拉语义。 |
| 键盘焦点 | 主窗口的发送、语音、添加、停止及保存按钮在 EG 焦点环上再盖一层 2px 轮廓，浅色为近黑，深色为近白。独立任务窗显示 EG 焦点环。主聊天与任务窗共 28 个配对实例出现差异。权限、上下文和模型入口都有单独焦点规则，未叠加。 | `components/codex-desktop-shell.css:333–334` 与 `design-system/components.css:44` 叠加。收窄桌面外壳的通用轮廓规则，为已有可见焦点环的控件保留单一焦点样式。另见 `components/composer/desktop-composer.css:106–109`。 |

### 已一致的尺寸和语义

舒适高度 32，紧凑高度 28。纯图标按钮宽度与高度相同。下表记录 Lucide React 图标的实际 SVG 边长与原始描边宽度。描边值按 24 单位的 SVG 视图框读取，实际缩放值见原始数据的 `effectiveStroke`。

| 操作 | 图标与边长 / 描边 | 形状与宽度 | 调用位置 |
|---|---|---|---|
| 发送 | ArrowUp 18 / 2.2 | 圆形 | `components/composer/ComposerAction.tsx:30` |
| 语音输入 | Mic 16 / 2 | 圆角 8 | `components/VoiceDraftInput.tsx:149` |
| 选择模型 | ChevronDown 14 / 2 | 见上表 | `components/WelcomeView.tsx:345`、`components/Composer.tsx:738` |
| 模型设置 | SlidersHorizontal 16 / 2 | 圆角 8 | `components/WelcomeView.tsx:386` |
| 添加附件 | Plus 18 / 1.9 | 圆角 8 | `components/Composer.tsx:723` |
| 权限 | ShieldCheck 16 / 2 | 圆角 8，宽 59 | `components/Composer.tsx:725` |
| 外发上下文 | FileText 16 / 2 | 圆角 8，宽 72 | `components/Composer.tsx:733` |
| 停止任务 | Square 13 / 2，实心 | 圆形 | `components/composer/ComposerAction.tsx:30` |
| 保存补充要求 | 文字 | 胶囊形，宽 102 | `components/composer/ComposerAction.tsx:20–32` |

添加、权限与上下文依赖已有会话。停止和保存补充要求出现在任务执行中。首页有独立模型设置入口。上述场景差异未计入样式缺陷。发送、停止和保存悬停时亮度系数为 0.92。尺寸、圆角与悬停规则见 `components/composer/desktop-composer.css:64–117,145–165` 和 `design-system/design-tokens.css:159–161,231–232`。

### 验证范围

- 直接从工作区打包实际 React 渲染组件，用模拟数据挂载 AppListView、WorkbenchRoot、WelcomeView、ChatView、Composer 和 TaskWindowApp。核对了 19 份关键源码与样式的 SHA-256，工作区及同轮 `toggles/prod` 各 19/19 一致。
- 无头 Chrome 159，1320×800，设备像素比 2，中文，深浅色与舒适、紧凑交叉组合。每种组合覆盖首页待发送、主聊天待发送及执行中、任务窗待发送及执行中。20 个场景采到 120 个控件实例，逐个移动鼠标并从输入框按 Tab 聚焦，600 个中心与边缘采样点均命中。140 份局部截图及 3 张拼图均已核对。采样过程的控制台错误、警告及非测试 HTTP 请求均为 0。
- 所有桌面接口使用模拟数据。未启动 Electron、真实任务或麦克风，未验证实际发送、授权、系统缩放或窄窗。热区检查使用浏览器命中测试，不提交按钮操作。

在含项目依赖的根目录运行以下 PowerShell 命令。将第一行改为归档目录相对于项目根的路径。脚本会在归档内新建独立结果目录，默认使用本机 Chrome，无需联网。

```powershell
$archive = Resolve-Path -LiteralPath '.\archive'
$result = Join-Path $archive ('recheck-' + [guid]::NewGuid().ToString('N'))
node (Join-Path $archive 'run.cjs') $result
node (Join-Path $archive 'compare.cjs') $result
node (Join-Path $archive 'verify.cjs') $result
```
