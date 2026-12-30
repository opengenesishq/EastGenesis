# 写入前核对目标与正文，拒绝后保留原文件

2026 年 12 月 28 日，Windows 桌面版，隔离配置与本机回环服务。

**复验通过。** [主窗批准前](final/01-allow-request-main.png) 和 [独立窗拒绝前](final/04-deny-request-detached.png) 的任务标题栏与工具行均显示“等待授权”。查看参数不会批准写入。批准后只执行一次，拒绝改色后没有分发写入，第二次重启仍可[预览原图](final/08-reopened-denied-preview.png)。

## 写入审批

- PermissionBar.tsx 和 permission-write.css 只对路径非空且正文为字符串的原生 write_file 请求启用专用视图。优先展示文件路径、若已存在将覆盖全部内容的提醒，以及可滚动的纯文本正文。空内容有独立提示。风险级别来自请求。其他工具及参数格式异常的请求沿用通用视图。
- 复用 DisclosureSummary 展开[原始参数](final/01-unfolded-parameters.png)。额外参数和原始 JSON 依照现有规则按敏感字段名递归脱敏。文件正文保留原文，未自动识别正文中的秘密。技术名称、决策依据、能力、范围及原有审批动作保留，主进程授权逻辑未改。
- [较早对照](../delivery/README.md) 中审批直接展示 JSON，工具仍显示运行中。[接入写入卡后](01-allow-request-main.png) 已调整内容结构，仍可见“Agent 工作中”。[最终构建](final/01-allow-request-main.png) 同步标题栏与工具状态，等待授权时移除工作指示。侧栏仍用“待确认”计数，输入区保留“运行中追问”选项。

## 实测记录

| 检查 | 结果 |
| --- | --- |
| 主窗输入“鹈鹕骑自行车” | 主窗和独立窗各收到同一项待批请求。批准前文件不存在。主窗鼠标、独立窗空格键展开再收起参数，待办和请求数不变 |
| 两轮授权期间的状态 | 2 轮 × 2 个窗口 × 展开前、展开后、收起后，共 12 次检查。标题栏状态和工具行均为“等待授权”，未检测到工作指示或旋转图标 |
| 主窗允许写入 | 一次决定、一次写入。两个窗口均可从聊天点击预览，见[主窗](final/02-direct-preview-main.png)和[独立窗](final/02-direct-preview-detached.png)。[原始 SVG](final/pelican.svg) 长 2,293 字节，[渲染图](final/pelican.png) 为 960 × 640 |
| 首次重启后，独立窗要求只改车架颜色 | 会话身份、创建时间、逐次审批、文件授权和历史内容保留。[点击拒绝](final/05-denied-detached.png)后，审计记录 user-denied 和 abandoned，执行分发为 0，文件哈希不变 |
| 第二次重启 | 两窗无待批项。成功记录仍能预览，已拒绝记录无预览按钮。三次进程均正常退出。两轮共四次匿名模型接口 POST，无重启重发。文件树[预览](final/07-files-panel-preview.png)及聊天预览数据与原文件一致 |

[最终执行记录](final/result.json) · [最终构建摘要](final/build.json) · [首次接入执行记录](result.json) · [首次构建摘要](build.json) · [文件校验清单](SHA256SUMS.txt)

### 补充检查与边界

- 两个隔离版本的 Web 类型检查和 electron-vite build 均退出 0。构建仍提示部分分块较大。第二次构建仅更新 ChatView.tsx 和 workbench/FilePanel.tsx，主进程及预加载入口哈希保持一致。第二次复跑了上述桌面流程。
- 首次构建另通过[并行审批](check-parallel.json)、[串行审批](check-serial.json)、[断线](check-disconnect.json)与[重启](check-restart.json)四组桌面回归。离线 Chrome 挂载真实 PermissionBar 的[八个合成样本](approval-ui.json)覆盖 360 至 1100 像素、中英文、深浅主题、常规与紧凑密度、长路径、引号和换行、空文件、嵌套敏感字段、其他工具及异常参数。均无横向溢出，按钮可命中，警告、异常及网络请求均为 0。
- 桌面流程使用空白环境及匿名回环服务，工具调用、原创静态 SVG 和回复固定。实际界面、审批、磁盘写入、退出重启和预览由 Electron 应用执行。未测试在线模型创作能力、历史文件版本恢复或正式发布。[无项目绑定的结果面板](final/06-results-panel.png)保持未绑定状态，导出禁用。

## 复跑

在含当前源码、scripts、resources、依赖及完整 out 构建的独立副本根目录运行。下列命令假定证据目录已一并复制，副本根目录尚无同名脚本和输出。每次复跑使用新标签。浏览器默认使用 Windows 的 Google Chrome，可通过 CHROME_PATH 指定程序路径。

```powershell
$proof = 'test-results/agent-continuity-20261228/delivery-write'
Copy-Item -LiteralPath "$proof/final/delivery.cjs" -Destination './delivery.cjs'
Copy-Item -LiteralPath "$proof/approval-ui.cjs" -Destination './approval-ui.cjs'
Copy-Item -LiteralPath "$proof/final/pelican.svg" -Destination './fixture.svg'
node ./delivery.cjs verify --strict
node ./approval-ui.cjs verify
```

结果分别写入 evidence-verify 与 approval-ui-verify。首次接入的桌面脚本保留在[本级目录](delivery.cjs)，最终版[加测了等待授权状态](final/delivery.cjs)。
