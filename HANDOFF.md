# EastGenesis 换机交接 · 2026 年 12 月 30 日

> 已按负责人安排从下述基线恢复研发。换机请先看 [R404 进度与复核命令](docs/r404/README.md)、[43 项证据看板](docs/r404/board.html)和[39 份补丁分类](docs/r404/patches.md)。下文保留最初交接时点的事实。

**交接停在 EastGenesis 0.1.9 的 R403。产品源码提交为 `5897e1b514145de3dfc1803baa0709a9b1fd89d9`。** 这次只交接，停止后没有继续改产品、运行界面或调用模型。尚未达到发布验收标准。新机器须等负责人安排再恢复开发或实测。

## 获取这份工作

交接分支为 `handoff/eastgenesis-r403-20261230`，基于上游 `main` 的 `0ba2ba6ad0a85c12968a1770690e416c347fc7b9`。原目录来自源码副本，没有原开发过程的逐次 Git 历史。源码与交接资料分两次提交。读取仓库时请选择交接分支。

```powershell
git -c core.longpaths=true -c core.autocrlf=false clone --single-branch --branch handoff/eastgenesis-r403-20261230 https://github.com/opengenesishq/EastGenesis.git EastGenesis
Set-Location EastGenesis
git log -2 --oneline
git status --short
```

如收到随附离线包，在一个空的短路径下运行 `git -c core.longpaths=true -c core.autocrlf=false clone ./EastGenesis-R403.bundle EastGenesis`。离线包以独立快照保存同一份文件树，提交号与带上游历史的分支不同。切勿将离线根提交直接强推至主分支。

原开发机为 Windows x64，Node.js 24.21.0。源码和依赖锁都在仓库中。需要开发时在新机器按项目约定执行 `npm ci`，再按需运行 `npm run typecheck`、`npm run build`。原生模块另见 [BUILD-NATIVE.md](BUILD-NATIVE.md)。不要直接拷贝旧机器的 node_modules、桌面用户档案、模型密钥或签名材料。安装器、发布、计费服务和外部发送均未授权。不要抢用任何人正在使用的桌面、焦点、剪贴板或显卡。

## 先读哪些材料

- [已核实的 R403 同版汇总](handoff/eastgenesis-r4-20261230/history/r403/verified/run.json) · [构建文件摘要](handoff/eastgenesis-r4-20261230/history/r403/verified/manifest.json) · [初次超时与受控复跑](handoff/eastgenesis-r4-20261230/history/r403/verified/retries.json) · [必要入口](handoff/eastgenesis-r4-20261230/history/r403/required.csv)
- [43 项验收条件和原状态](handoff/eastgenesis-r4-20261230/current.csv) · [证据映射](handoff/eastgenesis-r4-20261230/board-map.csv) · [下一步草案](handoff/eastgenesis-r4-20261230/next.csv) · [交接看板预览](handoff/eastgenesis-r4-20261230/board.html)。本期 35 项、后续 4 项、待定 4 项。该看板仍为开发预览，尚未完成 R403 全量绑定。以同版汇总和以下首轮失败记录为准。
- [既有任务书与架构文档](docs/) · [此前的复验及下一步任务书](docs/EastGenesis-目标整改复验与下一步任务书-20261229.md) · [知识库设计](docs/knowledge-corpus.md) · [真人验收样例](GOLDEN-USER-TASKS/README.md)
- [待接手的补丁清单](handoff/PATCHES.md) · [产品相关的历史脚本与分析](handoff/) · [离线核对指引](handoff/eastgenesis-r4-20261230/field-kit/README.md)。先读各专项的适用范围。部分旧脚本会启动 Electron、改动临时档案或发送模型请求，请勿整批执行。

## 已经核实的范围

| 专项 | 结论和限制 |
| --- | --- |
| 同一份构建 | 2,238 个输入、184 个输出、75 个支持文件。28 个隔离副本、82 条命令，81 条退出正常。原 Office 入口缺 Git 历史，独立 Git 副本 44 项通过。首次 5 组超时保留记录，同版受控复跑后 16 个必要入口通过。 |
| 上下文与计划 | 30 份接收记录、182 次逐字核对、6 次重启追问、9 次失效拒绝。31 组按压和 14 组键盘检查，长按 Enter 仅批准一次。旧长对话 4/4，模型 26/28 字段，应用 28/28。 |
| [并发预算](handoff/eastgenesis-r4-20261230/parallel-budget/r403/budget37.json) | 37/37，66 次尝试、128 条事件、57 次模拟发送，外部请求 0。真实费用和正式对账未验证。 |
| [长对话新题](handoff/eastgenesis-r4-20261230/context-review/pack-02/real-r1/score.json) | R403 仅 1/4，字段 17/28，收悉 10/12。[独立 B1](handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/real-b1r1/score.json) 提升到 3/4，字段 21/28，收悉 12/12。仍有截断和摘要自相矛盾。 |
| [桌面首轮](handoff/eastgenesis-r4-20261230/desktop/r403/复验结论.md) | 86/87。Chrome 冷启动首读 0/3，刷新后重开 3/3。撤权另跑和预热实验不覆盖首轮。 |
| [多文件代码](handoff/eastgenesis-r4-20261230/canvas-transfer/README.md) | [原库存题](handoff/eastgenesis-r4-20261230/challenge/README.md) 61/61。画布原题 78/134，scope1 没有改善。[新盲题](handoff/eastgenesis-r4-20261230/canvas-transfer/suite-b/README.md) 2721/3080，三个文件已写入读回，语义仍未通过。 |
| [检索和引用](handoff/eastgenesis-r4-20261230/ui-probes/knowledge/evidence-lab/README.md) | 24 道合成问题，隔离改动使会话段落命中 17/20 → 20/20，项目 15/20 → 19/20。两侧无答案题仍各有 2/6 误召回，尚未验证最终模型回答。 |
| [Windows x64 候选](handoff/eastgenesis-r4-20261230/packaging/r403-functional.md) | 解包版功能 25/25，437 件载荷，原始更新清单失败。安装器未运行、未签名、未发布。真人验收 0/25。没有同条件竞品排名证据。 |

## 下一台机器的工作顺序

1. **保留首轮事实。** 补齐 43 项同版证据关联。桌面用 `desktop/r403/first-crosscheck.json`，并发用 `parallel-budget/r403/`，工作树用 `worktree/git403/summary.json`。GOAL-02 要保留失败后父任务发送的路由错误，PACK-02 保留长对话新题与自由摘要矛盾，NEXT-01 保留三组语义结果。REL-02、QA-02、E2E-05 继续阻断发布。
2. **优先修复丢失或误述用户意图。** 从 [长对话方案](handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/guard.patch) 和 [原始评分约定](handoff/eastgenesis-r4-20261230/context-review/pack-02/protocol.md) 开始。排查 `src/main/openaiEngine.ts` 里尾部容量、精简工具与摘要预留的交互。保留当前轮、原文、权限与输出上限。禁止看答案硬编码、改评分规则或用同题成绩代替新题。
3. **防止误授权。** [grant1](handoff/eastgenesis-r4-20261230/desktop/preview-lifetime/grant1.patch) 单独修复 120 秒预览授权，IPC 从 3/28 到 28/28，既有接管 52/52，离线界面 68/68，键盘 100/100。[seed1](handoff/eastgenesis-r4-20261230/desktop/seed1/README.md) 基于 grant1，涉及失焦刷新、旧选择与单步草稿，仅做过模拟回调核对。Chrome 首读与 [Windows 工作树](handoff/eastgenesis-r4-20261230/worktree/README.md) 链接权限分别复验。
4. **费用和并发。** [发送与历史费用入口](handoff/eastgenesis-r4-20261230/parallel-budget/draft-recovery/README.md) 的两版补丁不能叠加。初版存在误归因，后版 navigation 只做了语法和内存核对。[rotate4](handoff/eastgenesis-r4-20261230/parallel/bench/README.md) 是独立调度实验，维持 3 个主任务、6 个子任务、每主最多 2 个子任务，未复验整组吞吐。
5. **代码和知识库。** [focus01 与 clarity 系列](handoff/eastgenesis-r4-20261230/canvas-transfer/experiments/) 是各自相对 R403 的完整差异，不能逐个叠加。focus01 未完成后续传输和实模验证。行为等价性工具只提醒，不证明业务正确。知识库优先核对[同名文档](handoff/eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/README.md)、引用片段和无答案时的拒答。
6. **发布前单列真实验收。** 另外完成真人任务、真实账单、签名、安装与升级回退、候选更新清单和独立机器验证。此前参考 Skydive 的方向是可撤销的桌面引导、单步教学和相互隔离的并行工作区。指标应记录完成率、误操作、打断与恢复、耗时和费用。

## 交接范围和证据边界

源码与既有文档保留在原路径。原 `test-results` 中筛选过的报告、脚本、补丁和部分合成证据存入 `handoff/`，目录结构尽量保持一致。部分诊断脚本把原机器绝对路径改为相对路径。旧文档引用的部分截图、日志、临时目录、构建输出和实验数据仅存原机，原始摘要索引供比对。不能把此公开归档当作可重放全部实机测试的用户档案。项目知识已整理，未导出个人记忆、私人聊天、真实用户文档、登录信息、模型权重、安装程序或签名材料。

R403 输入组 SHA-256 为 `1c8653fdea586ce13f5bc81b899b49756a1b185e6373d50205c551ea75142a42`。Windows 安装器 SHA-256 为 `47e1ceff18b1cdf59da0f8ccb0a32f121e869060d9798db36d5c75b3736508fd`。交接时仅核对文件、Git 和补丁，未重跑产品测试。
