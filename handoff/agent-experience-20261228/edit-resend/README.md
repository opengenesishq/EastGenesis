# 编辑重发与断流恢复复验 · 2026-12-28

## 结论

三种协议各跑四种场景，**12/12 通过**。任务窗口里编辑第二轮提问，成功时保留新问答。遇到 HTTP 503、断连或提前结束，原两轮问答会恢复，窗口提示“编辑未完成，已恢复原对话。”正常退出后再从主窗口打开，9 组失败场景仍显示原问答，手动追问不会把失败改稿或半截回答发给模型。

**仍缺少失败草稿回填。** 9 组失败场景重开编辑时都显示原文。失败稿保留在非活动的会话记录中，主输入框和编辑框都没有自动带回它。允许再次编辑已验证，重试提交未覆盖。

## 桌面证据

| 协议 | 正常结束 | HTTP 503 | 首段后断连 | 首段后提前 EOF |
|---|---|---|---|---|
| Chat Completions | [通过](after/chat-ok.json) | [通过](after/chat-503.json) | [通过](after/chat-drop.json) | [通过](after/chat-eof.json) |
| Responses | [通过](after/responses-ok.json) | [通过](after/responses-503.json) | [通过](after/responses-drop.json) | [通过](after/responses-eof.json) |
| Anthropic Messages | [通过](after/anthropic-ok.json) | [通过](after/anthropic-503.json) | [通过](after/anthropic-drop.json) | [通过](after/anthropic-eof.json) |

[桌面脚本](../../../scripts/chat-revision-failure-loopback-required.cjs)针对每个场景创建独立资料目录。第一进程通过应用接口准备两轮问答，在任务窗口用编辑入口、键盘和发送按钮触发重发。正常退出并复用同一资料目录启动第二进程，在主窗口点击会话卡片，复核历史。失败时还会检查原检查点能否预览、打开编辑框并按 Esc 取消。接着手动追问，退出后只读核对本地数据库中的各版会话。

[运行记录](after/revision.txt)共 24 次正常退出、48 个预期的本地模型 POST，重启和打开会话没有自动重发，没有额外模型请求。每个场景都核对会话身份、窗口可见消息、主进程回放、请求中出现的标记、恢复提示以及当前生效的数据库记录。

[清单](after/manifest.json)给出九位标记顺序。依次为第一轮问和答、原第二轮问和答、编辑后的问和答、半截回答、后续追问和答。请求和记录中的数字是出现次数，窗口中的数字表示是否可见。

| 检查点 | 成功 | 失败 |
|---|---|---|
| 编辑前 | `111100000` | `111100000` |
| 实际编辑请求 | `110010000` | `110010000` |
| 编辑结束和重启后 | `110011000` | `111100000` |
| 实际追问请求 | Chat 和 Anthropic 为 `110011010`。Responses 仅发 `000000010` 并引用本次编辑成功的回复 | 全部为 `111100010`，均未引用旧回复 |
| 追问结束的当前记录 | `110011011` | `111100011` |

## 修前复现

[修前清单](before/manifest.json)来自早期隔离版本的 Chat Completions 诊断。以下四条用于说明缺陷，未计入上面的 12 项验收。

- [正常结束](before/ok.json)可保留新问答。
- [HTTP 503](before/503.json)提示报错，但原第二轮问答退出了当前会话，追问仍带上失败改稿。
- [首段后断连](before/drop.json)提示报错，半截回答仍写入活动会话，重启追问也携带该片段。
- [首段后提前 EOF](before/eof.json)把半截回答当成成功，窗口无错误提示，重启追问继续携带该片段。

## 实现和复验范围

[流式事件读取](../../../src/main/protocol-adapters/openai-sse.ts)区分协议完成标记和连接结束。[原生 Chat 与 Responses 适配器](../../../src/main/protocol-adapters/openai-compatible-stream.ts)要求 Chat 流有正常结束原因或 `[DONE]`，Responses 流必须收到 `response.completed`。错误、取消、提前结束、参数残缺或标识冲突会阻止提交本批工具调用和更新续聊引用。[Chat 转 Anthropic 网关](../../../src/main/provider/anthropicOpenAiGateway.ts)收到截断流后不会伪造完成事件。

[会话记录](../../../src/main/transcript.ts)校验原始前缀和本次替换消息，[检查点收尾](../../../src/main/provider-chat-checkpoint.ts)只在满足条件的文本编辑失败后恢复原会话。涉及工具或外部副作用时有额外限制，不能据此认定文件或外部操作可以回滚。

| 隔离版本检查 | 结果 |
|---|---|
| [协议测试](../../../scripts/openai-stream-termination-required.ts)和[逐项输出](after/protocol.txt) | 65 项通过，0 跳过 |
| [相关回归](after/related.txt) | 工具授权审计 50 项，压缩、落盘及独立重启 19 项，模型请求上下文来源 94 项 |
| 模型用量回归 | 134 项，24 次尝试，48 个事件，0 次联网 |
| [运行命令和哈希](after/checks.json) | 构建、主进程与渲染进程类型检查、[附加严格类型检查](after/tsconfig.audit.json)均返回 0。构建仍提示部分模块同时静态和动态引用，以及压缩后超过 500 kB 的分块 |

隔离副本使用 Node v24.21.0 和 Electron 44.4.5。归档时，清单和检查记录中列出的 21 份源码或脚本与工作区一致。运行所用的附加严格检查配置位于隔离工程根目录，另存了一份到本目录。未覆盖工作区的构建产物。

复跑时在装好依赖的隔离副本根目录执行，桌面脚本默认创建新的临时输出目录。

```powershell
npm run build
npm run typecheck
node --import tsx scripts/openai-stream-termination-required.ts
node scripts/chat-revision-failure-loopback-required.cjs all
```

全程只用合成内容和本机 HTTP 回环服务。Chat 和 Responses 不需要认证，Anthropic 使用临时随机值，证据只记录凭据是否匹配。未验证线上厂商、强制杀进程、系统崩溃、主动停止、携带附件的编辑或实际工具副作用。本结论不覆盖安装包签名或正式发布。
