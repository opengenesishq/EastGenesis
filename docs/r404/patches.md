# R403 补丁清点与 R404 处置

按[原始清单](../../handoff/PATCHES.md)顺序逐份核对 SHA-256。全部以交接提交 35bf3d6 为准，保留接手时的分类，单列[本轮研发](README.md)中的处理。

共 39 份，基线已合入 14 份，待合入评估 12 份，淘汰 13 份。在独立 Git 索引中，20 份可直接应用，8 份可反向撤销，11 份两个方向都不匹配。已验证先施加 grant1 后 seed1 可用。

正向与反向各自使用原始索引执行 git apply --cached --check。能应用只说明上下文匹配，不能证明行为正确。已演进的历史改动按源码、调用点和复验记录归类。淘汰项全部保留。

## 12 份待评估补丁的后续处理

采用并调整 8 份，另行实现 3 份，仅测试 1 份。处理指方案和测试的去向，不能据此重复应用整份补丁。其余已合入项沿用基线，淘汰项保持停用。所有实机、模型与真人限制见各专项记录。

| 原序号 | 本轮处理 | 实施与限制 |
| ---: | --- | --- |
| 6 | [另行实现](coding.md) | 分列写入、读回和测试。不叠加两个实验分支。 |
| 7 | [另行实现](coding.md) | 用完整文件版本、语法树和当前函数形参检查。语义还需独立验证。 |
| 8 | [采用并调整](context.md) | 整轮计入容量，保留修订原文。历史逻辑探针不替代盲题。 |
| 14 | [采用并调整](desktop.md) | 保留 120 秒截止，在排队和绑定时重新核对。 |
| 16 | [采用并调整](workspace-lock.md) | 仅在独占打开阶段有限重试，回调不重放。 |
| 17 | [采用并调整](desktop.md) | 准备与等待重叠。保留失焦取消和首读失败记录。 |
| 18 | [采用并调整](desktop.md) | 基于预览期限处理旧选择、失焦和单步草稿。 |
| 24 | [采用并调整](capacity.md) | 轮换与补位使用既有 3/6/2 限额。 |
| 26 | [采用并调整](charges.md) | 仅从确认的预算错误定位原任务，点击时重新核对归属。 |
| 31 | [仅测试](desktop.md) | 独立运行原轮换窗口探针，保留 100 项键盘主用例。 |
| 35 | [采用并调整](knowledge.md) | 同名标题在当前答复内区分，不展示内部键。 |
| 37 | [另行实现](knowledge.md) | 保留原评分器，另做片段验证、拒答和来源隔离。 |

## 交接版原始分类

| 序号 | 原件 | R403 处理 | 正向 | 反向 | 判断依据与限制 |
| ---: | --- | --- | --- | --- | --- |
| 1 | [context-fidelity-20261229/proposal/context-source-quotes.patch](../../handoff/context-fidelity-20261229/proposal/context-source-quotes.patch) | 淘汰 | 否 | 否 | 早期口语摘要提案已偏离现有原句选择器。保留案例，按第 8 项复验。 |
| 2 | [desktop-button-repair-20261228/changes.patch](../../handoff/desktop-button-repair-20261228/changes.patch) | 已合入 | 否 | 否 | 控件修复已演进。按钮门禁与图标体系仍在，后续修改了样式和测试启动参数。 |
| 3 | [desktop-controls-unified-20261228/changes.patch](../../handoff/desktop-controls-unified-20261228/changes.patch) | 已合入 | 否 | 否 | 统一控件主体已在命令面板、侧栏与恢复预览等处使用，旧差异会覆盖后续修改。 |
| 4 | [desktop-conversation-20261228/changes.patch](../../handoff/desktop-conversation-20261228/changes.patch) | 已合入 | 否 | 否 | 长消息阅读位置、表格及输入框布局已演进。不可用早期整包回退新入口。 |
| 5 | [canvas-transfer/experiments/clarity.patch](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/clarity.patch) | 淘汰 | 可 | 否 | 早期多文件回执展示，后续方案已重写相同文件。 |
| 6 | [canvas-transfer/experiments/clarity02.patch](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/clarity02.patch) | 待合入 | 可 | 否 | 第二版回执说明。单独审查文件顺序、验证和撤销的文案，避免与 focus01 叠加。 |
| 7 | [canvas-transfer/experiments/focus01.patch](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/focus01.patch) | 待合入 | 可 | 否 | 按文件提取已核对的返回式。仍需检验分页、作用域和跨文件语义，不能当作任务正确。 |
| 8 | [context-review/pack-02-evidence/guard.patch](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/guard.patch) | 待合入 | 可 | 否 | B1 原句与意图保护。独立实模 3/4，仍有摘要矛盾、截断和工具与尾部争用。 |
| 9 | [context-review/pack-02-proposal/guard.patch](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-proposal/guard.patch) | 淘汰 | 否 | 否 | 早期 PACK-02 规则，不能直接应用。由 B1 的完整差异替代。 |
| 10 | [context-review/r402-proposal/status-correction.patch](../../handoff/eastgenesis-r4-20261230/context-review/r402-proposal/status-correction.patch) | 已合入 | 否 | 否 | 编号状态原句纠正已进入上下文、格式和显示链路。后续修改了相邻逻辑。 |
| 11 | [context-review/r403-proposal/objective-name.patch](../../handoff/eastgenesis-r4-20261230/context-review/r403-proposal/objective-name.patch) | 已合入 | 否 | 否 | 已确认目标名引用存在，调用点已演进。不能扩大到多目标或无原句的回复。 |
| 12 | [context-review/summary-proposal/summary-projection.patch](../../handoff/eastgenesis-r4-20261230/context-review/summary-proposal/summary-projection.patch) | 淘汰 | 否 | 否 | 摘要投影早期方案已由 S3 替代，禁止覆盖 S3 的边界。 |
| 13 | [context-review/summary-s3/summary-projection.patch](../../handoff/eastgenesis-r4-20261230/context-review/summary-s3/summary-projection.patch) | 已合入 | 否 | 可 | S3 摘要指令投影及确认状态已在基线。自由摘要仍有反例。 |
| 14 | [desktop/preview-lifetime/grant1.patch](../../handoff/eastgenesis-r4-20261230/desktop/preview-lifetime/grant1.patch) | 待合入 | 可 | 否 | 预览生命周期第一层修复。还须复核自动续期、队列、失焦、异步回执和单步权限。 |
| 15 | [desktop/r403/lock-v1/proposal.patch](../../handoff/eastgenesis-r4-20261230/desktop/r403/lock-v1/proposal.patch) | 淘汰 | 可 | 否 | 锁重试初版由 v2 替代。须区分独占创建、持有锁后的写入及回调。 |
| 16 | [desktop/r403/lock-v2/proposal.patch](../../handoff/eastgenesis-r4-20261230/desktop/r403/lock-v2/proposal.patch) | 待合入 | 可 | 否 | Windows 独占创建瞬态拒绝，最多重试两次。R404 已采用，见写锁记录。 |
| 17 | [desktop/r403/warm1/proposal.patch](../../handoff/eastgenesis-r4-20261230/desktop/r403/warm1/proposal.patch) | 待合入 | 可 | 否 | 第三次读取的进程准备与等待重叠。不得放宽失焦取消，真实因果未证实。 |
| 18 | [desktop/seed1/proposal.patch](../../handoff/eastgenesis-r4-20261230/desktop/seed1/proposal.patch) | 待合入 | 否 | 否 | 依赖第 14 项。保留手写草稿、清理旧目标，需要面板和主进程一起复核。 |
| 19 | [edit-lab/scope1.patch](../../handoff/eastgenesis-r4-20261230/edit-lab/scope1.patch) | 淘汰 | 可 | 否 | scope1 对画布 78/134 没有改善。保留反例，不叠加到后续实验。 |
| 20 | [parallel/bench/hot3.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/hot3.patch) | 已合入 | 否 | 可 | hot3 的同步就绪快照与优先唤醒已在基线。 |
| 21 | [parallel/bench/rotate1.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/rotate1.patch) | 淘汰 | 可 | 否 | 首轮轮换实验在 6 场中把第 10 位推迟到第 11 位。 |
| 22 | [parallel/bench/rotate2.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/rotate2.patch) | 淘汰 | 可 | 否 | 第二版仍可能受两个慢任务拖延。 |
| 23 | [parallel/bench/rotate3.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/rotate3.patch) | 淘汰 | 可 | 否 | 第三版在三个慢任务下最长等 20 次完成。第 24 项替代该策略。 |
| 24 | [parallel/bench/rotate4.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/rotate4.patch) | 待合入 | 可 | 否 | 按实际补位时的子任务变化轮换。R404 已采用并复测 96 场与 21 轮负载。 |
| 25 | [parallel/bench/turn2.patch](../../handoff/eastgenesis-r4-20261230/parallel/bench/turn2.patch) | 淘汰 | 否 | 否 | turn2 的基本轮候已被 hot3 吸收，原实现的重复扫描不再回引。 |
| 26 | [parallel-budget/draft-recovery/navigation/navigation.patch](../../handoff/eastgenesis-r4-20261230/parallel-budget/draft-recovery/navigation/navigation.patch) | 待合入 | 可 | 否 | 按明确预算错误提示，定位待核费用原任务。须验证会话隔离、失败留稿和切换归因。 |
| 27 | [parallel-budget/draft-recovery/pending-review.patch](../../handoff/eastgenesis-r4-20261230/parallel-budget/draft-recovery/pending-review.patch) | 淘汰 | 可 | 否 | 会把空模型和已删除连接误报为待核费用。与第 26 项互斥。 |
| 28 | [ui-probes/controls-dev/focus.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/controls-dev/focus.patch) | 已合入 | 否 | 可 | 桌面返回时的焦点恢复已经存在。 |
| 29 | [ui-probes/controls-dev/limits.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/controls-dev/limits.patch) | 已合入 | 否 | 可 | 已收紧旧控件登记上限。 |
| 30 | [ui-probes/controls-dev/probe.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/controls-dev/probe.patch) | 已合入 | 否 | 可 | 键盘导航回归已纳入原脚本。 |
| 31 | [ui-probes/controls-dev/rotate.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/controls-dev/rotate.patch) | 待合入 | 可 | 否 | 仅供测试。轮换窗口标识的对照夹具不能替换标准键盘场景。 |
| 32 | [ui-probes/knowledge/citations.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/citations.patch) | 已合入 | 否 | 可 | 会话的有序片段引用、检索和显示已接入。 |
| 33 | [ui-probes/knowledge/dev/integration/connectors.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/dev/integration/connectors.patch) | 已合入 | 否 | 可 | 项目连接器内容与缓存检索已接入。 |
| 34 | [ui-probes/knowledge/dev/titles/same-title-v2.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v2.patch) | 淘汰 | 可 | 否 | 规范化标题后仍直接显示文档键，有隐私和窄屏风险。 |
| 35 | [ui-probes/knowledge/dev/titles/same-title-v3.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v3.patch) | 待合入 | 可 | 否 | 答复内编号区分同名文档。须核对旧答复、组合字符、同文多段及不泄露内部标识。 |
| 36 | [ui-probes/knowledge/dev/titles/same-title.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title.patch) | 淘汰 | 可 | 否 | 直接附加文档键。空白、组合字符与空标题有 6/20 边界反例。 |
| 37 | [ui-probes/knowledge/evidence-lab/coverage-v1.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/evidence-lab/coverage-v1.patch) | 待合入 | 可 | 否 | 片段覆盖率改善，但无答案题仍各误召回 2/6。需另测拒答与版本冲突。 |
| 38 | [ui-probes/knowledge/project.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/knowledge/project.patch) | 已合入 | 否 | 可 | 项目检索基础差异已在基线。 |
| 39 | [ui-probes/qa01/restore-live.patch](../../handoff/eastgenesis-r4-20261230/ui-probes/qa01/restore-live.patch) | 已合入 | 否 | 否 | CheckpointView 与 liveFrom 恢复路径已在基线。流式边界后续有调整。 |
