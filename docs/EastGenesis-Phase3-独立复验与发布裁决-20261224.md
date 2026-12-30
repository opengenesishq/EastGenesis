# EastGenesis Phase 3 独立复验与发布裁决

2026 年 12 月 24 日 · 0.1.9 · Windows x64 · 项目内部评审

**No-Go，暂缓正式发布。** 原六组合成回归 48/48 和发布脚本的原 24/24 均可复现。新构建在健康线路上仍能稳定复现重启后主窗口丢失历史、看不到已生成回复。在 429 冷却期，已允许跨厂商且有可用备用线路的两次追问均未发出。现存同版安装器和主程序未签名，原解包目录也与本轮代码不一致。任一项都足以阻断放行。

[下一步整改与验收任务书](EastGenesis-Phase3-下一步整改与验收任务书-20261224.md) · [桌面版全布局改版计划](EastGenesis-桌面版全布局改版计划-20261224.md) · [证据目录与复跑方法](../test-results/phase3-independent-20261224/README.md) · [原目标与验收条件](EastGenesis-Phase3-完整目标需求与实施计划-20261224.md) · [上轮结案记录](../test-results/phase3-batch1/ledger/批次5-QA-02-回归与发布建议-20261224.md)

## 1. 决策范围

本次按原任务书的批次 0 至 5、九项需求复验。保留原结案记录，以本次可核对的结果更新发布判断。**继续内部整改，停止本次正式放行。** 不交付现有 `dist`，也不将本轮免安装预览作为安装包分发。未改业务源码、原测试、版本号、用户数据、既有安装包或发布流程，未签名、安装、升级或对外发布。

| 批次 | 需求 | 这次能确认的结果 | 判定 |
|---|---|---|---|
| 0 | QA-01 基线 | 原失败样本和修复记录可查。应用两套类型检查及分类测试单独严格检查均退出 0 | 基线通过。新增回归仍待纳入长期测试 |
| 1 | SES-01 会话 | 历史入口 4/4。重启后健康线路 2/2 的回复已写入转录，主窗口 0/2 可见。连续点击、切换竞态亦复现 | **P0 阻断** |
| 1 | APR-01 审批 | 原启动 11/11、恢复 10/10。补充测试发现慢查询覆盖结算、查询失败显示旧待办。实包串行审批通过 | **P0 阻断** |
| 2 | AUD-01 审计 | 临时授权失败能够保留用户同意。普通拒绝、批量撤权、结算和审计写入失败证据不全 | 部分达成 |
| 3 | KEY-01 凭据 | 原选择器 11/11、视图 6/6。扩展 16/23，提示和实际使用前复核仍不完整 | 部分达成 |
| 3 | ROUTE-01 续聊 | 首问可以切备。重启后两次追问均回到冷却主线，主备请求增量均为 0/0 | **P0 阻断** |
| 4 | REL-01 构建唯一性 | 扩展 6/17。错误记录可写入、合法跨平台记录误冲突、并发写入丢记录 | **P0 阻断** |
| 4 | REL-02 双文件验签 | 扩展选择逻辑 4/8。现有两份实物均为 `NotSigned`。本轮没有正式安装器 | **P0 阻断** |
| 5 | QA-02 候选验收 | 主命令退出 1，其余 66 组分跑 54 组通过、12 组未通过。Windows 附件导出失败。安装升级等未验 | 未达到候选交付条件 |

表内数字分别对应不同样本和层级，存在交叉覆盖。不能相加计算产品通过率。原测试通过仅确认其断言覆盖的行为。

## 2. 复验对象与证据边界

当前工作目录没有可用的 Git 提交身份。以 Node.js 24.21.0、Electron 44.4.5 在临时副本构建，分离源码、Windows 免安装预览、回归副本、应用数据及模拟服务。使用合成会话和凭据、本机回环 HTTP 服务、隔离目录中的标记文件。未使用真实厂商凭据或付费服务。新增窗口测试走真实 Electron 桌面，涉及模型的完整用户流程集中在 OpenAI 兼容引擎。运行时模拟与桌面结果分列。

| 校验 | 观察 |
|---|---|
| 受检输入 | 1,917 个文件逐项比对一致。清单覆盖源代码、脚本、资源、工作流、核心配置和原复验入口。聚合 SHA-256 为 `4054c9cc479c63265be6f4bbbfa884c8d79769c3e874ee76445d9a42748af82f` |
| 本轮预览 | `app.asar` 的 SHA-256 为 `821c3543e2697d61dd4f870db981f10f811a12f351316997ff33adeeca38f2e7`。与此次 `out` 逐项匹配 168/168，主进程一致。预览程序未签名 |
| 既有产物 | 12 月 7 日的现有安装器和解包主程序版本均为 0.1.9。现有 `dist/win-unpacked/resources/app.asar` 与此次 `out` 匹配 106/168，主进程不同，缺少新增审计标记。未推断安装器内部文件与解包目录一定相同 |
| 原生验签 | Windows `Get-AuthenticodeSignature` 返回现有安装器、现有解包主程序均未签名，送检副本摘要一致。原校验脚本 4/6，退出 1，两次验签子进程状态均为空。两个观察独立成立 |

[构建与输入比对](../test-results/phase3-independent-20261224/build.json) · [Windows 实物签名](../test-results/phase3-independent-20261224/authenticode.json) · [原六组结果](../test-results/phase3-independent-20261224/review.json) · [原 24 步](../test-results/phase3-independent-20261224/release-replay.json)

## 3. 先复现用户最容易遇到的问题

### 3.1 SES-01 和 ROUTE-01 的四次重启追问

在一份新的应用目录配置两个独立本地服务，显式选择跨厂商自动 `global`。首问带 `FIRST-599`，确认答复 `TRACE-599`，完全退出应用，再用同一目录重启。通过历史卡片打开原会话，发送 `ASK-431` 并等待 `REPLY-431`。每例退出前的首问均成功，应用进程正常退出，重启后仍是同一唯一会话。每次追问在转录中只出现一次。下表仅数生成请求的 POST，按主线路 / 备用线路排列。

| 场景和入口 | 首问 | 追问预期 | 追问实测 | 后台与主窗口 |
|---|---|---|---|---|
| 正常 200，鼠标 | 1/0 | 1/0 | 1/0 | 旧问答和新问随请求发送。转录有新答，主进程空闲，界面仍在等待 |
| 正常 200，回车 | 1/0 | 1/0 | 1/0 | 同上 |
| 主线首问 429，鼠标 | 1/1 | 0/1 | 0/0 | 主进程报冷却，界面没有冷却提示，输入框已清空 |
| 主线首问 429，回车 | 1/1 | 0/1 | 0/0 | 同上 |

四例在主窗口均看不到原问答，发送后可看到追问，新答和终态没有显示，窗口的事件探针均收到 0 条。健康组已排除服务未响应这一解释。429 组首问确实切备，重启时备用仍可用，追问路由记录在序号 24 回到主线路，随后在发出请求前停止。该错误被记录为冷却，没有误报缺密钥。

**对照结果**　四个核心样本的额外刷新诊断未得到确定结果。另一个健康样本 `ok-enter2` 刷新后可看到完整问答。主动关闭会话再重启的 `ok-closed2` 收到 15 个事件且看见新回复，旧问答仍缺。另有两次首次设置超时，未纳入四个样本。重启后另开的任务窗口可以展示同一会话的完整内容，见下一节。不能把手动刷新当成合格恢复。

[四例、对照与超时记录](../test-results/phase3-independent-20261224/reopen-results.json) · [正常线路的主窗口](../test-results/phase3-independent-20261224/screens/healthy-main.png) · [同一补充样本刷新后](../test-results/phase3-independent-20261224/screens/healthy-reload.png) · [冷却期主窗口](../test-results/phase3-independent-20261224/screens/cooldown-main.png)

### 3.2 恢复链中可分别复现的两处问题

1. **主进程在恢复后没有继续转发事件。** `src/main/session-active-registry-restore.ts:27–36` 创建引擎时回调始终向 `bufferedEvents` 追加。`src/main/session-active-registry.ts:146–155` 注册后遍历一次缓存，再启动引擎。后续事件没有交给 `sessionManager.ts:3006–3031` 的持续分发路径。用真实注册表、恢复逻辑、启动协调器和合成引擎组合测试，现行／旧格式各跑空闲和运行状态，四组均只转发构造期 init，之后五个事件均未转发。`openaiEngine.ts:212–222` 先记转录再通知，解释了为什么磁盘上有答案。
2. **渲染端可能把应展示的历史当作重复事件。** `src/renderer/src/store.ts:147–172` 依据序号与已处理 ID 去重。先收到高序号 init 或先排入实时事件，再回放低序号问答时，扩展样本中的两条聊天都消失。用相同 ID 重建检查点也会得到空聊天。检查 `1484、1605、1948` 附近的合并顺序。仅恢复实时分发无法证明旧消息可见。

另在真实 store、提取的侧栏入口和模拟 IPC 中，`Sidebar.tsx:250–281` 对同一历史项连点发起两次恢复，先点 A 再点 B 时，迟到的 A 抢回焦点，过期失败也能弹出提示。这证明存在重复调用与焦点竞态，未证明已经创建两个真实会话。

[恢复注册表逐事件比对](../test-results/phase3-independent-20261224/registry.json) · [历史、切换与审批时序 26 项](../test-results/phase3-independent-20261224/store-races.json)

### 3.3 APR-01 需要同时看待办和实际执行

| 证据层 | 实际结果 | 可得结论 |
|---|---|---|
| 真实 store 与侧栏函数，模拟 IPC | 会话及审批扩展共 26 项，10 项符合、16 项不符。慢列表能让已结算请求重现，或抹去刚刚新增的请求。后发查询已返回，前一次旧查询仍能覆盖它 | `store.ts:942–959` 依据查询和转录重建列表，缺少能识别过期响应的边界 |
| 失败与重试 | 切换和 init 取待办失败时，已知项消失。恢复、分叉、任务快照或含新事件的检查点在等待或失败时，可将仅在历史中出现的请求放入待办。重选成功后可恢复 | 状态错误可能误导用户。该层没有执行工具，不能据此断言工具重复执行 |
| 真实 NativeToolRuntime 和三个 store，模拟传输 | 两项同时挂起，拒绝一项、保留另一项、新开视图、迟到回应与结算计数 7/7 | 证明受控条件下可单次结算，未覆盖双窗口真实并行工具执行 |
| Windows 预览，主窗口和独立任务窗口 | 两条无害命令按引擎顺序审批。两窗对同一项近同时作出相同决定，第一项拒绝、第二项允许。三轮含重启均各结算一次，标记文件执行计数 0 和 1，重启待办为 0，未重放 | 三轮重启追问各发 1 次。主窗口仍等待，随后打开的任务窗口原消息与新答均可见。三轮端到端退出均为 1 |

`twin-1` 只测审批，退出 0。`twin-2、4、5` 是三轮重启样本。`twin-3` 在设置保存回执处超时，未进入审批。`openaiEngine.ts:1257–1281` 串行处理这组调用。未完成两项真实并行待办、两窗相反决定、断连时操作、文件编辑和两套引擎的全流程验收。

[并行待办模拟](../test-results/phase3-independent-20261224/pending.json) · [逐窗口和执行计数](../test-results/phase3-independent-20261224/twin-results.json) · [双窗审批之一](../test-results/phase3-independent-20261224/screens/approval-main.png) · [双窗审批之二](../test-results/phase3-independent-20261224/screens/approval-task.png)

同一轮 `twin-2` 的两个窗口可直接对照。左图是重启追问后的主窗口，右图是随后打开的任务窗口。

| 主窗口仍等待 | 任务窗口已有回复 |
|---|---|
| ![重启追问后主窗口](../test-results/phase3-independent-20261224/screens/reopened-main.png) | ![另开任务窗口读取同一会话](../test-results/phase3-independent-20261224/screens/reopened-task.png) |

### 3.4 KEY-01 和 ROUTE-01 的对照实验

- **只允许同厂商自动选择。** 同厂商一个模型、两把候选凭据。两次有效样本在首问 429 后都只发出 1 次本厂商请求，没有切换凭据，进入 `provider-recovery-exhausted`，其他厂商收到 0 次。另一早期样本超时。未进入重启续聊，不能记为续聊通过。
- **固定目标预检。** 通过 IPC 新建固定目标样本，无可用主凭据时主备均未发出请求，有冷却原因、缺重试时间。仅验证预检，没有覆盖固定目标从历史卡片恢复和草稿保留。
- **自定义一分钟冷却。** 重启后等待约 58.9 秒，未自动请求。用户再次发送时主备增量 1/0，请求上下文完整、转录有答，主窗口仍无新答。
- **凭据选择与发送前检查。** 在真实选择函数、引擎提示函数和模拟存储上，自动选第二把及手动锁定的选择断言成立。未配置、禁用且无活跃 ID 两种提示落到通用文案，冷却缺预计时间。对已经绑定 ID 的冷却、手动冷却、预算和余额四种情况，模拟存储访问计数均为 1，期望为 0。该实验没有真实凭据或网络请求，不能据此判定发生了未授权调用。

**优先核查的代码路径**　`src/main/task/frozen-routing-from-session.ts:35–55、151–157、204–209` 在续聊时处理继承的 `initialTarget`，按厂商和模型生成重试目标，无其他目标时可冻结为 `pause`。`model/session-routing.ts:256` 用 `ready` 等条件筛选，`openaiEngine.ts:324–335、547–555、1102` 路由更新后可能在进入切换逻辑前因凭据不可用而终止。结合 `providers.ts:361–423、546` 和授权配置核对每个实际决策。上面是定位线索，尚未逐步插桩证明所有分支。修复必须保留用户授权范围，先确认同厂商换凭据是否获准，禁止绕过暂停或固定策略。

[凭据与提示 23 项](../test-results/phase3-independent-20261224/key-state.json) · [服务计数、冷却和路由事件](../test-results/phase3-independent-20261224/reopen-results.json)

### 3.5 AUD-01 用户意图与最终执行

直接调用真实权限处理器，在 `execute` 和 `plan` 两种存储下各跑 7 个场景，实际回读临时审计文件，授权错误和效果账本故障由测试模拟。两种存储不代表两套模型引擎。

- 两类临时授权创建失败都能记录 `allow`、`not-authorized`、`runtime-interrupted`，合成敏感内容未进入审计。账本异常保留 `waiting_reconciliation`。
- 有审计的样本可关联 `requestId`，已知的会话和工具调用标识未随记录落盘。普通拒绝的事件和审计缺少原因类型，批量停止及撤权样本缺逐项审计，拒绝结算中看不到原因。注入写失败后没有文件，调用也没有收到失败信号。
- 无明确来源的拒绝仍会被归为 `user-denied`。原分类 20/20 中，`scripts/native-tool-denial-reason.spec.ts:36` 保留这一旧预期，需与任务书要求统一。未产生的 Run 或 Effect 不应补造标识。

检查 `src/main/native-tool-runtime.ts:139–174、199、570`、`permission/audit-log.ts:67–95` 和 `task/task-execution.ts:102`。[逐场景审计与故障注入](../test-results/phase3-independent-20261224/audit.json)

## 4. 发布校验复验

原 24 步按原预期通过。再用临时文本样本、受限模拟验签、两个同步写入进程和定向写入故障补测 25 步，其中 10 步符合预期、15 步不符。只评价校验与记录行为。实物签名按第 2 节单独判断。

| 需求 | 观察 | 风险 |
|---|---|---|
| REL-01 数据结构 | 空摘要、空渠道、错误字段类型均被校验和登记接受。非法摘要在校验时被拒绝，追加时仍获准。空值字段的对照能被拒绝 | 登记和检查对同一条记录可给出不同结论 |
| REL-01 构建身份 | 同身份更名换内容被阻止，跨版本与跨渠道对照正常。不同架构、不同平台两个合法样本误判冲突 | 未完整使用渠道、平台、架构、版本和产物类型 |
| REL-01 写入完整性 | 两个临时写者在同一旧状态完成读取，均退出 0，最终只有一个渠道。注入部分写入失败后退出 1，原文件字节已改变 | 可能丢失历史，失败不能保证保留原记录 |
| REL-02 目标选择 | 显式指定缺失的主程序、仅有其他版本、显式指定其他版本、同一文件同时充任两份这四项均应退出 1，实际均退出 0 | 不能证明通过验签的两份文件恰是本次构建目标 |

入口为 `scripts/lib/update-manifest-common.mjs:80`、`write-build-log.mjs:83–98`、`validate-build-uniqueness.mjs:81`、`validate-windows-signing.mjs:85–139`。[扩展逐项预期、退出码与完整性](../test-results/phase3-independent-20261224/gates.json)

## 5. QA-01 与 QA-02 的真实回归范围

### 5.1 主命令与分组

在配齐项目输入、Windows 标准用户目录及本地依赖的隔离副本，原 `npm test` 退出 1。`package.json` 的串联命令有 67 组，只进入首组 `test:baseline`。`scripts/baseline-report.mjs` 调用 `npm` 发生 `spawnSync npm ENOENT`，内部类型检查没有启动，构建也没有运行。为保留覆盖面，用原 `npm run` 脚本逐项独立启动其余 66 组，**54 组退出 0，12 组退出 1**。组内 `&&` 仍会短路。以下为全部 12 组，诊断对照均在临时副本，不替换原退出码。

| 未通过的原组 | 失败位置与分类 | 额外对照和剩余条件 |
|---|---|---|
| `test:fixture:runtime` | 直接启动 `.bin/tsx` 报 ENOENT | 子进程改用 `node --import tsx` 的诊断副本通过 |
| `test:context-pack:required` | 契约和持久化已过，Electron 步骤 `npx.cmd EINVAL` | 直接启动本地 Electron 仍在写入阶段退出 2147483651。重启读回没有验证 |
| `test:provider-quick-setup-ui:required` | 截图写入固定开发机路径，ENOENT，0/8 | 输出改为隔离目录，8/8 |
| `test:provider-runtime:required` | 已有构建输出，包装脚本第 12 行仍报 `npx.cmd EINVAL` | 本地 Electron 直接运行原子脚本 9/9，覆盖发现和错误归因，范围不含重启续聊 |
| `test:task-execution-authority:required` | 10/11。第 93 行建立符号链接时 EPERM，第 94–95 行未执行，后四个子命令未由该组运行 | 目录联接对照 11/11，不能代替符号链接。另跑 marker 和 private-marker 因 tsx 启动失败，适配启动后 5/5 与 3/3。IPC 3/3。独立 purge 清单期望 2、实得 1 |
| `test:browser-research-source:required` | 依赖目录符号链接 EPERM | 补齐标准目录并改用目录联接的诊断副本 17/17 |
| `test:office-local-revision:required` | 前置 8 项已过，生命周期脚本第 118 行以正斜杠拼接 Windows 路径，单独复跑仍失败 | 适配路径分隔符后生命周期 7/7 |
| `test:preparation-portability:required` | 第 91 行符号链接 EPERM，后续 Office 子命令未执行 | 联接对照 7/7，原 Office 子命令另跑 7/7 |
| `test:submission-receipt-portability:required` | 原导出第 59 行报 `unsafe portable path` | 已用文档和图片路径复现，见下节 |
| `test:session-input:required` | 输入 13/13 已过，回执清理第 74 行符号链接 EPERM | 清理的目录联接对照 7/7 |
| `test:studio-result-file-changes:required` | 子进程启动 `.bin/tsx` 报 ENOENT | 适配启动后出现 9 项通过，随后创建文件符号链接 EPERM，剩余断言未验 |
| `test:packaged-task-loopback:required` | 脚本第 242 行假定单厂商也默认 `global`，实为 `provider` | 同一预览显式传入产物复现 4/5，仅有模型发现 GET。修正隔离脚本的前提后补测三轮 |

[主命令与实际启动组](../test-results/phase3-independent-20261224/confirmed-main.json) · [66 组逐项退出码](../test-results/phase3-independent-20261224/confirmed-groups.json) · [诊断对照一](../test-results/phase3-independent-20261224/diagnostics.json) · [诊断对照二](../test-results/phase3-independent-20261224/controls.json) · [上下文子进程](../test-results/phase3-independent-20261224/context-control.json) · [Office 生命周期单跑](../test-results/phase3-independent-20261224/office-tail.json)

### 5.2 真实数据路径与桌面功能

- **Windows 数据导出和清理清单。** `src/main/data-lifecycle/submission-receipt-portability.ts:174、348` 将 Windows 本地相对路径交给便携路径规则，带附件的合成回执导出失败。文档和图片的路径转换也失败。`preparation-data-files.ts:85` 以正斜杠拆分文件名，Windows 临时文件在授权清单里漏计。扩展 6 项中 2 项符合、4 项不符。没有使用用户数据，不能推断已经发生数据丢失。整改应修正本地路径生成，保留外来路径严格校验。
- **预览桌面。** 原点击 11/11，首问切备 6/6。任务原脚本到单厂商范围检查即停止。在临时对照脚本中等待保存按钮可用、按单厂商断言 `provider`，并增加文件核对。三个独立用户目录均各发 2 次生成请求、仅生成 1 份 8,671 字节 DOCX，压缩包完整性、正文与应用预览均通过。尚未覆盖应用重启后重新打开成果和原计划的完整配置矩阵。
- **桌面布局影响继续对话。** 1320 × 860 内容区打开结果栏后，发送按钮顶端为 y=1174，首屏不可见。600 × 520 中间列只剩 92 像素。临时收缩两层容器可以恢复宽窗输入区，无法解决窄窗横向挤压。须单独验收滚动和分栏。这一问题与重启后没有事件分发分别成立。详见[实测尺寸](../test-results/phase3-independent-20261224/layout/measurements.json)和[隔离高度对照](../test-results/phase3-independent-20261224/layout/height-control.json)。

[Windows 路径样本](../test-results/phase3-independent-20261224/windows-paths.json) · [原桌面脚本](../test-results/phase3-independent-20261224/desktop.json) · [DOCX 三轮对照](../test-results/phase3-independent-20261224/office-results.json)

### 5.3 单独通过的检查

应用主进程、渲染端和拒绝分类测试严格类型检查均退出 0。分类 20/20，恢复守卫 5/5，欢迎页 10/10，流式预览 19/19，厂商能力 7/7、身份 8 项、集成 5/5，恢复契约 3/3，原生恢复路由 6/6，准备权限 9/9、生命周期 7/7，外部效果恢复 7/7。发布工作流静态契约 265/265，构建唯一性、更新清单与升级保留的原静态检查退出 0。静态保留检查没有实际安装或迁移数据。

[命令、结果与退出码](../test-results/phase3-independent-20261224/retest.json) · [原包装脚本与 Electron 对照](../test-results/phase3-independent-20261224/runtime.json) · [计数和未执行断言补充](../test-results/phase3-independent-20261224/runtime-details.json)

## 6. 重新评审的条件

先完成健康线路下的原会话、旧消息、实时终态、两窗审批与磁盘执行计数，再验 429 续聊。构建登记、验签目标和 Windows 数据路径可分别整改。所有修复汇入同一候选后，复跑原命令及扩展样本，解决符号链接等未执行项，在获授权的隔离环境完成安装、升级、失败恢复、数据保留及两份实物验签。每个需求附同一构建身份和证据。

在满足上述条件前维持 **No-Go**。通过后由发布负责人依据完整材料重新决定是否放行。版本选择、签名、安装升级和对外分发均不在此次独立复验授权内。
