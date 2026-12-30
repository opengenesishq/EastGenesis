# R404 长对话回归

2026 年 12 月 30 日，Windows x64，Node 24.21.0。基线为交接分支 `35bf3d6`。本次只验证本地请求构造、封存记录、压缩与恢复。未使用桌面、模型服务、用户档案或真实工具。

## 验收边界

[原协议](../../handoff/eastgenesis-r4-20261230/context-review/pack-02/protocol.md) 未改动。[R403 新题首轮](../../handoff/eastgenesis-r4-20261230/context-review/pack-02/real-r1/score.json) 仍为 **1/4，字段 17/28，收悉 10/12**。[独立 B1 同题诊断](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/real-b1r1/score.json) 仍为 **3/4，字段 21/28，收悉 12/12**。本次没有新的实模分数，PACK-02 仍需独立复验。

- [原始第三轮拒绝](../../handoff/eastgenesis-r4-20261230/context-review/pack-02/real-r1/ledger.json) 在 16,384 窗口估计 22,677，模型未收到请求。已有记录不能分离每个工具和每条历史的实际字节成本。下表是另建的合成反例。
- [B1 输出截断](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/real-b1r1/length.json) 达到 1,200 输出上限，JSON 不闭合。新检查保证截断仍会报错。未证明模型停止重复或能正确作答。
- [B1 逻辑探针](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/probe-b1.json) 原记录为 122/123。更换负责人的英文指令仍会被摘录。这次未把旧探针重新绑定到新构建。

## 修复与限制

1. 先在 R403 上独立应用 [B1](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/guard.patch)，四个文件初始摘要均与[来源清单](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/input.json)一致。未叠加早期 A1。随后扩展中英文否定、假设、交接与时长检查。明确禁用工具时，收悉语和解释布尔字段不会仅因含动作名而触发本地追问。真正要求执行的后续句仍独立判断。旧包只沿用能按旧词表验证的原句。
2. Chat 构造时先测不带可选工具的完整请求。计入接收方适配、系统要求、原文、索引、JSON 转义和用户的输出上限。若无法保留，逐个尝试之后的完整用户轮次。优先保留满足正常摘要预留的最长尾部，空间紧时核对余量最大的可行边界。实际摘要和最终请求均再次测量。工具只从已允许的集合选取，不新增权限。
3. 修复刚发生首次压缩时漏加字段说明的情况。少量中英文生成段如果同时声称仍有未办事项和全部办结，发送视图将笼统结论标为待核。原包、用户引文、历史存档不改写。该规则不会裁决真实状态，复杂句、同名对象、跨语言转述与早期错误仍可能漏检。

## 本机结果

固定 16,384 窗口和 1,200 输出上限。表中长度指合成填充字符数，合计按最终序列化请求的保守字节估算加输出上限计算。

| 场景 | 修复前 | 本次观察 |
|---|---|---|
| 未决事项只读，12,000 | 工具占位导致误判当前轮过大 | 保留 read_file，合计 16,158 |
| 同组 12,300 | 同上 | 只保留文本，合计 16,114 |
| 同组 13,200 和 17,000 | 原文或当前轮本身无法容纳 | 均在传输前拒绝，摘要和对话请求均为 0 |
| 前轮很长，11,200 | 可保留前一轮 | 仅压缩 2 条，合计 15,106 |
| 前轮很长，12,500 和 13,000 | 先选尾部，后发现生成段或原句放不下 | 压缩完整 4 条，保留两轮经办人记录，合计均为 3,888 |
| 完整工具数组只多 1 字节 | 漏计工具选择与适配参数，仍返回 16,385 | 恰好 16,384 可保留 7 个，超过 1 至 64 字节时按允许范围裁剪 |

运行 `node scripts/verify-r404-context.cjs`。10 组新增检查通过，另复用原 Chat 恢复 26 组、跨协议溢出 5 组。该脚本替身只接管 Electron 的档案路径、测试传输及固定预算样例的系统文本，使用真实引擎、账本、适配和流解析。重新创建引擎不等于实机冷重启。首次开发测试漏设本地追问的 localOnly 标记，引用数为 0。按真实路径补齐模拟事件后，再核对本地助手回复及引用，未改生产权限。

主进程类型检查通过。以下原有纯 Node 检查全部退出 0。对于未安装 Electron 可执行文件的环境，仅在离线测试进程设置覆盖路径，避免 npm 模块导入时自动下载。首次单独运行延迟决策脚本时触发下载提示，已中止，随后隔离复验。

```powershell
node scripts/verify-r404-context.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
$original = $env:ELECTRON_OVERRIDE_DIST_PATH
try {
  $env:ELECTRON_OVERRIDE_DIST_PATH = Join-Path (Get-Location) 'tmp/r404/offline-no-electron'
  foreach ($test in 'source-revisions','review-boundaries','revision-language','decision-sources','choice-scope','local-decision','refusal-identity','deferred-choice') {
    node --import tsx "scripts/context-$test-required.cjs"
    if ($LASTEXITCODE) { throw $test }
  }
} finally { $env:ELECTRON_OVERRIDE_DIST_PATH = $original }
```

后续应在冻结构建与独立题库上分开记录原文留存、实际推理、动作执行和两次冷重启。继续保留首次失败、输出截断和所有未到达阶段的分母。实模、GPU、真人测试及付费调用均未纳入本次结果。
