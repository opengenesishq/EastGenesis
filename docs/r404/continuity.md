# R404 上下文连续性复验

2026 年 12 月 30 日，Windows x64，Node 24.21.0。沿用[前一轮摘要与预算修复](context.md)后的工作树，新增四进程合成试验和独立长度反例。**模型准确率未复验。** [交接版新题](../../handoff/eastgenesis-r4-20261230/context-review/pack-02/real-r1/score.json)仍为 1/4，[B1 同题诊断](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/real-b1r1/score.json)仍为 3/4。PACK-01、PACK-02 的原验收条件和状态均未修改。

## 对照结果

| 检查 | 修复前 | 修复后 |
| --- | ---: | ---: |
| [归档 B1 纯逻辑探针](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/probe.cjs) | 122/123 | 123/123 |
| [新建多进程与跨协议场景](../../scripts/verify-r404-continuity.cjs) | 16/25 | 25/25 |
| [单独的字符边界场景](../../scripts/verify-r404-continuity-limits.cjs) | 5/13 | 13/13 |

[旧探针记录](../../handoff/eastgenesis-r4-20261230/context-review/pack-02-evidence/probe-b1.json)唯一未通过的是把一条未指定接任人的英文换岗请求识别成已发生的变更。本轮在专用临时目录按实际载入的 11 个源码文件生成输入登记，核对探针字节及全部题目、分组、预期与归档一致。结果只代表这组源码，未重建 B1，也不替换原记录。修前、修后源码子集 SHA-256 分别为 `fdcc600415c3427e47461352541af2ca89fbac202c92b55a9a6b744686d5b124`、`edf1f5808cf2410fd8ee6774b8e12e7b150458f6bf206aaf7dfb19648e19c0ed`。

开发首轮 24 组中 10 组失败，含一处夹具错误。四句争议各有原文摘录，脚本误按单条整段查找。随后逐句核对全部四句，另加旧词表回验，产品改动前重跑得到 16/25。表中前后使用同一脚本。独立的 13 项随后针对换行、超长元数据及字符截断建立修前对照。

## 实际观察

1. **两轮压缩和三次重载。** 四个独立 Node 进程共用临时账本。首轮把金额、中文禁令、未决事项分放在长文首中尾。第二轮更正金额，报告换岗及待定选项。第三进程读回两组原话，并核对工具调用及对应回执各一次。本地澄清、路由拒绝的草稿和原始工具内容未混入。摘要的矛盾状态在构造请求时标为待核，磁盘原记录保持原样。
2. **旧摘录排序。** [摘录拼装](../../src/main/agent/context-source-quotes.ts)以前用映射表收集旧行，会接受重复或倒序的序号。现在先复用严格的有序校验，再逐条与真实账本核对。旧词表能验证的既有摘录继续保留，不补写当时未选中的内容。
3. **换岗与操作。** [变更识别](../../src/main/agent/context-revisions.ts)区分未指定接任人的换岗请求、假设、禁止及已发生的交接。此前等用户裁定期间，五条中英文替换请求均被分到只读检查，写工具已被禁用，仍可能向模型发请求。[本地决策检查](../../src/main/agent/context-choice-state.ts)现在先暂停替换操作。新接收者看不到被裁掉的争议时，可信账本仍要求本地澄清。仅口述禁止、引用句和说明方法不触发该动作。
4. **跨协议边界。** 第四进程切换模型并走 Responses。接收者没有继承旧模型的自由摘要，长消息尾部也不会被追加到裁剪后的正文。本地日志保留被裁剪的事件序号。[回放器](../../src/main/conversation-ledger-replay.ts)现在同时向接收者标明历史不完整及须核对约束，不携带省略内容或序号。另以 OpenAI 到 Anthropic 的纯文本交接校验器验证 4,000 字符末尾的限制完整保留，4,001 字符及账本被改动时拒绝交接。未向实际服务发送。
5. **容量。** 16,000 字符的单轮及 48,000 字符的历史正文上限现在计入换行分隔符，固定说明另计。恰好到界的样本完整保留。多 1 字符时保留最初问题和最近完整片段，或舍弃最旧整轮。截断不会切开 UTF-16 代理对，助手文本、历史摘要说明及工具参数的裁剪也会留痕。截断后又被舍弃的同一片段只计一次。异常长的附件元数据不会挤掉问题。

## 请求与限制

测试使用生产账本、摘要包、适配器及流式响应解析，替换 Electron 档案路径和网络传输。系统提示及模型输出为固定合成文本，工具执行入口一旦被调用即报错。以下为到达测试传输层的 10 份请求，数字为完整序列化输入字节保守估算加显式输出额度。

| 场景 | 窗口 | 实测合计 |
| --- | ---: | --- |
| 首次压缩与 Chat | 16,384 | 15,682、8,746、1,997 |
| 二次压缩与 Chat | 16,384 | 15,682、9,441、2,511 |
| 同接收者再次恢复 | 16,384 | 3,162 |
| 切换模型并用 Responses | 65,536 | 10,567 |
| 原文摘录已超出容量 | 8,192 | 无请求 |
| 模拟回传异常大的摘要 | 8,192 | 两段摘要 7,490、6,039，无最终对话请求 |

这证明本地组装、拒绝和权限判断的行为。截断后的接收者仍看不到隐藏原文，警告本身不能保证模型遵守，也不代表所有旧指令都已失效。旧目标适用性、真实语义准确性、实际执行一次及桌面冷重启仍需独立验收。

## 复验入口

```powershell
node scripts/verify-r404-continuity.cjs
node scripts/verify-r404-continuity-limits.cjs
node scripts/verify-r404-context.cjs
node scripts/session-model-handoff-required.mjs
node scripts/completed-tool-handoff-required.mjs
node scripts/context-source-projection-required.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
```

以上命令和[前轮记录](context.md)的 8 个纯 Node 入口均通过。模型交接与已完成工具交接各 8/8，实际组装投影 142 项。原始本机临时记录为 `tmp/r404/continuity-{before,calibrated-before,after,limits-before,limits-after,regressions}.json`，不随仓库同步。
