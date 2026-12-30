# 工作台按钮抽查

两个面板都使用 EGButton，测试页的 `bare` 写法仍保留了旧的按钮样式。最明显的差别在尺寸、常态边框、焦点和运行图标。两处播放图标本身均为 14 × 14，SVG 属性对应 2 个视图单位的线宽，圆角也同为 8 像素。

| 操作 | 工作区差异 | 项目测试 |
| --- | --- | --- |
| 刷新当前面板 | “刷新”文字，50 × 28 | RefreshCw 图标，14 × 14，按钮 30 × 30 |
| 运行同一条示例测试 | Play 和“运行默认测试”，117 × 28 | Play 单图标，30 × 30 |
| 默认边框 | 1 像素透明 | 1 像素，浅色 #DEDEDE，深色 #353535 |
| 鼠标悬停 | 浅色底 #F0F0F3、深色底 #1A1A1E | 按钮本身仍透明，运行行有单独悬停底色 |
| 键盘焦点 | 2 像素外框叠加 EG 焦点阴影 | 2 像素外框，无阴影 |
| 运行中 | 旋转 LoaderCircle，保留文字，透明度 0.55，禁止指针 | 旋转 RefreshCw，透明度 0.5，默认指针 |

运行按钮通过同一 `useProjectTests` 调用进入内存替身，参数均为 `test` 和 `mock-default`。两个刷新入口分别刷新差异与 Git 状态、项目测试命令。忙碌截图中，差异页另外模拟 `diffLoading`，文字变为“加载中…”并增宽至 71.77 像素。测试页因正在运行而禁用刷新，旁边出现停止按钮。运行与刷新各自服从原来的业务条件。

建议将两处刷新统一为带可访问名称的同尺寸图标按钮。运行按钮在差异页保留“运行默认测试”，测试页已有命令名称，可继续使用图标。两处共用高度、图标、边框、悬停、焦点和加载反馈，保留测试页停止操作。

## 证据

| 工作区差异 | 项目测试 |
| --- | --- |
| ![差异页](run-YLlCVv/diff-light-400-idle.png) | ![测试页](run-YLlCVv/tests-light-400-idle.png) |
| ![差异页运行中](run-YLlCVv/diff-light-400-busy.png) | ![测试页运行中](run-YLlCVv/tests-light-400-busy.png) |

[完整测量和输入哈希](run-YLlCVv/buttons.json) 包含 36 个状态、20 张原始截图和 46 项检查。离线 Chrome 实测中文，400 × 520 浅色与深色，320 × 520 紧凑浅色。各组初始尺寸相同。检查验证控件可用性、交互状态和隔离，未判定视觉一致性合格。未产生页面错误、控制台警告或外部资源请求。

## 源码定位

路径相对 `src/renderer/src/`。

- `components/workbench/DiffPanel.tsx` 第 103–105、409–410 行使用 ghost、sm 和旧 btn 类。`components/workbench/file-workspace-controls.css` 第 17–24 行设置图文间距和非悬停透明边框。
- `components/workbench/TestPanel.tsx` 第 22–30、64–72 行使用 bare 和 btn-icon-sm。`design-system/components/Button.tsx` 第 55–61 行使 bare 跳过按钮变体和尺寸类。`styles.css` 第 1765–1782、1796–1798、7331–7337 行控制旧边框、悬停、禁用和固定 30 像素尺寸，第 4639–4641 行单独改变测试行底色。
- `design-system/components.css` 第 31–45、55–56、75 行及 `design-system/design-tokens.css` 第 150、160、220 行控制 EG 小号按钮、圆角和焦点。`components/codex-desktop-shell.css` 第 333–334 行再为两个面板加上全局焦点外框。`styles.css` 第 4781–4790 行控制两个运行图标的转动。

复跑时在项目根目录执行 `node <本目录>/audit.cjs`，需本机 Chrome 和项目已有依赖。测试沿用第三批文件工具模拟状态，渲染当前项目的真实组件与样式，未启动 Electron 或执行真实 Git、项目测试、业务请求。
