# 工作台刷新与运行按钮复验

2026 年 12 月 28 日最终样式调整后，离线浏览器检查 314/314 通过，样式、输入与隔离比对 83/83 通过。本次加载了最新的 `styles.css` 和 `modern-workbench.css`。启动前、打包时、归档时对照 90 个产品源码文件，内容一致。下表和 prior 目录保留最初改造前的参照。

另目视检查 [窄屏文件页](files/run-pjhYFK/files-narrow.png) 和 [320 像素侧栏](files/run-pjhYFK/files-side.png)，两个页签的关闭入口均可见。[中文窄屏差异页](files/run-pjhYFK/diff-narrow.png) 和 [英文深色差异页](files/run-pjhYFK/diff-en.png) 中，长行右侧仍能看见暂存和丢弃按钮。各面板独立渲染，调试面板、应用内浏览器和完整桌面壳未计入本记录。

差异、Git 状态、项目测试和插件四处刷新入口均为 28 × 28 像素，使用同一款 14 × 14 图标，SVG 描边值为 2，圆角均为 8 像素。悬停、键盘焦点和加载反馈一致。实测刷新中四处按钮均不改变宽度。

| 中文界面，400 像素面板 | 修改前 | 修改后 |
| --- | --- | --- |
| 差异页刷新 | 50 × 28，加载时宽约 72 | 28 × 28，加载图标原位替换 |
| 测试页刷新 | 30 × 30 | 28 × 28 |
| 差异页运行默认测试 | 117 × 28 | 120 × 28，保留动作名称 |
| 测试命令行的运行 | 30 × 30 | 28 × 28，名称含对应的测试命令 |
| 运行中 | 两种不同的旋转图标 | 同一个 LoaderCircle，禁用、透明度 0.55，减少动态效果时静止 |

差异页刷新同时请求差异和 Git 状态。下方“刷新 Git”只请求 Git 状态。测试页刷新只重新识别命令。运行时禁止重复启动，单独的停止按钮保留，停止等待期间不可重复发送。插件页保留审批、禁用、卸载确认和目录切换。文字行高与设置页一致为 1.4，窄屏英文长标题可换行。

## 直接截图

| 面板 | 修改前 | 修改后 |
| --- | --- | --- |
| 差异 | ![差异改前](prior/diff-light-400-idle.png) | ![差异改后](run-cdTspO/diff-light-400-idle.png) |
| 测试 | ![测试改前](prior/tests-light-400-idle.png) | ![测试改后](run-cdTspO/tests-light-400-idle.png) |

另见 [英文窄屏换行](additional/run-4rKCeU/en-dark-320-long.png)、[停止待确认](additional/run-4rKCeU/en-dark-320-stop-pending.png) 和 [差异页首屏](files/run-pjhYFK/diff-narrow.png)。

## 验证范围

| 记录 | 结果 | 覆盖 |
| --- | --- | --- |
| [同一份离线审查脚本](run-cdTspO/buttons.json) | 46/46 | 36 组状态、20 张截图。与修改前的脚本、入口和内存数据哈希相同 |
| [刷新、停测、插件等补充检查](additional/run-4rKCeU/additional.json) | 121/121 | 25 组记录、12 张截图。包含中英文、320/400/760 像素、深浅主题、减少动态效果 |
| [文件工具回归](files/run-pjhYFK/report.json) | 147/147 | 29 组状态、23 张截图。含真实 Monaco、提交权限条件、取消丢弃、复选和输入草稿保留 |
| [样式比对和输入复核](comparison.json) | 83/83 | 比较默认、悬停、键盘焦点和运行中状态，核对 90 个不重复的产品源码输入 |

原审查脚本的忙碌场景额外将差异页设为刷新中，测试页则因运行测试而禁用刷新。后者不会误显示正在刷新。补充检查分别挂起四处实际的刷新状态，验证图标、禁用、可访问名称和按键回调。比较范围限于这里列出的界面。各组无控制台警告、页面错误或外部请求。

离线 Chrome 加载工作区的真实组件、样式、翻译和测试钩子。Zustand 状态、命令、插件和 IPC 均为合成数据或内存回调。未启动 Electron，未连接外部服务，未实际执行业务、Git、项目测试或卸载操作。这里未验证生产 IPC、完整构建或全量类型检查。

## 复跑

在项目根目录使用本机 Chrome 和现有依赖运行。将下面的目录路径改为本报告所在位置。前三条命令各生成独立的 run 目录。比较命令使用三次输出的目录名，顺序为原始审查、补充检查、文件工具。浏览器的空白临时配置放在报告目录之外的工作台临时区。

```powershell
$archive = "$env:TEMP/eg-buttons-20261228-1349/end/workbench"
node "$archive/audit.cjs"
node "$archive/additional/verify.cjs"
node "$archive/files/verify.cjs"
node "$archive/compare.cjs" run-cdTspO run-4rKCeU run-pjhYFK
```

修改点位于 `src/renderer/src/components/workbench/` 下的 `DiffPanel.tsx`、`TestPanel.tsx`、`PluginRegistryPanel.tsx`、`file-workspace-controls.css` 和 `plugin-registry.css`。前三者使用设计系统的 EGActionIcon，后两者移除了工具面板对 ghost 按钮边框的局部透明覆盖。
