# 更多操作与消息按钮复验

[实屏对照](more.png) · [原始测量](measurements.json) · [源码核对](verification.json)

同一 Lucide Ellipsis 图标在顶栏为 17×17，在侧栏为 16×16。两者描边属性均为 2，按 24 单位视图框换算为约 1.417 与 1.333 CSS 像素。四种主题、密度组合均复现。建议将同一“更多”动作统一为同一小号图标按钮，保留侧栏随行悬停显示的行为。

| 操作 | 实测热区 | 圆角 | 图标与边长 | 调用行 |
|---|---|---|---|---|
| 顶栏更多 | 28×28 | 8 | Ellipsis 17 | ChatView.tsx 第 247 行 |
| 侧栏更多 | 28×28 | 6 | Ellipsis 16 | Sidebar.tsx 第 446–450 行 |
| 复制消息 | 28×28 | 8 | Copy 13 | CopyButton.tsx 第 39 行 |
| 重新生成 | 28×28 | 8 | RefreshCw 14 | MessageItem.tsx 第 234 行 |
| 编辑消息 | 28×28 | 8 | Pencil 14 | MessageItem.tsx 第 176 行 |

- 顶栏和消息操作悬停为 10% 红底，聚焦时有 EG 阴影环与外壳轮廓。侧栏悬停浅色为 #F5F5F5、深色为 #292929，聚焦时为单层轮廓。副按钮的默认隐藏是列表交互策略。复制和重新生成是不同操作，图标尺寸差异单独记录。
- 代码路径以 `src/renderer/src/` 为起点。上表均在 `components/`。顶栏见 `styles.css` 第 2656–2684 行，侧栏见同文件第 1540–1564 行及 `components/sidebar-navigation.css` 第 131–133 行。按钮尺寸和反馈见 `design-system/components.css` 第 44、58–59、75–79 行及 `components/codex-desktop-shell.css` 第 333–334 行。
- 工作区真实 React 组件，Chrome 159 离线，1320×800，设备像素比 2。深浅色与两档密度，20 个控件实例均取得悬停与 Tab 焦点，40 张局部截图。24 份关键输入的摘要与工作区及 `toggles/prod` 均一致。未点击执行任务、复制或重新生成，未启动 Electron。
- 在项目根目录执行 `node <归档路径>/run.cjs <新结果目录>`，再执行 `node <归档路径>/compare.cjs <新结果目录> [可选的冻结源码目录]`。需本机 Chrome 和项目依赖。
