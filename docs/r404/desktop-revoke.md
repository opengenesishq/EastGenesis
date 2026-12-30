# 撤权、迟到批准和接管的三协议离线复验

[初始约定](desktop-revoke-protocol.md)固定于 `037caeb0`。[脚本](../../scripts/verify-r404-desktop-revoke.cjs)和[进程内替身](../../scripts/fixtures/r404-desktop-revoke.cjs)见 `4e8f0a8a`。[逐项记录](desktop-revoke-results.json)保留一次共享档案失败、三次独立首轮和 Messages 另跑，包括失败断言、传输与审批数、步骤、关闭后的监督记录和摘要。

[R403 原始结论](../../handoff/eastgenesis-r4-20261230/desktop/r403/复验结论.md)不变。首轮 86/87，协作撤权等待审批时失败，模型请求与审批均为 0。[另跑](../../handoff/eastgenesis-r4-20261230/desktop/r403/repeat-review.json)曾抵达一次待批，关闭权限后保存 0 次。真实 Chrome 冷启动首读仍以 0/3 记录。这里没有启动真实 Electron、浏览器、系统控件桥或模型，也不增加真人验收数。

## 先保留未过的场景

最初把三条协议连续放进一个临时档案，按原动作条件通过 14/30，耗时 690,445 毫秒。Chat Completions 通过 10 项，Responses 和 Messages 各 2 项。后两条协议前 8 项均在首次待批前结束。它们已各有 1 次模拟传输，工具结果中均发现 `waiting_reconciliation` 和租约冲突。前一协议已发出但不能确认的操作仍需核对，在同一模拟目标继续写入被拦截。不能将其作为已撤权的证据，也不能把该结果等同于 R403 的首轮锁错误。

这一轮还出现两项独立问题。

- 14 个抵达审批的任务有步骤回执，快速关闭后却均未在监督账本找到对应的最终用量事件。另 16 个提前结束的任务都留下了用量记录。详见[关闭对照](desktop-close.md)。新检查在关闭返回时立即核对一次终态事件、轮数、输入输出和任务状态，之后才等潜在的迟到观察。第一次 14/30 只按初始动作条件统计，没有倒填这项新增检查。
- 执行过程中曾见 Windows 拒绝打开 `project-workspace-ledger-shadow/command-write.lock`，错误码 `EPERM`，系统调用 `open`。记录位置在 `desktop-revoke-cHunQn/eg-routing-HN80CQ`，当时的输出只保留了截断的栈，不能由此判断拦截的根因或证明和旧版锁错误同源。

早期夹具曾缺少工作流模块动态导入的 TypeScript 加载器。夹具还碰到加载器查找父进程管道，以及个人工作目录探测 Git 仓库。复验注册本地 ESM 加载器，在连接前拒绝其父进程管道探测，并在隔离目录中以非仓库回应指定的 Git 探测。其余网络、非编译子进程和意外传输一律拒绝并计为失败。早期调试目录 `desktop-revoke-9CbdDX`、`desktop-revoke-4XKUbR`、`desktop-revoke-R7Bu5K`、`desktop-revoke-lXhZfc` 没有完整 10 项结果，不计入两组试验。

## 分开档案的复验

每条协议单独启动一个 Node 进程，使用全新档案。协议内仍按约定顺序运行全部 10 项，未清除中途的待核对状态、放松任何审批、放宽时限或重试动作。共享档案与独立档案使用条件不同，不能把两次的差额归因于产品修复。

| 协议 | 场景 | 合成传输 | 审批决定 | 模拟桥写入 | 关闭后核对到终态用量事件 | 时长（毫秒） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chat Completions | 10/10 | 14 | 13 | 6 | 10 | 93,014 |
| Responses | 10/10 | 14 | 13 | 6 | 10 | 99,333 |
| Messages | 9/10 | 12 | 12 | 5 | 10 | 132,159 |
| Messages 单独重跑 | 10/10 | 14 | 13 | 6 | 10 | 111,468 |

**独立首轮 29/30，时长合计 324,506 毫秒。** 另跑使用全新档案和相同 12 秒审批等待上限，10/10 仅计入另跑。独立首轮的三道首次撤权题都抵达一次待批，撤权后拒绝执行，没有任何桥写入。

Messages 首轮最后一项 `approve` 在等待第三次审批时超时。合成档案 `desktop-revoke-IrhqLR` 中，第二次批准为第 7,655 毫秒，工具回执为第 10,952 毫秒，之后直到第 24,865 毫秒才看到下一条监督状态记录，中间相隔 13,913 毫秒。没有第三次预算预留或模型传输，保存未执行。脚本在捕获目标终态与事件号之前已因超时退出该场景，所以 `verifiedWhileClosing=0`，按原断言失败。退出清理产生 `interrupted`，事后在落盘回执中查到对应的 1 轮、20/16。表中“关闭后核对到终态用量事件”以落盘后的重查为准，不代表现场检查通过。另跑 `desktop-revoke-GnaEl4` 的第二次工具回执为第 7,447 毫秒，第三次预留为第 8,299 毫秒，第三次审批为第 10,495 毫秒。时间均相对该任务首条事件。原始超时样本无法区分磁盘、系统调度延迟和进程内部等待。

### 识别等待位置

[Messages 循环](../../src/main/anthropicEngine.ts)每次收到工具结果后，下一次发送前先取[恢复交接信息](../../src/main/task/native-recovery-handoff.ts)。该入口读取[任务数据库](../../src/main/task/task-snapshot.ts)，会先等本档案中已入队的修改完成。之后[模型尝试](../../src/main/task/model-attempt-runtime.ts)还会先处理既有恢复记录才执行预算预留。首次失败的时间缺口覆盖这些步骤中的一部分，缺少当时的逐函数计时，不能断言具体函数或 Windows 锁是根因。

额外使用[计时预加载脚本](../../scripts/fixtures/r404-desktop-revoke-timing.cjs)在空档案里单跑批准对照。原始追踪位于 `tmp/r404/desktop-revoke-4lk2BU/timing.json`。本次执行通过，未复现超时。第二次工具结果到第三次审批耗时 1,108 毫秒，其中模型尝试层 795 毫秒，同次模拟传输低于计时精度。全场景共记录 519 次异步文件句柄同步调用，其中任务快照 87 次、工作区影子账本 180 次、监督账本 23 次、其他 229 次。单次请求最长 2,233 毫秒，模型尝试层最长 2,117 毫秒，10 毫秒计时器最大间隔 1,264 毫秒。计时包含互相嵌套或重叠的等待，不应相加。首次安装预加载脚本时它错误地在 ESM 加载器线程中也核对入口而退出，已限制只在主线程启用。额外追踪有自身开销，不纳入正式运行。

### 行为对照

- 关闭权限、立即重新开启、点击接管、拒绝、切换接收方、已提交同意但尚未派发即撤权，每项都只有一次传输和一次审批，模拟桥写入 0 次。原任务再次发送、迟到批准和撤权后重开均未生效。
- 回读不确定和派发后接管各写入一次，保留 `unconfirmed`，状态为 `waiting_reconciliation`。即使桥后来报告成功也不再派发。第二步待批时接管只保留第一次输入，回执为 `value`、`cancelled`。
- 三条协议各自通过的逐步批准对照有 4 次传输，设置、勾选、保存各一次，依次得到 `value`、`toggle`、`changed`。最后一项只能说明观察到变化，不能证明真实业务保存成功。每个场景记录 1 轮，按回包分别核对 10/8、20/16 或 40/32 的合成输入输出，不能据此计算实际费用。首轮 40 条请求、另跑 14 条请求的费用均为 `unknown`，没有填写实际金额。

## 复验入口与边界

Windows、Node 24 和原锁依赖，在仓库根目录依次运行。无需 Git，无需网络或真实密钥。

```powershell
node scripts/verify-r404-desktop-revoke.cjs --protocol chat
node scripts/verify-r404-desktop-revoke.cjs --protocol responses
node scripts/verify-r404-desktop-revoke.cjs --protocol messages
```

末行 JSON 应为 `mode=protocol`、协议名与命令一致、`passed=total=10`、`failed=[]`。三项 `blocked.network`、`blocked.subprocess`、`blocked.unexpected` 均为 0。各有一次未连接的加载器管道探测、十次未启动 Git 的仓库探测。时长从测试模块装载后计至会话管理器释放，未含 Node 启动。临时目录在 `tmp/r404` 下，`scenarios.json` 和 `result.json` 分别为原始断言与汇总。

另有主进程类型检查与原独立脚本回归通过，包括桌面授权 49/49、接管 52/52、暂停 100/100、取消 55/55 和练习交接 93/93。记录目录 `tmp/r404/desktop-revoke-tsc-50507c17`。

需要诊断时单独执行下列命令。它仍只使用全新合成档案。

```powershell
node --require ./scripts/fixtures/r404-desktop-revoke-timing.cjs scripts/verify-r404-desktop-revoke.cjs --probe messages approve
```

只重放合成场景可用 `--probe chat revoke`。诊断跨协议未核对操作可单独使用 `--shared-profile`，预计因后续场景未到审批而非零退出。当前脚本还会检查关窗后的台账，不等同于早期运行的逐字节复原。

[原脚本](../../scripts/desktop-assist-loopback-required.cjs)需要真实窗口，本次未启动。复验走主进程桌面与设置处理器、个人任务、会话管理器、两类原生引擎、工具审批和本地回执存储。批准与接管通过真实权限快照及处理函数提交。进程内窗口只收状态，控件桥记录模拟写入，预设 SSE 取代真实服务。未测试用户实际点击按钮、浮条、图形、操作系统输入、窗口失焦和真实窗口重启。
