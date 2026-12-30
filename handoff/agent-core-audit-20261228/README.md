# EastGenesis 任务执行链路复验

2026 年 12 月 28 日 · Windows 工作区 0.1.9 · 内部验收

**结论为暂缓发布。** 首页提交的任务策略、两窗计划入口、压缩后的首次追问均有可复现问题。容量估算与已声明的窗口也可能不一致。上一版桌面待办漏列了这些验收项。

[打开合并看板](index.html) · [下载 43 项待办](backlog.csv) · [测试明细](checks.csv) · [原排期](../../docs/EastGenesis-桌面与发布待办总表-20261228.md) · [原发布裁决](../../docs/EastGenesis-Phase3-独立复验与发布裁决-20261224.md)

## 先处理四件事

| 本次建议 P0 | 实测结果 | 修复后的通过条件 |
|---|---|---|
| MODE-01 默认任务权限 | 首页选查看、规划或执行，分别点击和按回车，6 次全传 `execute`，其中 4 次与设置不符。 | 两种窗口、三档设置、两种提交方式逐一检查。传参不能提高用户指定权限，业务线限制和工具授权继续生效。 |
| PLAN-01 计划确认 | 主窗和独立窗分别载入待批、已批计划，主动请求查看后 4 个场景均无计划区及对应的批准或撤销操作。 | 当前会话按需出现一个计划入口，支持查看版本、编辑、批准和撤销。两窗核对同一版本，旧决定失效。 |
| PACK-01 压缩后恢复 | 三组样本的磁盘摘要均在。同进程追问 3/3 携带摘要和最初目标标记，重启后的首个请求 0/3 携带，最新追问 3/3 都在。 | 对照重启前后发往模型的内容。保留有效摘要、目标、最近对话与边界后增量，不重复追问或已完成的操作。 |
| CTX-01 上下文容量 | 模型配置 32,768，估算用量 30,000。压缩模块按默认 60,000 算为 50%，按声明应为 91.55%，已超过压缩阈值。 | 同一模型使用一致的有效窗口，明确输出与工具预留规则。换模型及切备用时重新计算。 |

建议先改默认权限和双窗计划入口，同时把 GOAL-01 的修订跳转接到同一入口。压缩恢复与原 SES-01 一起验收，分别核对窗口显示与交给模型的请求。四项为本次风险排序，12 月 24 日原有的五项发布阻断仍保留。合并表共 43 项，本期 35 项，后续及提案 8 项。新增 12 项包括缺陷、覆盖缺口和测试修复，按验收目标计数，部分共用同一处修复。

## 目标和计划卡在哪里

进入「更多 → 执行记录 → 持续推进目标」，项目、目标、任务已绑定时可以编辑。实点两个产品窗口的编辑、保存和「重新生成并核对计划」。模拟接口返回目标 v2，界面状态为 v2 计划待批准，均发出一次导航。编辑区随后关闭，执行记录仍在，计划和批准按钮均未显示。相同样本在单独挂载的 Studio 对照中显示计划及批准操作。对照仅用于定位。

| 场景 | 保存目标 | 重新生成计划 | 计划区 / 批准按钮 |
|---|---|---|---|
| 主窗 | [保存回执](goal/attempt2/main-edit-goal-saved.png) | [核对页面](goal/attempt2/main-edit-goal-replan.png) | 0 / 0 |
| 独立窗 | [保存回执](goal/attempt2/task-edit-goal-saved.png) | [核对页面](goal/attempt2/task-edit-goal-replan.png) | 0 / 0 |
| 单独挂载组件 | [保存回执](goal/attempt2/comparison-edit-goal-saved.png) | [核对页面](goal/attempt2/comparison-edit-goal-replan.png) | 1 / 1 |

- [目标修订记录](goal/attempt2/report.json)与[预置计划及首页提交记录](plan/attempt1/report.json)来自实际 React 组件和模拟 IPC。没有批准、派发、调用外部模型或变更真实数据。单次传参异常不能证明工具实际越权。
- [默认任务权限](../../src/renderer/src/components/settings/DesktopPreferences.tsx)第 82–88 行给出三种选择。[首页](../../src/renderer/src/components/WelcomeView.tsx)第 433、509 行指定执行。[主进程](../../src/main/personal-task/personal-task-execution.ts)第 22 行优先读取输入，另有业务线与强制规划检查。
- [主窗](../../src/renderer/src/components/AppListView.tsx)第 107 行和[独立窗](../../src/renderer/src/TaskWindowApp.tsx)第 112 行使用 assistant 模式。[对话区](../../src/renderer/src/components/ChatView.tsx)第 374、448 行在此模式隐藏计划工作台和目标条。[目标修订](../../src/renderer/src/components/workbench/GoalObjectiveRevision.tsx)第 54–62 行发出导航，监听在未挂载的[计划组件](../../src/renderer/src/components/experience/TaskPlanWorkbench.tsx)第 67–68 行。
- [持续目标](../../src/renderer/src/components/workbench/GoalContinuationPanel.tsx)仍有编辑、开启、暂停和退出路径。[持续推进策略](../../src/main/routines/goal-continuation-policy.ts)要求先确认计划再执行。建议只在有待批准计划或用户主动查看时展开计划详情，平时用一行状态保留入口。GOAL-02 还要复验真实双窗、预算、暂停、无回执与退出重启。

## 压缩和上下文还缺什么

**读回与实际使用分两步验。** [Electron 独立诊断](diagnostics/electron-readback.json)读回了含摘要的 13 条历史。另用实际 Chat Completions 引擎、转录及独立 Node 进程，模拟摘要并在网络前截取首次请求。[逐组结果](restart/result.json)覆盖压缩后立即重启、正常回复后重启、再多一轮后重启。只对该路径与样本下结论，未观察到磁盘摘要被删除。

[引擎](../../src/main/openaiEngine.ts)第 224–248 行在特定边界使用摘要包，追加普通回复后可能退回全文重建。第 692–696、1169–1184 行在缺少响应链并启用回放时，首次请求又可能以回放文本覆盖历史。首个样本在构造时还有摘要，组装首问时已无摘要。建议把重启后的模型输入加入回归断言。

| 编号 | 现象及限制 | 必验场景 |
|---|---|---|
| PACK-02 | [摘要输入](compression/result.json)每条最多取前 2,000 字符，合并最多 40,000。首条尾部和旧段靠后的两处标记都未进入摘要输入。 | 长目标、禁令、未办事项在首中尾分布，跨多轮压缩后按有效版本核对。授权以真实记录为准。 |
| PACK-03 | [8,000 窗口模拟](compression/result.json)在无切点、摘要失败、保留内容过大时仍组装出估算 9,003、12,136、13,348 token 的请求。后续仍有校验。 | 超限时可恢复草稿、说明原因，核对真实请求次数。另测 Responses 和 Anthropic 路径。 |
| CTX-01 | [容量样本](context/captured/capacity.json)按模型名称推断的窗口和配置可能不同。[压缩模块](../../src/main/agent/context-compressor.ts)按字符粗估，80% 预警、90% 压缩。[预检](../../src/main/model/native-request-cost.ts)使用序列化字节数加输出上限。 | 分别验证临界点、中文、工具、附件和输出预算。比例为模块计算，状态栏只显示估算 token。 |
| CTX-02 | [离线预览记录](context/captured/results.json)静置 1.266 秒多 6 次预览。加受限资料 71 毫秒时按钮仍可用，259 毫秒时[已禁用](context/captured/settled.png)。两个采样点不代表固定延迟。 | 变更立即废弃旧结果，核对中及乱序不能误用旧许可。未点发送，未证明数据已外发。 |
| CTX-03 | [外发预览](../../src/main/project-workspace/outbound-context-policy.ts)标为部分范围，主进程在发送前另有复核。历史、记忆、交接内容与实际请求之间尚缺逐项比对。 | 在同一入口区分用量与外发清单，显示限制和接收方。切换模型、主备及跨会话时复核。 |
| CTX-04 | [隔离扫描](context/captured/residual.json)在合成压缩包仍存在且可读时计数为 0。 | 补会话归属和清理清单。未做实际删除，不能推断真实清理后有残留。 |

本次未定位到用户主动压缩入口。是否增加该操作可单独决定。自动压缩正确性和状态可见性可先独立验收。

## 通过了什么，哪些测试不能用

[逐条命令、退出码及日志](checks.json) · [可编辑测试表](checks.csv) · [输入摘要](inputs.json)

- 核心 21 条命令有 15 条通过，6 条未过。通过范围包括[计划确认 15/15](logs/npm_test_plan-confirmation_required.txt)、[计划表单 6/6](logs/npm_test_task-plan-form-roundtrip_required.txt)、[持续目标 7 项](logs/tsx_goal-continuation-required.txt)、[目标修订 5 项](logs/tsx_session-goal-revision-required.txt)、[模型交接 8 项](logs/session-model-handoff-required.txt)与[请求预算 11/11](logs/npm_test_canonical-request-budget_required.txt)。
- 另跑关联命令 7 条均通过，覆盖已完成工具交接、交付要求修订、计划分工、模型切换、分层记忆迁移、记忆管理及保留策略。部分使用隔离 Electron 和模拟接口。两个批次合计 22/28。没有重跑默认整套测试，不能与旧回归清单相加。
- GOAL-001 的报告没有完成界面检查。[目标契约](logs/npm_test_goal-contract_required.txt)在等待 Electron 渲染页时超时，旧 Studio 选择器也需迁移。本轮无法确定超时根因。[目标录入](logs/npm_test_goal-intake_required.txt)引用缺失的 WorkInbox.tsx。短路后 3 条独立补跑中，[旧提交模块缺失](logs/tsx_project-goal-submission-required.txt)，准备 15/15、启动 11/11 通过。
- [计划确认界面](logs/npm_test_plan-confirmation_ui_required.txt)和[任务编译界面](logs/npm_test_mission-compile_ui_required.txt)均因旧参数 `--fixture` 未进入界面。[上下文包](logs/npm_test_context-pack_required.txt)前两步成功，Electron 包装命令报 `spawnSync npx.cmd EINVAL`。[外发策略](logs/outbound-context-policy-required.txt)未加载当前 Node ABI 对应的原生依赖。
- 在隔离副本改为直启本地 Electron 的两种方式均通过读回，外置依赖后[策略检查 21 项通过](logs/diagnostic-outbound.txt)。三项仅用于定位，保留原命令失败结论。CORE-QA 要修复原入口并保留真实业务断言。

## 复核证据

从项目根目录执行下列命令可核对本次存档、来源和截图。第二条会使用本地 Chrome 检查看板。前两条只校验证据，末四条用于独立重现，输出保存在新目录或标准输出。界面探针记录实际命中情况，须读 JSON 的 checks 和 cases 判断各项结果。

```powershell
$review = 'test-results/agent-core-audit-20261228'
node "$review/verify.cjs"
node "$review/check-board.cjs"
node "$review/plan/review.cjs" . ("rerun-" + [guid]::NewGuid())
node "$review/goal/review.cjs" . ("rerun-" + [guid]::NewGuid())
node "$review/restart/compression-controls.cjs"
node "$review/compression/check.cjs"
```

[预览探针](context/check.cjs)、[容量计算](context/capacity.cjs)和[扫描样本](context/residual.cjs)可各自从项目根运行。原命令的[诊断改写脚本](diagnostics/create-in-isolated-copy.cjs)仅供在独立副本中复查，不应在产品目录执行。本轮只补审查材料和待办，未改产品代码，未做真实模型调用、真实审批、安装、升级或分发。
