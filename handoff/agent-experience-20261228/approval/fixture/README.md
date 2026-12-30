# 同一任务中的两条原生审批

2026-12-28 · 受控测试 · [构建与哈希](run.json) · [常规桌面结果](../README.md)

**同一引擎实例实际挂起了两条不同的文件审批。** 两次测试均通过真实主窗口、独立任务窗、preload、IPC、权限队列、审计和文件效果记录。主进程采用独立的测试入口，SHA-256 为 `054e510f318447a4a1577828bda524a4859976a35a60403036984cd902514078`。选定的产品源码、渲染端和 preload 与上一级标准构建哈希一致。

| 场景 | 第二项 | 第一项 | 重启 |
| --- | --- | --- | --- |
| [两窗同时拒绝](standard.json) | 一份提交，一份已处理。决定为用户拒绝，零执行 | 保持待批，重新选择后独立窗点击允许，确认写入 1 字节 | 两窗无待办，两个旧同意均被拒绝，文件和审计不变 |
| [独立请求超时](deadline.json) | 注入的请求带 45 秒中止信号。两窗显示后约 44.9 秒观察到运行中断，零执行 | 原请求仍可独立审批，实际点击允许后确认写入 1 字节 | 两窗无待办，未复用旧同意，文件和审计不变 |

两次均观察到 **2 → 1 → 0**。两个请求的实例摘要一致，请求摘要不同。主窗先切走再选回，仍显示两个原请求。第二项结算后再次切走再选回，仍有且仅有第一项。补交第二项的旧同意均为已处理。两窗的审批区可视高度均为 216 px，完整内容高 428 px，各有 6 个按钮，滚动后逐个核对中心点击位置均可命中。每轮服务只收到模型首问及原始工具的结果共两个 POST。

## 证据边界

[测试入口](approval-peer-entry.ts) 导入原应用，在回环模型发起第一项后，仅对隔离目录、固定测试模型及固定调用启用额外的测试请求。它通过测试代码访问同一引擎的内部 `NativeToolRuntime`，调用原有 `executeToolWithPermission` 处理另一条限定路径的 `write_file`，并把该调用及实际结果记录到同一转录。使用产品原生审批和执行流程，未替换审批队列、IPC 响应或模型的串行调用循环。

模型只发起第一项。第二项来自受控入口，未送回模型。此测试证明同一实例能处理两个并存的真实待办，正常工具循环依然串行。45 秒仅为第二项的测试中止信号，不能据此推断产品授权有效期，也未覆盖 IPC 回执超时。

## 复跑

在独立临时副本中先完成普通 Electron 构建。另建测试副本，保留相同源码、依赖、资源、渲染端与 preload 产物。将本目录的 [配置](approval-peer.config.ts) 和 [类型检查配置](tsconfig.apr-fixture.json) 复制到测试副本根目录，将 [测试入口](approval-peer-entry.ts) 与 [运行脚本](approval-peer-runner.cjs) 复制到该副本的 `scripts/` 下。以下命令仅在独立测试副本执行，专用构建会替换副本内的主进程入口。

```powershell
node node_modules/typescript/bin/tsc -p tsconfig.apr-fixture.json --pretty false --noEmit
node node_modules/electron-vite/bin/electron-vite.js build --config approval-peer.config.ts --ignoreConfigWarning
node scripts/approval-peer-runner.cjs
node scripts/approval-peer-runner.cjs deadline
```
