# 外发预览与项目资料版本

2026 年 12 月 30 日，Windows x64、Node 24.21.0。使用临时项目、真实项目资料读取和追问队列，分别截取 Chat、Responses、Messages 的请求体。接收方、账号、窗口、队列接收回调和外部环境均用内存样例代替。没有向服务商发送请求。

## 复现与影响

在已登记的项目目录放入 `README.md`。打开预览后把同一路径替换为等长新内容，保持用户文字、附件、模型和连接不变。原来的草稿摘要没有改变，原追问可通过队列检查，原生引擎组装时会读到新内容。请求发出前的资源策略复核仍能拒绝禁发资料，但无法识别用户预览后发生的内容替换。本地试验未发生真实外发。

最初把样例放在项目根下的 `Guide.md`，没有进入受支持的项目来源，测试在第一项前终止。改用项目原本会读取的文件，保留 `Guide.md` 作为明确的反例。没有扩大项目读取范围。初版 15 项在原代码通过 6 项，修复后通过 15 项。最终同一份[独立回归脚本](../../scripts/verify-r404-project-preview.cjs)放入 [5a24ed7](https://github.com/opengenesishq/EastGenesis/commit/5a24ed782ffb9bcaa9f0336c2d2f7078d67e23dc) 的 4,499 文件冻结副本，原版 18/39，修复后 39/39。旧版拦截了 15 个请求体，当前 12 个，网络均为 0。各项按失败即停计数，这两个请求体数量不代表实际拦截率。

## 核对位置

- [项目资料组装](../../src/main/project-workspace/resource-context.ts)保留精确请求摘要，另算用于预览的稳定内容摘要。只排除本次检索生成的时钟行，保留正文、文件路径、文档修改时间、来源和引用版本。侧聊使用已冻结快照。
- [外发策略](../../src/main/project-workspace/outbound-context-policy.ts)将来源、项目策略和内容摘要纳入原草稿凭据。页面等候时不会新增轮询。实际提交时才重取资料，项目旧预览需要重新确认，无资料会话保持原摘要规则。
- [追问队列](../../src/main/task/session-input-runtime.ts)在派发前拒绝旧版本。两次手动尝试仍保留原稿且可撤回。新稿连续应用两次只出现一条接收事件。
- [会话管理器](../../src/main/sessionManager.ts)在建立任务前复核，交给引擎前再次核对原连接和草稿。[内部标记](../../src/main/stable-message-payload.ts)随原生请求在内存中传递，JSON、IPC 及模型正文均不带该字段。引擎组装时复核实际读到的资料。校验失败不会把新文本拼入请求。原有逐次接收方、连接、附件及项目策略约束继续执行。

## 输入框交互

[原外发预览脚本](../../scripts/composer-outbound-preview-required.mjs)在 HeadlessChrome 161.0.8219.4 用真实输入框和会话状态、内存 IPC 验证 26 项。包括空输入归稳、Enter 连按、A → B → A、旧许可迟到、同名同字节但内容不同的附件、移除附件后输入法提交、修改接收方地址、发送被拒和跨会话草稿恢复。页面错误和网络请求均为 0。该脚本与下方主进程检查各自运行，尚缺同一应用进程串联复验。

## 再次核对

```powershell
node --import tsx scripts/verify-r404-project-preview.cjs
node scripts/context-source-projection-required.mjs
node scripts/outbound-context-policy-required.mjs
node scripts/side-chat-required.mjs
node --import tsx scripts/session-input-required.ts
node --import tsx scripts/session-follow-up-required.ts
```

每条协议 13 项，覆盖重复读取、等长替换、排队前后改动、重复提交、显式撤回、刷新重试、新增来源、同内容改名、撤权、无关文件与不携带内部标记。请求组装 142 项，外发策略 21 项，侧聊 8 项，会话输入 13 项，追问 8 项另行通过。

本专项在内存调用与会话管理器相同的核对函数，使用真实的资料、排队服务和原生序列化。没有运行安装版的完整点击、真实服务及跨机器切换。预览范围仍为部分，未表示完整系统消息、全部工具结果或第三方模型实际看到的每个字节。
