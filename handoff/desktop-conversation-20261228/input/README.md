# 桌面输入与模型入口复验

2026 年 12 月 28 日，第四版渲染源码和构建样式。

首页、空闲会话、运行中任务分别测试六种窗口，共 18 组。输入场景先复现旧版问题，再用更新后的源码样式、构建样式各测一次。模型菜单另跑一轮。各轮测量点包含同一控件在不同操作阶段的重复检查。

| 检查 | 修前 | 修后 |
| --- | --- | --- |
| 长草稿在窗口变化后保持末行可见 | 18 处偏出 | 18 组均可见 |
| 右侧工具栏展开后保持末行可见 | 3 处偏出 | 3 组均可见 |
| 用户向上翻看、保留选区、输入框失焦 | 记录原始位置 | 三类交互均无强制跳底 |
| 短文本高度 | 首页 62 px，普通会话 42 px | 三种入口均为 36 px |
| 模型入口打开和收起 | 未测旧版布局 | 18 组的触发器位移均为 0 px |
| Esc 收起模型并还原焦点 | 另轮观察到会话丢失焦点 | 18 组均回到入口 |

运行中的窄屏会为较长的空白提示语保留两行高度，输入首行后恢复 36 px。保存和停止同时出现时，模型按钮会主动左移。测试同一路由的首页与空闲会话，六对模型标签、右侧间距和箭头位置一致。

## 对照截图

将 360 × 420 的窗口放大再还原，草稿停留在文末。修前首页偏出 1,074 px，空闲会话偏出 219 px。修后两者偏出均为 0 px。

| 场景 | 修前 | 修后，构建样式 |
| --- | --- | --- |
| 首页 | ![首页修前](before/home-360-420-en-dark-compact-restore.png) | ![首页修后](css/home-360-420-en-dark-compact-restore.png) |
| 会话 | ![会话修前](before/chat-360-420-en-dark-compact-restore.png) | ![会话修后](css/chat-360-420-en-dark-compact-restore.png) |

## 测试内容

- 窗口覆盖 1320 × 820、1024 × 680、820 × 620、720 × 460、360 × 520、360 × 420。按指定组合切换中英、明暗、舒适和紧凑。像素均为 CSS 像素。
- 输入覆盖中文组字、组合态 Enter、键码 229、默认 Shift+Enter 换行、自定义 Ctrl+Enter 发送时的普通 Enter 换行、长段落、超长连续字符串、清空回落、重新编辑、草稿重挂与切换会话。过长内容在输入框内滚动，检查按钮位置和点按命中。
- 两个独立输入框试验采用 24 px 行高、30 px 和 18 px 高度上限。旧版内联高度均为 36 px，实际单行高度由 CSS 限为 30 px 和 24 px。修后内联高度遵守上限，最终高度至少一行，单行不滚动，多行可滚动。
- 模型菜单检查相同厂商自动路由下的相对位置。还检查再次点击、组字时 Esc、首页方向键、会话点“收起”、从“更多”打开后 Tab 和 Esc、焦点移回草稿后 Esc，以及权限和上下文浮层开合。
- 输入每轮 3,519 个测量点，旧版 21 处末行偏出，更新后的两轮均通过。模型菜单 612 个测量点均通过。控制台告警、页面异常、外部请求、未允许的服务调用均为零。

## 范围和复跑

Chrome 159.0.8154.113 使用临时独立配置和内存草稿。真实 React 组件从 AppListView 经 WorkbenchRoot 进入 WelcomeView 或 ChatView 和 Composer。IPC 只返回合成数据，新任务和发送入口在测试中被拦截，未启动真实服务、发送、保存路由或审批。中文组字由 Chrome 输入接口模拟，Enter 的组合态和 229 键码用合成事件覆盖。仍需在实际系统输入法和正式桌面程序下体验。构建样式轮使用同版源码组件和 index、App、WorkbenchRoot 三份打包 CSS，未运行打包 JavaScript 或完整安装包。

- 旧版输入证据见 [before/report.json](before/report.json)。
- 更新后的源码样式见 [current/report.json](current/report.json)。
- 更新后的构建样式见 [css/report.json](css/report.json)。
- 模型入口位置与焦点见 [menus/report.json](menus/report.json)。

在项目根目录运行以下命令，将 $e 设置为本目录的完整路径。复跑输出使用新的目录名，避免覆盖记录。默认使用本机 Chrome，也可用 EG_CHROME 环境变量指定浏览器。

```powershell
node "$e\evidence.cjs" --verify
node "$e\evidence.cjs" --verify --source
node "$e\evidence.cjs" --verify --built
node "$e\render.cjs" replay-source
node "$e\render.cjs" replay-css --built
node "$e\model.cjs" replay-menus --built
```

第一行校验归档内容，第二行还比对当前源码，第三行额外比对已构建样式。可加 `--before=旧版源码目录` 比对历史来源。每个报告记录了对应源码与脚本的 SHA-256，清单位于 [manifest.json](manifest.json)。
