# KEY-01、ROUTE-01 和桌面首问复验

2026 年 12 月 28 日，Windows 本机隔离验证。结论是**本组源码样本通过，安装包与真实厂商仍待验证**。见 [汇总及构建摘要](verified-summary.json)、[首页权限与连接状态](../defaultmode/README.md)、[原验收条件](../../../docs/EastGenesis-Phase3-下一步整改与验收任务书-20261224.md) 和 [完整需求](../../../docs/EastGenesis-Phase3-完整目标需求与实施计划-20261224.md)。

## 复现与修正

| 原始现象 | 处理和证据 |
|---|---|
| [凭据状态原 23 项](before-key-state.json) 仅 16 项符合预期 | 保留配置状态和旧字段，增加凭据能否用于当前请求、稳定原因与可重试时间。设置、首页及引擎按可用性判断。选择、签发与实际使用前重查连接身份、资格、期限、授权及手动选择。[原 11 项选择器和 6 项视图](final-phase2-key-review.json) 及 [原 23 项状态](final-phase3-key-state.json) 全过。 |
| [跨厂商切换成功后重启](before/click.json)，界面决策仍指向 A，追问无请求 | 保留最初决策记录，活动模型显示实际成功目标。仅对同任务、同会话、已完成且有明确拒绝与成功记录的运行，在原策略和当前策略都允许时继续。核对连接身份、剩余次数、外发范围、模型能力、预算和未结算效果。 |
| [限同厂商、单模型且有两把可选凭据](before/single.json) 时首问遇 429 停止 | 新建的旧版自动策略将合格的同模型备选凭据计入允许重试。固定目标、手动选择、显式暂停及原授权边界继续生效。 |
| [首启设置首次复验](attempt1-packaged-task-loopback.json) 保存后改变用户选择的调度范围 | 保存前后保留明确的调度范围，修复首页范围投影。原断言在 [复验](verified-packaged-task-loopback.json) 中通过。 |
| [受阻后再次提交](probe/fixed.json) 时原冷却原因被覆盖 | 保留阻止发送的判断，在界面显示实际可重试时间，保留草稿及恢复中心入口。 |

[凭据用例 20/20](final-eligibility.json) 覆盖手动指定项禁用或消失、授权撤回、签发后预算或余额变化、存储锁定和恢复、7 分钟自定义冷却、免鉴权及已授权账户。[续问规则 27/27](final-continuation.json) 覆盖错误任务或会话、缺少实际拒绝记录、备用连接变更、关闭切换、图片、长历史、外发限制、待审批和工具效果未知。两组以合成数据和进程内测试存储驱动项目代码。长历史、图片、撤权和未知效果在这组验证，未通过外部厂商实发。

## 完整退出再启动

每例使用新建的临时配置和两台本地 HTTP 模拟服务。首问调用应用的个人任务接口，完全退出后从活动卡片回到原任务，在主窗或任务窗操作追问。A、B 表示两个服务，A1、A2、B1 只表示匿名凭据序号。表内只列模型请求，顺序对应服务收到的请求和 HTTP 响应码。

| 场景和逐条记录 | 首问 | 重启后追问 |
|---|---|---|
| [健康对照](verified/healthy.json) | A1 200 | A1 200 |
| [允许跨厂商，鼠标](verified/click.json) | A1 429 → B1 200 | B1 200 |
| [允许跨厂商，回车](verified/enter.json) | A1 429 → B1 200 | B1 200 |
| [仅当前厂商，一个模型](verified/single.json) | A1 429 → A2 200 | A2 200 |
| [仅当前厂商，多个模型](verified/multiple.json) | A1 429 → A2 200 | A2 200 |
| [手动指定凭据](verified/manual.json) | A1 429 | 0 次 |
| [固定目标](verified/fixed.json) | A1 429 | 0 次 |
| [主备均受阻](verified/unavailable.json) | A1 429 → B1 429 | 0 次 |
| [等待冷却到期](verified/expires.json) | A1 429 → B1 200 | 等待期 0 次，用户发送后 A1 200 |

- 9 例均保留原任务，18 个进程的退出码均为 0。成功续问的 6 例各新增 1 次请求，旧问答标识顺序正确，追问标识只出现 1 次。新问答在主窗和任务窗均可见，窗口事件序列相同，最后活动目标与当前决策一致。
- 受阻的 3 例均保留草稿，没有追加消息或跨越原授权范围，用户可看到重试时间和恢复操作。
- 到期样本采用 1 分钟配置，重启后实测剩余 55.684 秒，等到到期后由用户触发重新选择。其他限流样本采用 7 分钟配置。此处回到 A1 是该样本的选择结果。
- [路由脚本](../../../scripts/session-route-loopback-required.cjs) 仅在进程内核对合成的消息标记及凭据，输出匿名序号、顺序、计数、状态和会话摘要。首次配置、模型能力和价格在测试中预设，回环请求使用 Chat Completions 协议。

## 首启设置、发送与成果交付

- [首问生成文档 5/5](verified-packaged-task-loopback.json)。空配置首启后，用界面发现和保存模型，首页发送，再检查 Office 工具、成果面板和应用内预览。模拟服务收到一次模型查询和两次对话请求，核对了工具调用标识。本次临时配置允许执行，未触发人工审批。[本次合成 DOCX](eastgenesis-office-loopback-806c6b1625b8dbdb.docx) 共 8,671 字节，已检查文件头、ZIP 校验及正文标记，散列记录见汇总。
- [主备切换 6/6](verified-packaged-failover-loopback.json)。首启配置主连接，设置页增加备用并绑定，显式选择跨厂商。两端各收到一次模型查询及一次对话请求。主端 429 后备端 200，原消息标记和会话最终目标一致。
- 两项均使用源码构建、隐藏的 Electron 窗口、界面命中测试及鼠标事件。模型由本机模拟服务提供。检查范围不包括外部 Word 排版、真实云账号、设备安全存储、付费调用、安装升级或人工体验验收。

## 其他检查与版本范围

- [两个 TypeScript 工程](verified-typecheck.log) 和 [Electron 生产模式构建](verified-build.log) 通过。日志保留 npm 镜像配置、模块静态与动态引入、较大分块提示。
- [会话恢复 6/6](final-session-routing-recovery-required.mjs.log)、[例行任务选路 7/7](final-routine-executor-selection-required.mjs.log)、[切换模型 14/14](final-session-model-change-required.mjs.log)、[首页调度范围 19/19](welcome-scope.log) 通过。
- [原生恢复契约 6/6](verified-native-recovery-route-contract.json)、[运行时恢复契约 3/3](verified-recovery-runtime-contract.json) 通过。[厂商集成契约 5/5](verified-provider-integration-harness.json) 的真实厂商分支未启用，原报告状态为 `contract_passed_real_provider_blocked`。
- 9 例使用同一份主进程构建，SHA-256 为 `8170a59b3c54b956e2805dcd599ad1234569a69b79566d06e4831453a484c694`。本轮检验后共享工作区的 `sessionManager.ts` 另有检查点恢复队列修改。此报告对应 [汇总中记录的源文件和构建](verified-summary.json)，后续整合应对照新构建记录。

## 可复跑命令

在已安装项目依赖的隔离副本根目录执行。使用新的目录保留本轮结果，两个桌面脚本的 `--source` 参数指向该副本的生产模式构建。首轮构建和真实等待冷却会占用一定时间。

```powershell
$evidence = Join-Path $PWD.Path ('test-results/route-repeat-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Path $evidence
npm run typecheck
node_modules/.bin/electron-vite.cmd build
node test-results/agent-core-repair-20261228/routing/phase2-key-review.cjs
node test-results/phase3-independent-20261224/repro/project/key-state.cjs
node --import tsx scripts/provider-credential-eligibility-required.cjs "$evidence/eligibility.json"
node --import tsx scripts/frozen-continuation-eligibility-required.cjs "$evidence/continuation.json"
node scripts/session-route-loopback-required.cjs all "$evidence/routes"
npm run test:packaged-task-loopback:required -- --source
npm run test:packaged-failover-loopback:required -- --source
node scripts/session-routing-recovery-required.mjs
node scripts/routine-executor-selection-required.mjs
node scripts/session-model-change-required.mjs
node_modules/.bin/tsx.cmd scripts/welcome-scope.spec.ts
node --import tsx scripts/native-recovery-route-contract-required.ts
node --import tsx scripts/recovery-runtime-contract-required.ts
node --import tsx scripts/provider-integration-harness-required.ts
```

首页、权限及业务线的复跑命令见 [MODE-01](../defaultmode/README.md)。
