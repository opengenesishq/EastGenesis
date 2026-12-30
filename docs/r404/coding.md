# R404 多文件编程与逐文件核对

**当前结论为离线回归通过，模型任务仍待复验。** 本轮处理了错用其他函数参数、等价改写掩盖修复失败、工具参数混用和进度说明。没有运行模型、真实桌面或项目内用户代码。没有改动冻结题目、预算和评分程序。

## R403 留下的失败

固定读取每份结果的 `after.hidden`。文件中还保留未修改的 `before` 和局部变体 `partial`，不能挑高分替代实际提交。

| 原始记录 | 通过检查项 | 解读 |
| --- | --- | --- |
| [库存旧题复跑](../../handoff/eastgenesis-r4-20261230/challenge/live-r403-original/results.json) | 61 / 61 | 仅这个旧题通过 |
| [画布迁移 R403](../../handoff/eastgenesis-r4-20261230/canvas-transfer/retest-r403/live/results.json) | 78 / 134 | 第三个文件连续两次引用别的函数形参。前两处已有写入，整题失败 |
| [仅改提示的 scope1](../../handoff/eastgenesis-r4-20261230/canvas-transfer/retest-scope1/live/results.json) | 78 / 134 | 同一问题未解。保留反例，淘汰该补丁 |
| [独立题 B 首试](../../handoff/eastgenesis-r4-20261230/canvas-transfer/suite-b/live-first/results.json) | 2,721 / 3,080 | 同一道题内仍有 359 项失败。三个文件均确认写入且读回一致。首个函数在 60 个观测输入上选择结果全未改变，[分项诊断](../../handoff/eastgenesis-r4-20261230/canvas-transfer/suite-b/README.md)记录了 15 项直接失败和 344 项组合失败 |

交接中的 [focus01](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/focus01.patch)、[clarity02](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/clarity02.patch) 和 [静态选择实验](../../handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/logical-checks.json) 提供了研究线索。本轮独立改写已核对的条件说明、逐文件进度和撤销提示。未叠加补丁、删除历史消息或模拟用户指令。

## 先复现，再检查

在原版临时运行时用两份 JS 文件要求按序修复、每份只改一行 return 表达式、只用当前函数形参、改后完整读回。函数形如 `q(raw, old)`，原式为 `raw || old`。以下四类探针在 R403 均返回成功、产生一次确认写入并改变磁盘。

| 反例 | 原因 | 当前首次提案 |
| --- | --- | --- |
| 文件有另一个返回语句，提案为 `raw + unknown` | 作用域校验依赖全文件唯一返回行 | 指出越界位置，保留原文件 |
| 末尾有足够注释触发分页，同样引用未声明输入 | 完整分段读取后仍得不到单页提示 | 使用完整文件摘要和实际变更节点核对 |
| 修复提案为 `raw ? raw : old` | 文本不同，选择结果相同 | 先提示核对边界值，允许一次自主修正 |
| 在 replacements 的单项夹带第二个 file_path | 通用参数解析会忽略额外字段 | 只接受唯一一对 old_str、new_str |

本轮复测上述首次提案均无确认写入、无改动、无备份。新增测试还覆盖重名文件、同文件重复返回行、分页和 BOM、跨文件引用、撤销权限、磁盘漂移、重试耗尽、漏读回、读后变化、语法混用、嵌套回调、伪造工具文本及脱敏。对真实题目的解题能力仍须通过独立原协议复跑核对。

## 工作方式与依赖

1. [有序工具范围](../../src/main/agent/code-edit-review.ts) 沿用明确列出 2 至 8 个文件并要求逐个读回的入口。[形参限制](../../src/main/agent/return-parameter-review.ts) 只识别明确的直接要求。独立的“参数”、引述、否定、允许全局变量等不触发。读取事实留在相应读取结果中，不把源码、变量名或前一文件的提案塞入工具描述。
2. [返回行核对](../../src/main/agent/return-expression-review.ts) 在 JS、TS 及对应 JSX 文件中用完整读取摘要和原替换规划器限定唯一精确匹配。相同行可用两边相同的上下文定位。只许改变一个 return 表达式。用内存中的 TypeScript 程序解析词法绑定，禁用库、导入解析和输出，检查明确越界的值引用，错误仅给出从 1 起算的 UTF-16 位置。额外检查 JS 中的 TS 断言和缺少括号的空值合并混用。没有尝试证明整份代码类型正确。
3. [选择结果比较](../../src/main/agent/return-selector-review.ts) 仅在明确要求修复、限定单行和形参的操作中提示。允许直接形参、有限字面量、逻辑非、三元选择、纯逻辑短路及与字面量的严格比较。按真值、空值、相等字面量划分输入，保留各形参身份与有符号零，按短路顺序求选择结果。上限为 3 个形参、每个表达式 512 个字符、64 个节点、16 层递归和 4,096 个输入组合。遇到调用、属性读取、赋值、解构、默认值、不同输入间比较、未知语法或超限，均不下等价结论。该检查没有执行待编辑代码。
4. [运行时](../../src/main/native-tool-runtime.ts) 在写入之前共享同一文件的一次修正机会。错误仍进入审计及失败次数。无法核实当前版本、用户撤销、文件漂移及再次越界均停止。若再次选择同一行为，仍需经过原权限与写入检查，并保留待复核标记。普通修改、明确等价重构和不受支持的表达式不会因静态比较被拒。
5. [文件证据](../../src/main/agent/file-turn-receipt.ts) 从本机确认的效果目标生成 [回执](../../src/shared/file-turn-receipt.ts)。[工具事件](../../src/shared/types.ts) 保留原始内容和可选元数据。[模型反馈](../../src/main/agent/code-edit-output.ts) 仅缩短已授权并确认的逐文件单行写入，包含脱敏相对目标、实际行号、字节数、SHA-256 前缀、后续读回和未运行测试的说明。连接点为 [OpenAI Chat 和 Responses](../../src/main/openaiEngine.ts)、[Anthropic 事件](../../src/main/anthropicEngine.ts) 及 [Messages 历史配对](../../src/main/anthropic-history.ts)。失败、预览、所有文件读取、普通替换及缺少可信元数据的旧回执维持原内容。原回执摘要继续用于跨引擎回放。短回执不授予权限，也不充当读回凭证。
6. [消息回执](../../src/renderer/src/components/FileTurnReceiptView.tsx) 区分尝试次数、确认写入、完整读回一致和项目测试。按每个目标的最新确认写入统计进度。[差异面板](../../src/renderer/src/components/workbench/DiffPanel.tsx) 用实际新增行和删除行描述整段撤回的范围，说明手工改动也可能一并撤回。原撤销权限、摘要核对及 Git 操作保持不变。

## 无界面复核

在仓库根目录使用原锁安装的依赖和 Node 24.21.0。四个新增入口仅使用合成输入、临时文件、本地夹具、内存协议响应或 React 字符串渲染。

```powershell
node --import tsx scripts/verify-r404-coding.cjs
node --import tsx scripts/verify-r404-coding-selectors.cjs
node --import tsx scripts/verify-r404-coding-protocol.cjs
node --import tsx scripts/verify-r404-coding-ui.cjs
node --import tsx scripts/code-edit-review-required.cjs
node --import tsx scripts/return-expression-review-required.cjs
node --import tsx scripts/return-parameter-review-required.cjs
node --import tsx scripts/file-turn-receipt-required.cjs
node --import tsx scripts/provider-context-boundary-required.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json
```

- 新增 [语法与本地运行时](../../scripts/verify-r404-coding.cjs) 共 121 条通过。[静态界面](../../scripts/verify-r404-coding-ui.cjs) 检查中英文、行范围、撤销警告、可访问名称和关联。没有模拟点击或实际撤销。
- [选择结果交叉验证](../../scripts/verify-r404-coding-selectors.cjs) 用种子 404 同时生成 800 对语法树输入和独立的原生运算符组合。对 568 对被判定选择相同的表达式逐一比较 19³ 组输入，含有符号零、NaN、BigInt、Symbol 和相同或不同对象。共 3,895,912 次对照没有发现反例。该有限输入集仅用来检查实现，不作为任意程序等价的证明。
- [协议验证](../../scripts/verify-r404-coding-protocol.cjs) 覆盖 13 种无效声明及 6 类无效路径。三个协议各 7 次工具调用，含 4 次完整读取、2 次已确认写入和 1 次拦截。一次样本中，两次写入的原始输出各协议合计分别为 1,375、1,415、1,407 B，模型收到的写入回执各合计 320 B。原始长度随临时路径而变。该数值仅计写入反馈，不能据此估算总上下文、延迟或账单。
- 原回归中有序编辑 56 / 56、返回表达式 30 / 30、返回形参 28 / 28、协议边界 23 / 23，文件回执通过，主进程与网页类型检查退出 0。

### 研发期间一次失败

2026 年 12 月 30 日，原返回表达式脚本第 130 行一次收到 `undefined` 而非 `confirmed`。临时工作区审计显示应当放行的普通乘法提案被当成选择结果未变。对照本次运行的 tsx 编译缓存，07:21:31 UTC 进程载入旧调用方，07:21:40 开发中同步修改调用和诊断接口，07:22:13 才按需载入新诊断模块。旧调用方无条件传入有效提案，新诊断模块依赖新调用方先筛选，混用两个源码版本导致误报。

原脚本在一致版本上连续四次通过。之后修正诊断接口，普通有效提案直接返回无警告，增加中英文首次与重试契约检查，重新串行复验。14 份相关产品源码与语法、协议、界面三个专项脚本在串行复验前后 SHA-256 一致，随后单独复查选择结果。后续复验应在固定源码快照中进行。

## 下一轮验收

固定候选和评分环境，以原指令、原预算复查两道失败任务，同时增加未见过的多文件修复与合法等价重构对照。分别记录首次提案、首次纠错、逐文件读回、实际行为、误报、耗时和工具请求增量。缺少原件时只登记缺失。取得独立结果前保留 R403 分数和发布阻断。
