# 真人试用采证速查

回到[主持手册](README.md)。以下命令均从仓库根目录运行。仅使用经核准的受控工作副本，避免把现场采证写进共享工程或候选包。每个构建使用分开的工作副本。所有尖括号都是现场占位符，必须整项替换。严禁将试用者标识、已同意或成功设为默认值。

## 1　只读检查

```powershell
node scripts/golden-task-session-runner.mjs list
node test-results/eastgenesis-r4-20261230/field-kit/verify.cjs
```

`verify.cjs` 对照原始任务清单核查空表、卡片及手册，并从会话报告仅摘取计数，不写证据。若单独收到试用包，须回到匹配的仓库副本运行。空表保持原样，现场记录写在受控副本。脚本核对通过与真人验收是两件事。

如已安装 Chrome 和项目依赖，在第二条命令末尾追加 `--print-check` 可离线复查两种屏宽与五张卡的单张、整套分页。[制包核验记录](verification.json)另含一次隔离空目录契约检查。它确认无真人数据时会阻塞，只代表制包时的状态。

## 2　现场启动

仅在完成告知、本人明确同意且已准备前测摘要时，将同意占位符手工替换为 `true`。没有同意就不执行。编号必须符合 `^redacted-[a-z0-9-]+$`，不得含姓名、工号或可识别信息。同人跨任务保持稳定。以现场可追溯的构建标识替换版本占位符。

```text
node scripts/golden-task-session-runner.mjs start --task "<任务ID>" --participant "<真实参与者的脱敏编号>" --consent "<已获本人明确同意后填写>" --version "<实测构建标识>" --before-summary-file "<前测摘要文件>"
node scripts/golden-task-session-runner.mjs status --session "<上一步返回的sessionId>"
```

每项布尔值都要显式填写。原脚本把只有参数名、未给值的开关当作真。摘要文件为非空 UTF-8 纯文本，每份不超过 4000 字符。前测写起点、范围和目标，观察写已核对的种类、帮助、失败及恢复，后测写交付与人工决定。仅保留获准的脱敏摘要，保存在受控目录。工具的格式检查不能代替人工检查。

## 3　首次出现可用结果

用同一台电脑、同一系统启动周期及同一采证目录。首次得到参与者认可的有用产出时立即执行一次。不要为了写摘要推迟标记，之后可在观察摘要里说明结果。计时使用单调时钟，不能换机、重启操作系统后接续、回填或覆盖。可在安全保存后重启被测应用。

```text
node scripts/golden-task-session-runner.mjs mark-first-useful --session "<本场sessionId>"
```

## 4　按实测结果结案

仅在已实际标记并能核对本卡全部必要证据种类时结案。已有种类但内容不足以复核时，如实将证据完整填为假。未完成任务也必须如实记录。无首个有用结果或缺少必要种类时，回到手册的失败处理流程。

```text
node scripts/golden-task-session-runner.mjs finish --session "<本场sessionId>" --completed "<true或false>" --evidence-kinds "<实际种类用英文逗号分隔且不重复>" --context-copy-count "<实测非负整数>" --evidence-complete "<true或false>" --recovery-attempted "<true或false>" --notes-file "<观察摘要文件>" --after-summary-file "<后测摘要文件>"
```

实际尝试过恢复时，把 `--recovery-attempted` 的值填为 `true` 并在同一命令末尾追加 `--recovery-succeeded "<true或false>"`。未尝试时前者填 `false` 并省略后者。首用秒数和总秒数均从现场输出抄录。结案成功后，工具会把进行中的会话转为证据并移除中间文件。

中止时先保留阻塞原因。仅在明确授权删除相应中间文件后，才可对未结束的指定会话执行 `node scripts/golden-task-session-runner.mjs cancel --session "<已获准取消的sessionId>"`。该命令不会清除已完成证据，也不等于已按撤回要求处理全部数据。

## 5　现场核验与汇总

```powershell
node scripts/golden-task-session-runner.mjs report
node scripts/golden-task-contract-required.mjs
```

- 会话报告包含脱敏编号及逐场内部状态，不要转发。状态为 `blocked` 时核对阻塞项，`ready_for_review` 时仍需人工判断。
- 第二条会覆盖当前受控副本的 `test-results/golden-task-contract/latest.json`。需要保留原报告时先按授权存档。没有证据或门槛未满足会返回非零退出码。检查 `contractStatus`、`evidenceStatus`、`metrics`、`participantCoverageByTask` 和 `gateReasons`，避免只看契约检查。
- 向评审人提交去标识的汇总数字、仍缺的场次和阻塞类别。将失败、退出及未能结案的场次与工具分母对账。不要把重复、模拟或不同构建混入成绩。
