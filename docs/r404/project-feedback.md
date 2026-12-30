# NEXT-01 · 用户运行的项目测试与任务反馈

**临时项目实测 21/21，跨轮和归属检查 34/34。** 用户在本轮编辑期间运行的所选项目测试失败时，主进程现在向模型提供受控状态，并在完成事件说明本机测试未通过。模型可以保留对原因与下一步的说明。读回、项目命令和业务验收是三个独立事实。

## 原始反例

[语义专项](semantic.md)保留了两个同名函数使用相同形参、应分别相加和相减的失败。两份文件都确认写入且读回一致，第二个函数仍错 64/64。这次在隔离 Git 仓库生成独立的 `npm test`，用 1 到 8 的全部整数对核对两个运算的逆运算关系。生产代码不识别题目、参数名、运算规则或预期分数。

修改前的独立副本为 `f4ebaa225df17210bdf07c91be87988bf3bff4f7`。在两个文件读回 2/2、实际测试 0/64、退出码 1、本机证据落盘且提交预检拒绝时，文件完成检查仍返回无问题。四次模拟回答均得到成功的完成事件，包括“两个文件测试都通过了”。[同一脚本](../../scripts/verify-r404-project-feedback.cjs)在原版 4/21，本轮 21/21。各项针对所发现的问题，不代表整体产品通过率。

| 实际事件 | 本轮表现 |
| --- | --- |
| 先改第一个文件，第二个文件仍为原来的正确实现 | 选定命令通过 64/64，文件进度 1/2，仍须按要求核对第二个文件 |
| 测试后手工修改文件，随后又有本机确认写入 | 原提交预检拒绝使用过期记录。模型只得到当时版本的说明，后续工具写入另标新版本尚未核实 |
| 第二个文件误用第一个文件的计算 | 授权测试失败 0/64，退出码 1。读回 2/2 后测试仍未通过，文件操作失败次数仍为 0 |
| 模型如实解释失败或错误声称成功 | Chat、Responses、Messages 均保留正文。最终 `turn-result` 为 `tool-error`，以本机项目测试状态为准。缺读回或越界写入时原正文抑制继续生效 |
| 取消正在运行和排队中的命令 | 只接受当前请求对应的取消。排队取消没有启动进程，不再沿用此前的通过状态 |
| 用户在新一轮明确修正第二个文件 | 只确认一次修正，读回一致，第一份文件未再写入。没有自动测试。另行授权测试后通过 64/64 |
| 命令退出 0，但许可撤回或运行时文件改变 | 保留原始退出状态，结果标为无法核实，提交预检拒绝。重新授权实测成功后仅显示新的结果 |
| 前一轮的命令在新一轮才结束 | 原证据保留。旧回调不计入新一轮，不追加消息，不能替代新一轮的任何读取、修改或测试 |

## 处理范围

- [项目测试入口](../../src/main/ipc/project-test-handlers.ts)在排队前捕获所属编辑轮次。通过既有授权后登记进行中状态，复用原 Git 版本核对和结算结果。排队中明确取消只记录取消。没有增加 Git 操作、模型请求、命令权限或自动修复次数。
- [本机测试状态](../../src/main/agent/project-test-feedback.ts)只在主进程内保存，按活动会话对象、创建时间、路径、项目、工作项、父子任务、Run 和轮次区分。一次只显示本轮最近选择的测试，不能把某个命令通过推断为全部命令或所有业务通过。历史消息、渲染层参数和测试日志不能产生结论或授权。
- [原生工具](../../src/main/native-tool-runtime.ts)为逐文件核对接收反馈。对单文件修正，仅在已授权且确认实际写入源码的 `search_replace` 之后接收后续项目测试。读取、预览、撤销授权或修改普通文档不会启用此路径。此前没有运行项目测试时，保持原有编辑与完成规则。
- 模型收到的是固定中英文状态、失败退出码和版本适用范围。没有加入测试脚本、日志、路径、授权数据或用户项目内容。[OpenAI 结束处理](../../src/main/openaiEngine.ts)保留与文件读回无冲突的模型说明。[Messages](../../src/main/anthropicEngine.ts)复用已有的结束路径。没有根据关键词评判生成文本，也没有把失败改成写入失败。
- 测试通过仅适用于测试时的版本。没有取得 Git 版本时，明确说明无法核实版本。完成后没有持续扫描外部编辑。已观测到的后续工具写入会标为新版本未核实。未经重新读取的外部变化仍由[原提交预检](../../src/main/projectTestReviewGate.ts)另行核对。新一轮或重启不会把历史通过结果当作新一轮证据。
- 该路径只覆盖用户通过项目测试面板发起的命令。直接运行其他命令、测试外部服务、验证所有业务断言或解析失败日志不在本次核对范围内。未触发测试时不会新增强制执行要求。

## 独立复验

在原锁依赖、Git 与 Node 24.21.0 可用的仓库根目录执行。实测脚本在临时目录初始化独立 Git，使用离线 npm 运行脚本自身生成的代码，只取消自建的测试子进程。没有调用真实模型、打开窗口或访问远程仓库。

```powershell
node --import tsx scripts/verify-r404-project-feedback.cjs
node --import tsx scripts/verify-r404-project-feedback-races.cjs
node --import tsx scripts/project-test-lifetime-required.cjs
node --import tsx scripts/verify-r404-multifile.cjs
node --import tsx scripts/verify-r404-coding-turns.cjs
node --import tsx scripts/verify-r404-semantic.cjs
node --import tsx scripts/verify-r404-semantic-tools.cjs
node --import tsx scripts/verify-r404-coding.cjs
node --import tsx scripts/verify-r404-coding-protocol.cjs
node --import tsx scripts/code-edit-review-required.cjs
node --import tsx scripts/return-expression-review-required.cjs
node --import tsx scripts/return-parameter-review-required.cjs
node --import tsx scripts/file-turn-receipt-required.cjs
node --import tsx scripts/provider-context-boundary-required.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json --pretty false
```

[实测脚本](../../scripts/verify-r404-project-feedback.cjs)运行 8 次 npm，核对 8 份不同的本机证据及其摘要。使用真实文件权限、工具、IPC 入口、项目测试运行器与提交预检，以隔离的窗口身份、任务授权决定和内存模型响应替代真实交互。未测试真实桌面点击、正式项目的工作流归档或供应商行为。[时序脚本](../../scripts/verify-r404-project-feedback-races.cjs)用可控回调重放迟到、重复、跨项目和跨会话结果，另覆盖双语状态及单文件激活边界。

对照旧版本时，在仓库临时目录用 `git archive` 导出上述提交的 `src`、`package.json`、`scripts/code-edit-review-required.cjs` 和 `scripts/session-restart-loopback-required.cjs`。原样复制第一份新增脚本到副本的 `scripts`，核实 SHA-256 一致，在副本根目录执行第一条命令。保留原版退出状态 1、4 项通过、17 项失败的结果。第二份脚本依赖新增的状态模块。

第一次实测脚本得到 15/19。初版断言整个模型请求不得包含路径，但原系统提示本来就包含工作目录。独立记录命中内容后，将检查拆为整个请求不得出现测试日志、脚本名或测试标记，新增反馈与最终状态均不得出现路径。随后加入测试后外部编辑及二次越界两个对照。上述新旧结果来自相同的最终脚本。

15 条联合复验命令全部退出 0，21 份关联源码和脚本的 SHA-256 在执行前后一致。原多文件实测 11/11、跨轮文件核对 18/18、语义生成 431/431、工具对照 10/10、编程回归 121/121。原项目测试生命周期、三个协议、有序编辑、返回表达式、形参、文件回执、协议边界和主进程类型检查均通过。

本次没有改变 NEXT-01 正式成绩或发布条件。保留原始失败和实际测试记录，后续仍需按冻结协议独立验证真实模型的修正能力。
