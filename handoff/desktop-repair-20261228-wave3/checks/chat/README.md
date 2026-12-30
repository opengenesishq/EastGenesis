# 消息密度菜单及对话控件离线复验

2026 年 12 月 28 日。以 EastGenesis 当前工作区重新编译。**消息密度标签截断已在本轮样例中消除。** 原有对话交互检查 370/370 通过，菜单快速关闭另测 48/48 通过。浏览器未报告异常、警告或外部请求。

## 消息密度菜单

每套主题覆盖主窗和任务窗、360 / 600 / 1320 像素、中英文、紧凑与舒适两种初始密度，共 24 组。每组分别检查初始状态和点击切换后的状态。浅色与深色合计 48 组、96 个状态。

- 96 个状态的「消息密度」或「Message density」以及当前密度值均完整显示。两段文字没有相互重叠，也未超过菜单和窗口边界。英文标签实际宽 99.75 像素，最窄主窗仍余约 16 像素，最窄任务窗仍余约 25 像素。
- Chrome 无障碍树中的完整名称、menuitemcheckbox 角色及 checked 状态与中英文界面和实际密度一致。原浅色英文相同组合下的 24 个状态均有标签省略，本次为 0 个。
- [浅色完整结果](density/result.json)、[深色完整结果](density-dark/result.json)、[全部 96 个状态的尺寸和名称](density-all.csv) 可逐项复查。
- 可直接查看 [360 像素英文主窗](density/main-360-light-en-comfortable.png)、[360 像素中文任务窗](density-dark/task-360-dark-zh-compact.png)、[含超长模型名的任务窗](operations/task-600-light-en-compact-longmenu.png)。超长模型名称仍按可用宽度省略。

## 对话控件回归

| 范围 | 通过 | 截图 | 记录 |
| --- | --- | --- | --- |
| 主窗和任务窗对话区、查找、模型面板、权限表单 | 240/240 | 48 | [矩阵结果](matrix/result.json) |
| 编辑、回退预览、排队、语音模拟、附件、图表等 | 130/130 | 16 | [操作结果](operations/result.json) |
| 两类菜单经点击、方向下、Enter、Space 打开后立即按 Esc，验证关闭及焦点归还 | 48/48 | 0 | [快速关闭](rapid-menu/result.json) |
| 浅色菜单切换 | 24/24 组 | 24 | [浅色](density/result.json) |
| 深色菜单切换 | 24/24 组 | 24 | [深色](density-dark/result.json) |

原 370 项和快速关闭 48 项均已和上一轮按场景、检查项及结果逐一对照。共归档 112 张截图。[结果汇总](results-summary.json) 记录各组检查和异常计数。

## 来源与边界

- [运行元数据](meta.json)、[源文件摘要](input-hashes.json)、[与冻结候选的对比](compare-frozen.json)、[复用脚本摘要](script-hashes.json) 记录构建来源。105 个真实输入文件在构建前、构建后和测试结束时的 SHA-256 全部一致。另有一项 fake-root.tsx 由测试入口在内存中生成。与上一轮冻结候选相比，两处编译源文件有改动，分别为 chatTranslations.ts 和 codex-desktop-shell.css。
- 编译和原交互脚本与上一轮一致。快速关闭脚本只调整了证据中的环境说明。消息密度脚本按新文案添加了双语、双主题、实际文字宽度、控件边界和重叠检查。
- 无头 Chrome 加载实际 React 组件和样式。工作台宿主、Zustand 状态、窗口 IPC、剪贴板及录音均为本地模拟。未启动 Electron，未连接真实模型或麦克风，未发送、批准或恢复真实业务数据。真人读屏、系统输入法、安装包和实际跨窗口同步需另行验证。

## 复跑

将本目录五个 cjs 脚本与 fake-state.tsx 放入空目录，设置 $testDir 为该目录的绝对路径，在仓库工作目录中运行以下命令。

```powershell
node (Join-Path $testDir 'build-chat.cjs')
node (Join-Path $testDir 'probe.cjs') matrix
node (Join-Path $testDir 'operations.cjs') operations
node (Join-Path $testDir 'rapid-menu.cjs')
node (Join-Path $testDir 'density.cjs') light
node (Join-Path $testDir 'density.cjs') dark
```

