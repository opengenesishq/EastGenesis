# GOAL-02　目标推进专项核对

**[R403 专项通过](r403/report.md)**　与 R403 构建逐一匹配 2,238 个输入和 184 个产物，核对了正式 goal、continuity、full 与同版复跑 r403b/core。目标执行 2/2、限额 8/8、完成 2/2，24 次正常退出。12 次模拟请求含 9 次自动请求，1 笔用量缺失在重启后仍待核对。详见[同版记录](r403/summary.json)和[用量复核](r403/meter.md)。

原始 core 在 1,100,019 毫秒超时，保留其非零组判定。另有[3 个目标命令的独立复跑](r403/targeted.md)，仅作旁证，不与完整复跑相加。保留原始临时副本时可从仓库根目录复核。

```powershell
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/goal-audit/audit.py r403 --core r403b/core
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/goal-audit/targeted.py
```

**[R402 专项通过](r402/report.md)**　目标执行 2/2、限额 8/8、完成 2/2。四组正式记录均与同一构建的 2,232 个输入和 184 个产物及支持文件匹配。12 个场景共 24 次正常退出，重启后沿用原计划和计费截止时间。12 次模拟请求中有 9 次自动发出，其中 1 笔因用量缺失保持待核对。详见[逐场记录及日志摘要](r402/summary.json)。结论只覆盖本机工程验证，第三方实际收费和真人试用仍待核验。

[R402 用量专项](r402/meter.md)　·　[本机真实模型与回环样本的区别及重跑方法](../usage-audit/README.md)

## 历史结果

[R401 专项通过](r401/report.md)　·　[R401 逐场记录](r401/summary.json)　·　[R401 用量专项](r401/meter.md)　·　[A04 旧版复现](a04/meter.md)

[冻结版 A02 复核报告](a02/report.md)　·　[分项结果和来源摘要](a02/summary.json)

A02 原始组合命令的执行场景在启动阶段失败。修正入口后的独立副本用于定位问题，保留了原业务断言。R401 随构建携带修正，完整复跑后单独记录结果。A02 仍保留原失败记录。所有金额均为回环测试设置的模拟数值。

## 重新核对 R402 和 R401

从仓库根目录执行。保留临时构建及四组测试目录时，可按原始记录重新生成摘要。

```powershell
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/goal-audit/audit.py r402
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/goal-audit/audit.py r401
```

## 重新核对现有 A02 记录

从仓库根目录启动 PowerShell。检查器仅读取构建、源文件、日志和矩阵记录，在本目录相应候选子目录输出 Markdown 和 JSON。需要保留相应临时矩阵副本，汇总文件本身不能还原被清理的原始材料。

```powershell
$root = 'test-results/eastgenesis-r4-20261230'
$check = "$root/goal-audit"
python -B -S -X utf8 "$check/audit.py" a02 --limits ga2l/goal --failure ga2x/goal --objective ga2obj/goal --requirements ga2obj/goal --diagnostic ga2fix --probe ga2probe
```

输出中的 `frozenStatus` 是候选专项结果，`diagnostic` 是修正测试入口的独立副本。检查器正常退出表示核对完成，原始失败会原样保留。脚本会拒绝输入或编译产物摘要不符、日志不匹配、缺少场景、轮次或费用改变等情况。没有原始副本时不能重新采信报告。

## 需要重跑旧版时

以下命令使用新的临时目录，原始 A02 不变。每次更换未使用的标签。第一条只运行旧执行脚本，预期会重现非零退出。其余命令分别运行，以免跳过限额场景。诊断只针对具有旧入口的构建，并检查工作区测试文件恰好只做了这项修正。

```powershell
python -B -S -X utf8 "$root/matrix.py" nx goal --origin a02 --only goal-execution-loopback-required.cjs
python -B -S -X utf8 "$root/matrix.py" nl goal --origin a02 --only goal-limits-loopback-required.cjs
python -B -S -X utf8 "$root/matrix.py" no goal --origin a02 --only tsx:goal-objective-boundary-required.ts npm:test:goal-request-requirements:required
python -B -S -X utf8 "$check/probe.py" a02 np
python -B -S -X utf8 "$check/rerun.py" a02 nf
python -B -S -X utf8 "$check/audit.py" a02 --limits nl/goal --failure nx/goal --objective no/goal --requirements no/goal --diagnostic nf --probe np
```

## 核对后续冻结版

新候选应先完成同版的 `goal`、`core`、`continuity` 和 `full`。目标场景通过原 `npm run test:goal-execution:required` 组合或两项独立脚本均可。若未纳入 `goal`，使用新标签单独运行标题边界及需求测试。参数 `标签/分组` 始终按新候选原始清单逐个核对，不能混用其他构建。

```powershell
$tag = Read-Host '已完成的候选标签'
$extra = Read-Host '未使用的临时副本标签'
python -B -S -X utf8 "$root/matrix.py" $extra goal --origin $tag --only tsx:goal-objective-boundary-required.ts npm:test:goal-request-requirements:required
python -B -S -X utf8 "$check/audit.py" $tag --objective "$extra/goal" --requirements "$extra/goal"
```

标题边界已纳入 `goal` 且 `full` 的需求检查通过时，仅需 `python -B -S -X utf8 "$check/audit.py" $tag`。若执行与限额在两个独立分组，另传 `--execution` 和 `--limits` 指定对应分组。输出仅适用于 GOAL-02 工程复验。
