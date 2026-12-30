# 发送、上下文和追问复验

2026 年 12 月 28 日。用合成会话、项目、图片和文档运行本地测试，未连接模型、提交真实审批或发布软件。

| 复验范围 | 结果 |
| --- | --- |
| [工作台静置与受限附件](final-idle/results.json) | 静置期间额外预览由 6 次降为 0 次。换入 S3 文档后的第一个样本已禁用发送，预览完成后仍禁用 |
| [真实 Composer 与本地模拟 IPC](../controls/recheck/composer-revision/results.json) | 22 项通过。快速回车只提交一次，旧响应无法复用，Esc、编辑、切换目标或会话撤销等待。只在匹配的路由拒绝后恢复草稿及附件，不自动重发 |
| [真实工作台布局](final-layout/results.json) | 23 个场景，318 项通过。宽 360 至 1366 像素，深浅色、中英文、审批和附件组合。窄窗多附件可横向滚动，数量显示在附件按钮上 |
| [主进程请求组装](../controls/recheck/sources-revision/results.json) | 94 项通过。在[原 71 项](sources/results.json)上补测明确拒绝续接、服务错误及结果不明。明确拒绝当前服务端引用时才补回历史，不重复本轮草稿、附件和工具结果。结果不明确时保留原引用，不自动重试或额外发送历史 |
| [类型检查](../controls/recheck/isolated-token-typecheck.log) | node 和 web 退出 0。较早的 typecheck-final.log 记录并行修改中出现的权限同步签名错误 |

[上下文菜单](browser/context.png) 分开显示容量、剩余估算、历史压缩记录、接收方、资料数量和切换限制。草稿预览只覆盖部分资料，主进程在实际组装请求后记录来源类别并校验策略。测试拦截在请求组装边界，未验证真实厂商、网络传输和计费。路由拒绝恢复要求匹配由主进程分配的消息 ID 且本轮未执行工具。自动恢复的副本只留在当前窗口内存。普通手动输入的文本按会话保存在本机，见[桌面草稿复验](../controls/chat-revision/chat-ergonomics.json)。

在项目根目录复跑，提供全新的结果目录。

```powershell
node scripts/composer-outbound-preview-required.mjs
node scripts/context-source-projection-required.mjs
node test-results/agent-core-audit-20261228/context/check.cjs
node test-results/agent-core-repair-20261228/preview/run.cjs
npm run typecheck
```

布局脚本需核对 results.json 内全部检查，运行的是源码组件与源码 CSS。生产打包验证由整体验收单列。
