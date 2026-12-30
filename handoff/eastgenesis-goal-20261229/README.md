# EastGenesis 0.1.9 整改与复验报告

2026 年 12 月 29 日　·　Windows x64　·　本地内部验收　·　候选 R3

**暂缓发布。本期 35 项中有 18 项专项通过，上版为 15 项。** 尚余 13 项部分验证、1 项待实测和 3 项发布阻断。另有 4 项后续、4 项待定，总计 43 项。P0 还有 REL-02 未通过。专项统计表示验收证据的范围，不换算为整体开发完成率。

[离线看板](board.html) · [全部验收条件](current.csv) · [17 项分工](tasks.html) · [任务清单 CSV](next.csv) · [七阶段原文对照](comparison.html) · [桌面实图](review.html) · [下一步任务书](../../docs/EastGenesis-目标整改复验与下一步任务书-20261229.md) · [上版复验](../context-fidelity-20261229/README.md)

| 原编号 | 上版 | 本次 | 本轮判断依据 |
|---|---|---|---|
| PACK-03 | 部分验证 | 专项通过 | [草稿恢复 130 项](evidence/ui/overflow/results.json)和[双窗另存与强退](evidence/restart.json)通过。无消息编号时先核对再手动追加，不自动发送。 |
| SES-01 | 部分验证 | 专项通过 | [会话重启记录](evidence/restart.json)包含点击、回车和关闭重开，各自只发一次追问。两窗都看见原问答、新回复和空闲终态。 |
| APR-01 | 部分验证 | 专项通过 | [并行及连续性](evidence/approvals.json)、[提前同步](evidence/approval-early.json)和[等待核对](evidence/approval-wait.json)均通过。同步失败不放行，核对不补交。 |
| PACK-02 | 部分验证 | 部分验证 | [更正保留](evidence/context/comparison.json)从压缩后 0/4 改善到 4/4。冲突仲裁、真实理解与实际动作未全部验明。 |
| REL-02、QA-02、E2E-05 | 发布阻断 | 发布阻断 | [静态包核对](evidence/package/verification.json)和[解包启动](launch.csv)已有证据。签名、装后身份、升级回滚与性能基线仍缺。 |

## 候选身份与验证范围

检测目录为无 Git 历史的源码快照。保留旧看板和旧版文件摘要，在当前工作区实施整改。以下使用 SHA-256 区分相同版本号下的不同构建。新增 11 个输入，修改 52 个，原输入未移除。变更包括主进程、渲染、IPC、共享类型、回归脚本和 package.json。依赖锁文件未变。

| 对象 | 数量 | SHA-256 |
|---|---:|---|
| [上版核心输入](initial.json) | 2,079 | `d1f64e3ff76160e3ef01d0e52edcfb566f671b7901f552db0e65cc9cd2601a48` |
| [本版核心输入](verified/manifest.json) | 2,090 | `576847fc44a0bf21afb1ef37d7fe2bf931920ea55420e6aeada3715b6196416d` |
| 冻结构建文件 | 178 | `893247218f5235c8ccadbefba1c038c9d6a9f746499465a49f0e4725614e4b2a` |

[18 份隔离目录](copies.csv)的输入和构建文件逐个一致。两份分别经构建入口和默认回归从空构建目录产生，其余 16 份在复制时核对。输入范围为 src、scripts、resources、包清单和两套 TypeScript 及 Electron 构建配置。辅助资料摘要包含冻结时的文档、设计系统和样例。[任务书快照](verified/task-at-freeze.md)与交付版本逐字节一致。另存[R2 和 R3 任务书摘要](verified/task-update.json)。完整路径差异见[变更表](changes.csv)。

| 检查 | 结果与解释 |
|---|---|
| [上版 16 条原入口](required.csv) | 全部退出 0，包含构建、类型、默认回归和核心回归。 |
| [子组运行记录](subcommands.csv) | 默认入口 67 组、核心入口 21 组。两套存在重叠。逐项匹配启动日志，顺序执行链与总退出码用于判定。 |
| [本轮 51 条归档记录](commands.csv) | 48 条退出 0。3 次失败全部保留。独立比较首次有一条字段式轨迹失败，随后两次完整复跑通过。无 Git 的 Office 前置条件已在临时 Git 样例补验。工作树符号链接仍未通过。此表不统计每次调试和所有早期探索。 |
| [发布流程](evidence/contracts/release-workflow-contract.json) | 静态检查 359 项。[本地登记与目标选择](evidence/contracts/release-gates.json)覆盖原 24 步、17 项构建身份、8 项目标选择和 59 项补充验证。无签名与安装结论。 |

所有模型回复、用量、审批数据与故障均为本地测试样例。使用隔离的 Electron 档案、本机 HTTP 服务、离线渲染或进程内模拟。没有使用真实模型账号，没有发起付费调用，没有对外发送材料、签名、安装或发布。

## 更正、原稿和外发

### 口语更正丢失已经复现并修复

上版故意让摘要坚持制作六页汇报稿。原六个事实仍通过，但“换成陆遥”“签收页核完了”“别把清单发到群里”“下周五交”在第二次压缩后全部缺失。原来的检查只覆盖前六项。本次在同样的误导性摘要下加入跨句摘录和来源索引，保留有后续更正的旧值供核对。只从已选的用户消息中摘录，旧包不得凭空新增来源和解释。

| 轨迹 | 第二轮输入 | 摘要输入 | 二次落盘 | 下一轮 | 重启一 | 重启二 | 大窗回放 |
|---|---:|---:|---:|---:|---:|---:|---:|
| [原六项，本版](evidence/context/original/summary.json) | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 | 6/6 |
| [口语，上版](../context-fidelity-20261229/wording/comparison.json) | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 | 0/4 | 4/4 |
| [口语，本版](evidence/context/plain/summary.json) | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 |
| [字段式，本版](evidence/context/explicit/summary.json) | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 | 4/4 |

- 上版独立比较脚本首次在字段式更正的第二次压缩失败，[复跑一](evidence/context/independent.json)与[复跑二](evidence/context/independent-confirm.json)均通过。本版[主轨迹按原文重新计数](evidence/context/comparison.json)，从用户事件 #6 与 #21 追溯。原六项包括一项后来办结的待办，历史值仍能找到不能证明它仍应执行。
- [首次摘录测试](selection-before.txt)存在 28 处失败。修后 30 项相关、12 项无关及 16 项来源约束全部通过。另一次[边界失败](holdout-before.txt)涉及同名异人、部分字符串误匹配和否定。补入同句数额、经办人与交期后，[26 项边界检查](evidence/logs/original-gates/npm_test_context-pack_required.txt)通过。这些样例已参与修复，不作为独立准确率。
- [容量与恢复](evidence/contracts/context-pack-electron-runtime.json)覆盖 31 项请求检查。8,000 和 128,000 两档分别测有效包、损坏包。有效包均一次发送并保留更正。损坏包在小窗发送前停止，大窗回放一次。另测接收方身份变化、摘要不足、工具后超限、80% 和 90% 压力边界。
- 本机回放保留每段 4,000、每轮 16,000、总计 48,000 的限制，标出可能截短的用户序号和省略量。原文面板最多显示最近 80 条摘录，每条超过 640 个代码单元时缩短并提示。当前规则提供核对线索，不能自动解决所有计划与对话冲突。

### 追加的 28 个中英文样例

第一候选 R1 冻结后，另写了 [28 条合成短句](untuned-cases.json)。每次只输入一条用户消息，同时检查摘录是否包含目标原文、核对面板是否标对主题。R1 漏掉了“这笔对账的明细别往外传”等 7 个相关样例，也将 4 个背景句当作任务线索。修正跨句更正、否定和说明性用词后，在 [R2](evidence/focus/language-r2.json) 和 R3 上重跑同一批样例，结果一致。

| 观测 | [修前 R1](evidence/failures/language-before.json) | [修后 R3](evidence/untuned.json) |
|---|---:|---:|
| 中文相关句，原文和主题均符合 | 7/10 | 10/10 |
| 英文相关句，原文和主题均符合 | 6/10 | 10/10 |
| 无关背景句被误收 | 4/8 | 0/8 |

另将旧包原文复核、否定、同消息跨句、敏感内容和拒绝稿等 12 项边界加入[上下文回归](evidence/logs/original-gates/npm_test_context-pack_required.txt)。本轮 28 条已用于修改规则，现为固定回归。未证明未见过的表达、长文首中尾、模型语义理解和实际执行正确，PACK-02 维持部分验证。

[R1 输入清单](verified/pre-language-manifest.json)与 R2 相比有 4 项修改和 1 个新脚本。178 个构建文件中，只有主进程 out/main/desktop.js 的摘要改变。R2 已重新构建、回归和打包。[历史留档](../eastgenesis-goal-20261229-r1/版本说明.md)记录前一候选的独立测量。[R2 留档](../eastgenesis-goal-20261229-r2/版本说明.md)保留修正聚焦前的反例。从 R2 到 R3 又改动 4 个文件。178 个产物中有 116 个路径与内容相同，62 个摘要变化，主进程 desktop.js 保持不变。三版的版本号均为 0.1.9，按各自摘要识别。

### 两窗核对和接收方

1. 上述每条轨迹均经历四次正常进程退出和 10 次 HTTP 回环。共 18 次对话、12 次摘要，接收体 SHA-256、阶段、模型与回执匹配，接收方均为本机。撤回附件、改稿、换模型共 9 次失效预览没有新增消息或请求。[请求对照表](receipts.csv)中摘要针对原始 HTTP 字节，归档 JSON 经格式化和替换临时路径，文件摘要另列在各自的 summary.json。
2. [额外双窗实跑](evidence/review-windows.json)单独建立口语轨迹，未计入上述 30 条。两窗都读到目标 v3、计划 v2 已批准、禁令、金额、10 条响应和更正原文。展开菜单和查看响应新增 0 次模型请求。[对应摘要](evidence/review-proof.json)可逐条比对。
3. 连接身份加入版本、选定凭据记录、账号及协议的摘要。两种引擎发送前再次核对。HTTP 返回响应头时记载状态、来源类别、模型、接收方来源地址和可用的体摘要。界面列出最近 20 条响应。收到响应不能证明请求执行完成或费用已结清。无响应、媒体、子任务和隐式上下文仍需补验。

### 无编号错误、超长稿和强退

[浏览器恢复测试](evidence/ui/overflow/results.json)覆盖 28 组布局。10 份有本地标记的超限按编号恢复草稿和两份测试附件。3 份模拟远端错误无编号，先展示待核对候选，必须手动确认才追加，已有新稿保留。工具可能已经执行时提示核查，不自动重试。超长稿和待核对候选只在当前窗口保留，另存文件只含文字。

[旧强退记录](evidence/failures/draft-before.txt)显示普通稿写入后重开找不到。新增每任务 250 毫秒合并刷新存储后，[最终强退复跑](evidence/restart.json)恢复普通稿。209,014 个 UTF-16 单位另存为 452,867 字节的 UTF-8 文件，摘要为 `eaf9a2ff7886119642a66f4e42e6faf091c3b43e0c92a13add8cf6804b83fb0e`。实际写入隔离目录，文件选择和磁盘满用注入。目标已存在时拒绝覆盖，独立窗跨任务访问被拒绝，重开不自动发消息。本测试不覆盖物理断电。

原 16 条命令中的入口继续回放[已有的 13 份事件](turn-results.json)。又由同一候选引擎重新产生两组，每组核对 13 份转录与对应的轻量回执，再跑 130 项界面检查。两个结果都通过。

| 场景 | 观察 |
|---|---|
| [短路径](evidence/regenerated/short/regenerated.json) | 路径序列化后 96 字节。提取的 13 个事件与旧样本逐字段相同。文件换行格式不同，不能按文件摘要判定内容相等。 |
| [嵌套路径](evidence/regenerated/nested/regenerated.json) | 路径序列化后 136 字节。2 项估算增加 40，7 项增加 80，其余不变。错误类型、来源、编号和窗口未变。两个目录分别通过[短路径界面](evidence/regenerated/short/results.json)和[长路径界面](evidence/regenerated/nested/results.json)。 |

这些数值体现本地估算对路径长度的敏感性，不能用作服务商计费量。轻量回执只核对流、事件标识、序号和错误标志，完整的错误子类型和超限信息取自转录。

## 审批、预算与效果

- **重启与双窗。** [核心日志](evidence/logs/core/npm_test_agent-core_required.txt)保留视图恢复 15 项、注册交接 21 项、权限快照 9 项。真实点击和回车均在两窗显示原问答与新问答。鼠标按下期间切版、撤权及预算变化另有[31 组按压和 14 组键盘布局](evidence/ui/press/report.json)，长按 Enter 仅一次回调。
- **审批结果。** [4 组窗口操作和 9 组连续性场景](evidence/approvals.json)覆盖两项相反决定、串行、断连、重开、撤权和 5 分钟到期。丢提交、丢返回、写入中撤权三种模式用了故障注入。28 处单次尝试和单次效果约束均成立，含效果为零的拒绝情形，不能把 28 当成实际写入次数。额外双窗样例中两次拒绝均未生成文件。
- **重新同步与核对待办。** 在测试子进程中，让首次拒绝在派发前失效，并使下次读取失败。早期探针[误以为同步列表即可允许再次决定](evidence/failures/approval-early-expectation.json)，等待超时。检查产品行为后保留原断言边界，分别验证[先同步](evidence/approval-early.json)和[等待未知后核对](evidence/approval-wait.json)。列表刷新并不确认前一决定，核对待办后才恢复可操作状态，核对过程没有提交决定。
- **费用与时间。** [43 项结算](evidence/ui/settlement.json)和[12 项共享预算](evidence/logs/safety/npm_test_canonical-request-budget_required.txt)通过，外部传输 0。合成双候选上界 12 美元超过另一个目标的 10 美元上限，尝试数为 0。跨年 1 美元目标中四笔并发预留达到上限，释放未发出的一笔后，重启让其余未决金额 0.55 美元进入待核对。核实摘要 0.08、媒体 0.27、子任务 0.29 美元后，合计 0.64 美元。重复回执不重复计费，剩余 0.36 美元在绝对截止时仍遭拦截。另有跨月未决媒体在两个月份均阻止新请求的检查。未证明历史文本费用逐月精确分摊，尚无真实账单。
- **授权和效果核对。** [工具审计 50 项](evidence/contracts/native-tool-audit.json)涉及 OpenAI 兼容、Anthropic、共享运行时、工作区与私有存储。[恢复 7 项](evidence/logs/safety/npm_test_task-effect-recovery_required.txt)验证未知效果与只读核查。[初版入口扫描](effect-before.txt)无法解析静态循环的 IPC 通道。修后[清单](evidence/contracts/effect-entry-inventory.json)包含 60 个工具、350 个 IPC、176 个 IPC 动作和 6 个外部入口，另有 93 个非现役合同。27 类效果目标和 5 个负面检查通过。不能由登记推断所有外部副作用都可撤回。
- **连接与恢复。** 三种协议改稿共 15 例，[上下文切换 25 例](evidence/logs/interaction/provider-context-loopback-required.txt)，[首次保存 4/4](evidence/logs/safety/provider-first-save-restart-loopback-required.txt)，[重启复查 10/10](evidence/logs/safety/provider-restart-recheck.txt)。本机凭据样例与模型回复均合成，需另测授权系统保管库和真实身份轮换。

## 原命令失败与补验

| 情形 | 结果 | 剩余限制 |
|---|---|---|
| 独立比较的字段式轨迹 | [首次失败](evidence/failures/independent-r3/failure.json)仅完成前两次对话。第三轮的首个摘要请求收到 HTTP 200 响应头，随后引擎记录摘要未能生成。历史估算 31,491 超过窗口 16,384，未发该轮对话。该次[口语](evidence/failures/independent-r3/plain/summary.json)通过，[字段式](evidence/failures/independent-r3/explicit/summary.json)中断。 | 同一副本、原脚本、全新档案连续两次复跑通过。[逐份对照](evidence/failures/independent-r3/prefix.json)显示三次的输入文件相同。前 5 份请求的实际字节数相等。仅统一 UUID、目标摘要和修订标识后，已脱敏归档的正文一致。失败原因未确定，保留 PACK-02 部分验证。没有把失败样本混入 30 条主样本回执。 |
| Office 交付脚本要求 Git 来源 | 源码快照没有 .git，[原尝试退出 1](evidence/logs/office/npm_test_office-delivery_required.txt)。仅在临时副本创建本地 Git 提交，使用相同输入再运行原命令，[44 项通过](evidence/contracts/office-delivery.json)，覆盖四种格式、负面路径、重启和交接。 | 临时提交没有远端，只服务于样例前置检查，不代表上游提交。 |
| 工作树交接 | [完整脚本退出 1](evidence/logs/tree/worktree-original.txt)，Windows 创建符号链接报 EPERM。只在隔离副本省去该样例的链接创建语句，普通文件[子集 8/8](evidence/logs/tree/worktree-regular.txt)。 | 未修改系统权限。含符号链接的完整入口仍待具备权限的机器验证。 |
| 初次打包依赖不完整 | 依赖目录连接导致一份探索包漏收间接依赖。改用实际依赖目录复制重新打包，[解包点击](evidence/package/packaged-ui-click.json)、[首问](evidence/package/packaged-task-loopback.json)和[故障转移](evidence/package/packaged-failover-loopback.json)均通过。 | 只认可最终候选的本地复验。早期构建和未签名安装器都不能对外发布。 |

## 桌面与发布

### 快速连接与 Windows 语言资源

**两项问题分开复验。** 在 R2 点选自定义连接后快速切换字段，偶尔等不到设置回执。R2 还会在解包程序目录中生成 48 行语言资源警告。给 Windows 临时对照包指定实际的文件名后，原 433 个文件的摘要均未改变，只新增四个语言包。对照包没有生成警告，但仍能复现回执超时。

| 样本 | 首问与主备切换 | 另做输入跟踪 | 对照操作新增语言警告 |
|---|---|---|---:|
| [R2 原包](evidence/focus/summary.json) | 4/6，2 次设置超时 | 2/4 | 15 |
| [仅补四个语言文件](evidence/focus/locale-payload.json) | 4/6，2 次设置超时 | 2/4 | 0 |
| [R3 原包](evidence/focus/repeated-r3/summary.json) | 12/12，首问和主备切换各 6 次 | 8/8 | 0 |

上表最后一列仅对应未加输入跟踪的操作，和此前 R2 打包、解包累计的 48 行分别计数。记录来自提取的未签名载荷，未执行安装器。先前一版只构建目录的[对照结果](evidence/failures/locale-directory-trial.json)缺少两个安装流程文件，改用完整 NSIS 重新比对。[首轮](evidence/focus/locale-setup.json)与[重跑](evidence/focus/locale-retry.json)分别有主备切换与首问超时。首次交替测试的[目录名称不符合脚本要求](evidence/focus/invalid-paths.json)，12 个进程均未按预期启动，未计入应用表现。更正后重新提取并逐文件核验。

[修正前的输入跟踪](evidence/focus/selector-trace.json)中有 4 次保存收到了点击，但地址和测试密钥字段均不符合预期。[离线组件复现](evidence/focus/proposal.json)单独控制下一帧的自动聚焦时机。用户已经转入密钥框时，后来的默认聚焦仍将输入移回地址框，合成标记的后半段落在错误位置。这证实了焦点错位机制，不能据此判定每个超时的具体原因。全程未录入真实密钥，未证实真实凭据外发。

R3 在自动聚焦前核对当前焦点。如果用户已移至别处，就保留其选择。新增检查先在[修前组件](evidence/focus/test-before-latest.json)失败，随后[修后 9/9](evidence/contracts/provider-simple-ui.json)。[同样的五种时序](evidence/focus/final.json)全部符合预期。[解包程序的 8 次跟踪](evidence/focus/selector-final.json)共记录 12 次保存，两个字段均与合成输入匹配。日志只保留字段匹配与焦点信息。实机选词、自动填充与安装后冷启动仍需复验。

R3 只改 Windows 配置，保留 en-US、en-GB、zh-CN、zh-TW 四个资源。对照包的 4 个文件摘要与 R3 一一相同。未覆盖所有系统语言、读屏和平台，UI-04 保持部分验证。

### 表单与候选身份

[表单明细](evidence/ui/forms/results.json)共 168 个布局组合、29 项行为检查。错误关联由 0/8 变为 8/8。[18 对截图](screens.csv)中 17 对逐字节相同。中文高级配置在 1,320 像素视口的 (784, 707) 处相差 1 个像素。RGB 从 (147, 147, 147) 变为 (146, 146, 146)。[独立复跑](evidence/ui/form-recheck/results.json)的 168 组布局和 18 张改后截图均与首轮一致。保留[原始像素值](evidence/ui/pixels.json)与[交互对照](review.html)，未套用容差。[标记](control-sites.csv)从 697 处变为 567 处，[文件表](control-files.csv)保留整改前的 127 个文件，其中 119 个仍有标记。扫描项可重叠，并非发现 567 个独立问题。

本地以 Electron 44.4.5、electron-builder 26.15.3、NSIS x64 构建，禁用签名、发布与依赖重建。[构建记录](evidence/package/package-result.json)列出参数及完整摘要。对安装器只做读取，提取内嵌 7z 载荷，全部 437 个文件与运行过的解包目录逐一匹配，未发现多余文件或 debug.log。程序与安装器文件版本均为 0.1.9，程序产品版本 0.1.9.0，安装器产品版本 0.1.9。公司资源字段不能证明签名者身份，两者均为 NotSigned。

| 文件 | 字节 | SHA-256 |
|---|---:|---|
| 本地安装器 | 146,589,720 | `9a6c67134a0c81c505ac376e1b1f0c16ac510dcb8c6148c7d298f53c23e26101` |
| 解包主程序 | 246,045,184 | `f400d29d1cd5000405eb84af9eb2c308ad4d27e24d82bb50f5fc858ea699d766` |
| app.asar | 165,152,721 | `4f610f5a0e63e80a44f438a4069193430714f62ea2156f824c04834089c1c152` |

[本地留样说明](../eastgenesis-unsigned-20261229-r3/README.md)与[原 dist 两份文件](evidence/package/existing-pair.json)分开存放。原文件摘要与上版相同。未执行安装器，也未改动已安装客户端。

[12 轮解包实跑](evidence/package/report.json)分别使用空配置、厂商内和显式跨厂商，每种配置各模拟 4 档缩放。主窗 12 次、独立窗 8 次无横向溢出。首启界面就绪 2,027–3,131 毫秒，独立窗 417–1,016 毫秒，主进程常驻 229–237 MiB，退出 129–440 毫秒。测量期间有其他测试并行，GPU 关闭，使用隔离档案。没有系统级缩放、整机内存、冷启动或版本对照结论。

## 复查与复跑

- [看板离线自测](browser/checks.json)采用本机 Chrome，按 9 档宽度、2 套主题、4 个页面共 72 组复查。核验 378 个页面链接和图片引用。43 条目标、证据和原验收条件与 CSV 相符。另验五批任务筛选、17 项内容、退出依据和原条件。逐条鼠标开合和键盘操作，验证筛选、搜索、锚点、18 对图片，未见横向溢出、脚本错误或外部请求。
- [核验脚本](verify.py)仅依赖 Python 标准库。静态核验不需要访问临时测试档案。[校验输出](verification.txt)和[文件摘要](delivery.sha256)已归档。文件摘要以仓库根目录为基准，覆盖本轮验收资料、任务书和 R3 安装器，不含摘要文件自身。[原命令表](required.csv)保留本轮完整指令和退出码，命令需在独立副本执行。不要在原安装目录或个人档案中运行回环。
- [隔离准备](isolate.py)、[命令运行器](run.cjs)、[双窗审批探针](approval-states.cjs)、[双窗原文探针](review-windows.cjs)、[重建超限回执](refresh-overflow.cjs)、[工作树补验](worktree-check.cjs)、[静态包核验](inspect-package.py)和[归档过程](collect.py)保留在本目录。归档过程针对本轮特定临时目录，不能用作日常验证命令。

从仓库根目录运行以下命令，第一条仅复核已交付证据，第二条会重新运行离线看板交互并刷新截图。重新生成浏览器截图可能受机器字体等因素影响，应在单独副本中执行。

```powershell
python -X utf8 -S test-results/eastgenesis-goal-20261229/verify.py
node test-results/eastgenesis-goal-20261229/check-board.cjs
```

[第二次独立复现](evidence/reproduction.json)在包含交付任务书的新副本中完成。以下 8 条构建、类型、回环与回归命令均成功。另验 130 项超限行为，178 个构建文件摘要与 R3 一致。该次复跑、表单复跑、语言与聚焦对照、提取载荷后的重复操作均在 51 条主要归档记录之外。

如需独立复现更正、预算、审批与超限行为，可以在有本地依赖的原工作区运行下列命令。它会另建临时目录，不安装、不签名、不发布。每次另用新目录，实际到期场景等待 5 分钟。

```powershell
$ErrorActionPreference = 'Stop'
$toolsDir = (Resolve-Path 'test-results/eastgenesis-goal-20261229').Path
$copyDir = Join-Path ([IO.Path]::GetTempPath()) ('eastgenesis-review-' + [guid]::NewGuid())
python -X utf8 -S "$toolsDir/isolate.py" prepare $copyDir
if ($LASTEXITCODE) { throw '隔离目录准备失败' }
Push-Location -LiteralPath $copyDir
try {
  node run.cjs prepare npm:build npm:typecheck
  if ($LASTEXITCODE) { throw '构建或类型检查失败' }
  node run.cjs regression proof:original proof:plain proof:explicit npm:test:context-pack:required npm:test:agent-experience:required npm:test:agent-continuity:required
  if ($LASTEXITCODE) { throw '回环或回归失败，请检查 logs' }
  node "$toolsDir/refresh-overflow.cjs" nested
  if ($LASTEXITCODE) { throw '超限样例复跑失败' }
} finally {
  Pop-Location
}
```
