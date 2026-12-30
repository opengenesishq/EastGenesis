# 原连接不可用时，仍能查看本机问答与改稿

2026 年 12 月 28 日 · Windows · 隔离配置

**界面复验通过。** 从侧栏历史或正文搜索结果打开会话时，应用先走现有恢复流程。恢复失败后，只有主进程返回与当前会话、SDK 会话和原连接一致的本机记录，侧栏才显示只读窗口。改稿默认收起，可以展开、复制，不会填到现有输入框。原请求待核对时，窗口提示结果与费用的不确定性，并提供核对入口。

[桌面默认状态](desktop-closed.png) · [展开并复制改稿](desktop-open.png) · [窄屏英文深色](narrow.png) · [复制被拒和重试失败](narrow-retry.png)

## 已验证

| 检查 | 结果 |
| --- | --- |
| [只读界面与导航](result.json) | 25/25。真实 Sidebar、状态仓库、公共弹窗和原连接编辑目标选择逻辑，使用模拟 IPC 与模拟剪贴板。覆盖两条入口、空记录、费用提醒、无待核对、重试失败和修复后重试 |
| 会话身份与并发 | 重复点击只读一次，后选会话优先。记录移除或重复 SDK 身份出现后关闭。历史、SDK 或连接标识不匹配、主进程拒绝、未提供接口时不展示记录 |
| 改稿与设置 | 复制保留换行、空格与尖括号，页面按纯文本显示。改稿刷新后重新收起，旧复制回执失效。原连接在列表第二位时准确选中，缺失、重复或刷新失败时留在只读窗。关闭后迟到的设置响应不打开编辑器 |
| 键盘和布局 | 1200×768 中文浅色与 360×520 英文深色。Tab 边界、Esc 返回触发点、Enter 和空格展开、窄屏键盘滚动正常。四张截图的标题栏、正文、底栏无横向溢出，关闭和底栏按钮中心均可命中 |
| [原侧栏历史回归](sidebar-history.json) | 隐藏 Electron 窗口，模拟 IPC，11/11 |
| [连接配置交互](provider-setup.json)与[引导静态检查](provider-onboarding.json) | 分别 8/8 和 6/6。静态报告去掉本机临时目录路径 |
| [Web 类型检查及复跑命令](acceptance.json) | 5 条命令均退出 0。另见[受测源文件摘要](source-sha256.json)和[证据校验清单](SHA256SUMS.txt) |

## 证据边界

浏览器使用独立空白配置，离线并拦截外部请求。25 个场景中，外部请求、页面异常、控制台告警和被监测的发送或写操作均为 0，欢迎页草稿对象始终保留。报告中的 resumeAttempts 记录尝试恢复的 SDK 标识，打开只读窗口前可以发生一次失败的恢复尝试。核对入口只验证导航状态，设置只挂载真实编辑目标选择逻辑。此处未验证凭据存储、主进程数据归属、完整设置保存、真实费用结算或在线模型行为。

## 复跑

在带有 src、scripts、resources、项目依赖、配置及本目录的隔离副本根目录执行。使用空白配置和新的输出标签，Windows 默认查找 Google Chrome，也可设置 CHROME_PATH。

```powershell
$proof = 'test-results/agent-resilience-20261228/offline-ui'
Copy-Item -LiteralPath "$proof/offline-ui.cjs" -Destination './offline-ui.cjs'
node --check offline-ui.cjs
node offline-ui.cjs verify
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json --composite false
node scripts/sidebar-history-required.mjs
node node_modules/tsx/dist/cli.mjs scripts/provider-onboarding-required.ts
node scripts/provider-quick-setup-ui-required.mjs
```

[界面脚本](offline-ui.cjs)把报告和四张截图写入 offline-ui-verify。其余三个回归脚本分别写入 test-results 下的 sidebar-history、provider-onboarding 和 provider-simple-ui。
