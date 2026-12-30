# 连接切换、续聊与外发边界复验

2026 年 12 月 28 日 · EastGenesis 桌面版源码

**本组本地验收通过。** 完整隔离构建后启动 32 次 Electron，观察 58 次本机 HTTP 请求。25 个桌面场景均通过。另有 23 项连接与历史边界检查。未连接云端厂商、未使用真实凭据、未安装或发布。此结论仅覆盖下列范围。

## 改善了哪些体验

| 操作 | 修前实测 | 修后实测 |
| --- | --- | --- |
| 同一连接继续、重启、只改显示名 | 正常续聊和重启可复用服务端记录，显示名另加验证 | 仍只发送追问和原响应编号，避免重复发送历史 |
| 同一厂商换地址或当前凭据 | 新地址收到旧编号，重启后也会发生。手动换凭据时也会带旧编号 | 旧编号作废。只发送一次历史问答和一次追问。提交过程中换凭据也按原请求归属保存 |
| 原地切换 Chat 和 Responses | 两个方向均丢掉上一问和回答 | 双向均按历史顺序恢复。换模型、换厂商、显式跨协议也通过 |
| 中断、截流、服务端报告未完成 | 中断后沿用上一轮编号，丢掉中间问题。Responses 截流曾误判完成 | 原问题与未完成状态进入下一轮，半句留在本地，追问不会把它当成已确认答案。Chat 和 Responses 截流后重启也通过 |
| 完整回答未返回新编号 | 继续带旧编号，遗漏中间问答 | 采用本地记录保留完整中间问答。工具调用缺编号时，合成传输验证只执行一次、回送一对调用与结果 |
| 应用绑定远程地址，默认地址在本机 | 预检误判为本地，只允许本机的数据被预检放行 | 根据当前应用的生效地址检查。预检拒绝远程目标，发送前再次核对实际来源地址 |

## 已落实的约束

- 服务端响应编号绑定厂商、连接代号和修订、凭据标识、实际模型及对应用户消息。重启只复用与最后完整成功回合一致的编号。旧版、缺字段、损坏或中途落盘的记录改走本地恢复。禁用服务端保存时不使用编号。
- 连接切换后，按既有本地记录的长度、脱敏和权限规则重建上下文。普通重放携带附件引用和工具观察摘要，原始附件和原始工具正文不会从旧 Chat 请求直接带到新连接。已完成工具交接仍使用单独的有效性检查。
- 中断、错误回合中的回答正文仅在面向模型的历史中排除。原始记录和已执行工具的观察不被覆盖。编辑回滚后孤立的错误事件不会抹掉此前的成功回答。
- 只有明确拒绝 `previous_response_id` 字段的 400 才会触发同一轮本地重放。含糊的 400 和 500 不会因此立即重试或补送历史。新请求边界与普通换连接处理独立。
- OpenAI、Anthropic、Gemini 按各自绑定地址预检，任务拆解使用 `caogen` 绑定。相同厂商在预检后切换来源地址会被拦截。清单仅保留来源，不留路径和查询参数。

## 复验证据

| 范围 | 结果 | 可查证据 |
| --- | --- | --- |
| 完整桌面构建、主进程及网页类型 | 均退出 0 | [构建记录](build-final.log) · [类型检查](typecheck-final.log) |
| 真实桌面 IPC、本机服务、流式响应和重启 | 25/25，所有进程正常退出 | [汇总与源码指纹](summary.json) · [逐场请求](final/) |
| 端点绑定、凭据与历史恢复、工具缺编号 | 23/23 | [边界检查](final-boundaries.json) |
| 请求内容、脱敏与拒绝重试 | 94/94 | [请求投影](final-projection/results.json) |
| 会话路由、模型切换和已完成工具交接 | 6/6、14/14、8/8 | [路由](final-session-routing-recovery-required.log) · [模型](final-session-model-change-required.log) · [工具](final-completed-tool-handoff-required.log) |
| Chat 压缩落盘与另一进程读回 | 通过，另含 18 项请求检查 | [压缩复验](final-context-pack-electron-runtime.json) |
| 外发策略和路由硬限制 | 两个入口均为 21/21，使用同组检查，不重复计数 | [外发](final-outbound-context-policy.json) · [路由](final-routing-hard-policy.json) |

最终主进程 SHA-256 为 `f69b5959c89645eebc76cd3b2623c3366a19e174ae5965f16847c6f3afe952f4`。构建有已有的分块体积和混合动态导入提示。复制目录没有 Git 元数据，两个策略脚本采集版本时给出提示，报告均为 passed。并行开发继续时请按汇总中的文件指纹识别本次验证范围。

## 修前记录与复跑

- [首次采样](before/) 中，中断脚本最初依赖尚未落盘的增量文本，造成等待超时。有效中断证据采用 [中断后追问](before-interrupt/interrupt.json) 和 [中断再重启](before-reopen/interrupt-restart.json)。两者均已收到实际追问请求。最初的测试超时不计入缺陷。
- [本机限定数据误放行](before/bound-endpoint.json) 与 [修复后拒绝](bound-endpoint.json) 是纯策略对照，测试使用保留域名，没有发起远程请求。
- `r1` 是中途验证，`r2` 增加了未完成正文过滤。最终通过记录以 `final` 和 `final-*` 为准。

在依赖齐备的隔离源码副本运行以下命令。桌面脚本每次使用新目录，直接对内置接口发送测试消息，重启时从可见任务卡恢复。报告只写匿名序号、计数和状态。未覆盖真实云端服务保留时限、正式安装包、全部界面点击及超长会话无损恢复。

```powershell
npm.cmd run typecheck
node_modules/.bin/electron-vite.cmd build
$result = Join-Path $env:TEMP ("eg-context-" + [guid]::NewGuid().ToString("N"))
node scripts/provider-context-loopback-required.cjs all "$result/desktop"
node --import tsx scripts/provider-context-boundary-required.cjs "$result/boundaries.json"
node scripts/context-source-projection-required.mjs "$result/projection"
node scripts/session-routing-recovery-required.mjs
node scripts/session-model-change-required.mjs
node scripts/completed-tool-handoff-required.mjs
node scripts/context-pack-electron-runtime-required.mjs
node scripts/outbound-context-policy-required.mjs
node scripts/outbound-context-policy-required.mjs --routing-only
```
