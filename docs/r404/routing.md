# R404 模型切换、取消与费用回执

**本轮 54 项离线检查通过。** 在修复前的 `9bbd695` 上，同一组检查有 39 项失败。这些数字描述引擎与记账行为。真实供应商的扣费、首轮任务成功率、真人验收和正式发布条件都没有据此更新。

## 复现与结果

分别从 `9bbd695` 归档源码、项目清单和测试依赖，复制下表两个新脚本到独立目录运行。核对过两份测试脚本的 SHA-256，旧版和新版使用相同内容。当前版测试和类型检查前后核对了 5 个产品文件及 2 个脚本，运行期间内容一致。

| 离线脚本 | 9bbd695 | 本轮 | 证据 |
| --- | ---: | ---: | --- |
| [等待与记账](../../scripts/verify-r404-routing-wait.cjs) | 5 / 21 | 21 / 21 | 控制并发槽、重试时钟与异步回调，逐次记录启动、传输、结算 |
| [原生引擎与切换](../../scripts/verify-r404-routing.cjs) | 10 / 33 | 33 / 33 | Chat Completions、Responses、Messages 使用真实引擎、临时附件与 SQLite 账本，在进程内模拟拒绝和回复 |

### 修复前保留的反例

- 在 `routing` 或 `user-message` 事件里同步调用中断，三个协议各自仍可能先发一次、获模拟 429 后再发一次。在 `running` 事件里中断，三个协议各自仍发送一次。等待并发槽时取消还需要等占用者退出，网络错误后的等待也可能继续下一次发送。
- OpenAI 两种协议在 `failover` 事件中取消后仍发出第二次请求。Messages 可能把已经取消的信号交给后继尝试，或在供应商迟到返回时发出成功结果。前一次流留下的文本和思考回调可污染后一次回复。旧版 Messages 的普通切换也因结束后仍能写入回调而失败。
- 会话保存的上一次连接与实际准备好的本轮首选不同，Messages 会把未尝试的备用连接排除。遇到首选限流时，测试出现连接冷却错误。
- 预检、重试授权查询、启动记录持久化和发送前准备期间中断，旧版仍可能启动尝试或出站。写入完成记录失败时，旧版 OpenAI 会把存储错误掩盖成普通中断。
- 三协议原本都会在有待核实的外部操作时阻止重放。旧版 OpenAI 两项失败来自同一连接说明重复两次，未发现该场景重复发送。

## 处理边界

[OpenAI 引擎](../../src/main/openaiEngine.ts) 和 [Messages 引擎](../../src/main/anthropicEngine.ts) 在公布本轮请求前登记取消控制器。OpenAI 先验证路由、检查修订，再发送路由事件。中断无需等待执行中的 Promise 完成赋值，同一轮切换连接也沿用原信号。Messages 按实际准入的连接初始化恢复记录，流结束即停用旧文本、思考与发送回调。取消后的迟到回复不得继续发起工具操作或追加成功答案。

[OpenAI 请求跟踪](../../src/main/task/openai-model-attempt-runtime.ts) 从并发等待队列移除已取消项，退避可中断，保留原并发上限与 500 / 1,500 毫秒间隔。[Messages 请求跟踪](../../src/main/task/anthropic-model-attempt-runtime.ts) 同样核对预检前后的取消信号。两个入口都把信号交给[共享请求账本](../../src/main/task/model-attempt-runtime.ts)，重试与费用规则沿用原配置。

| 取消发生的位置 | 要求与实测 |
| --- | --- |
| 排队、预检或等待重试授权 | 已取消的请求没有启动记录，也没有传输。排在后面的请求仍可正常使用空出的槽位 |
| 启动记录已落盘，尚未发送 | 对能确认未发的操作复用 `cancelUnsent`。完成写入成功时只有一条取消记录，费用为 0。适配器即使吞掉拒绝并返回成功也不能改写结果 |
| 请求已发，供应商仍返回用量 | 按收到的用量结算一次。跟踪器测试用 12 个输入、3 个输出和固定模拟估价 0.25 美元验证，不推断真实价格 |
| 发送前或发送后，完成记录落盘失败 | 两类场景都保留可查询的 `started` 记录和未定费用，结果为 `ledger-error`。不重放，不显示已释放或未计费。费用预留与请求记录是两套独立写入，不能从其中一套推断另一套的状态 |
| 429 后用户允许的策略可切换 | 原用户消息只记录一次。两次请求分别只含一份原文、一份文档内容和一张图片。两条尝试共用请求标识，第二条指向首条。仅成功回执含模拟用量 81 个输入和 3 个输出 |
| 无可用连接 | 固定路由和全局路由都返回带原消息标识的 `routing-blocked`，提示连接或路由不可用，没有出站。保留现有引擎差异，OpenAI 在接收消息前拒绝，Messages 接收消息后报告错误 |

## 离线复验

在装好锁定依赖的仓库根目录用 Node 24.21.0 运行。测试使用合成连接、临时目录、进程内回调和禁网保护。没有启动桌面、使用真实凭据或调用模型。

```bash
node --import tsx scripts/verify-r404-routing-wait.cjs
node --import tsx scripts/verify-r404-routing.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json --pretty false
```

额外交叉检查全部通过。

| 命令 | 结果 |
| --- | --- |
| `node scripts/session-routing-recovery-required.mjs` | 7 / 7 |
| `node scripts/model-attempt-usage-required.mjs` | 143 项，26 次模拟尝试，52 个事件 |
| `node scripts/canonical-request-budget-required.mjs` | 12 / 12 |
| `node scripts/request-budget-reconciliation-required.mjs` | 43 / 43 |
| `node --import tsx scripts/monthly-request-usage-required.cjs` | 14 / 14 |
| `node --import tsx scripts/provider-context-boundary-required.cjs` | 23 / 23 |
| `node --import tsx scripts/verify-r404-coding-protocol.cjs` | 三种协议通过 |

**尚待验证。** 本轮未连接真实供应商，未测试真实 SDK 的断线行为、其他协议适配器、真实账单或桌面点击。请求发出后再取消，仍可能发生费用。已有用量应据实记录，缺少用量或落盘失败须保留不确定性并按原流程核对。

## 取消与预留释放写入失败

在 [23afb66](https://github.com/opengenesishq/EastGenesis/commit/23afb66e91a0da53db63039d9360933dc02de528) 导出的源码上，保留上述 33 项，再为三个协议各加四项。正常取消释放、单独释放写入失败、完成与释放同时失败、启动与释放同时失败，合计新增 12 项。两次运行采用相同的[入口](../../scripts/verify-r404-routing.cjs)和[故障注入](../../scripts/fixtures/routing-release.cjs)，SHA-256 分别为 `b34784de9c81d53034cc0d6a1d7c0838bdcd5f129b7950229fb2def552a0a35c` 和 `b3643615cf6f6747af037a8081f708edcd2e0fd853fb47273b38840d4e6b94cb`。

修复前 36/45，9 项故障都只报中断。修复后 45/45。临时账本只在完成预算预留后模拟一次文件替换失败。每项断言均未发出请求、未切换连接。正常释放仍报中断。写入故障会显示账本错误与核对提示，错误中不含临时文件路径。未成功释放的预留保持 `reserved`，不声称已释放或免费。双写失败保留两条原始原因，不会掩盖首次错误。SQLite 未启动、停在 `started` 和已取消三种情况分别断言，未修改已发送请求的核算规则。

运行 `npm run test:r404 -- --group routing --extended`，入口四项全部通过。只验证未发请求与本机模拟存储故障。未执行真实退款、扣费或供应商核账。
