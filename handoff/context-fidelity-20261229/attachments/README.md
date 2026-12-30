# 附件撤回与外发预览复验

2026 年 12 月 29 日 · Windows x64 · 独立源码副本

[主进程 136 项](main/results.json) · [React 输入区 26 项](renderer/results.json) · [源文件与证据校验](manifest.json)

两组脚本均正常退出。主进程检查未触发网络连接，浏览器记录到 0 次网络请求和 0 个页面错误。归档前核对了 1,653 个源文件、测试脚本与项目配置的 SHA-256，均与工作区一致。

| 范围 | 本次观测 |
|---|---|
| 主进程组装 | Chat Completions、Responses、Anthropic Messages 各检查一次同名同大小替换、一次撤回。6 组请求中，替换后只保留新文件，撤回后图片和文档均不再出现。拒绝受限文档、重复或不匹配的附件引用和已变化的文件快照。 |
| 预览有效期 | 编辑草稿、重命名或替换文件、更换模型连接或接收地址后，旧摘要失效。连接变更时保留排队文件，普通轮次的路由记录更新后原有选择仍能使用。 |
| 输入区 | 检查点击、回车、输入法组合事件、异步乱序、撤回、跨会话切换和拒绝恢复。超时后保留草稿，重试预览不会自动发送。 |

截图包括[附件版本](renderer/attachment-version.png)、[接收方](renderer/receiver.png)、[容量与压缩](renderer/context.png)、[超时重试](renderer/retry.png)、[窄窗核对中](renderer/checking.png)和[窄窗接收方未知](renderer/unknown.png)。

主进程使用项目的请求组装与附件校验代码，在本地传输前截取序列化结果。模型、历史、记忆、规则和交接资料为合成样本。输入区使用无头 Chrome 加载 React 组件及状态管理，桌面接口由内存替身提供。草稿预览仍标为部分范围。本组未验证真实模型、计费、原生输入法或安装版。另见 [Electron 本机回环实际请求](../loopback/README.md)。

在具备现有依赖及本机 Chromium 的独立源码副本中复跑，使用新的输出目录。

```powershell
node scripts/context-source-projection-required.mjs evidence/main
node scripts/composer-outbound-preview-required.mjs evidence/renderer
```
