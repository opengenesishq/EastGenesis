# 目标预算副本不一致时的请求拦截

**修前可复现，修后离线回归通过。** 同一目标下的两个工作项共用 10 美元限额。目标合同仍保留 10 美元时，删除目标记录中的金额，旧代码读取预算时未报错。[修前断言](before.txt)记录了这一例。测试在隔离副本中进行，使用临时数据、模拟时钟和本地请求替身。

[请求校验](../../../src/main/budget/canonical-request-budget.ts)会核对金额、币种和原有的收费截止时间。金额不一致、币种无效或副本损坏时，新请求被拦截，预算视图显示无法核对。旧版无合同记录仍读取目标字段，未填币种按美元处理。金额为零沿用未设金额上限的约定，时间限制继续生效。

[新增测试](../../../scripts/goal-billing-deadline-required.cjs)模拟了 12 种异常。另一个场景中，媒体请求已预留 6 美元，模型请求预留 0.15 美元后合同币种发生变化。模型发送次数为零，自己的预留释放，先前的媒体请求仍能按 1 美元结算一次。

| 隔离副本中的验证命令 | 结果 |
| --- | --- |
| `node --import tsx scripts/goal-billing-deadline-required.cjs` | [19/19](deadline.json) |
| `node scripts/canonical-request-budget-required.mjs` | [12/12](canonical.txt)，含并发、历史与多候选 |
| `node --import tsx scripts/task-budget-projection-required.ts` | [7/7](projection.txt) |
| `node scripts/request-budget-reconciliation-required.mjs` | [41/41](reconciliation.json)，外部连接尝试为零 |
| `node --import tsx scripts/goal-due-inheritance-required.cjs` | [10/10](due.json) |
| 对预算模块入口运行 TypeScript 严格检查 | [无诊断](typecheck.txt) |

[关键源码摘要](source-hashes.json)用于核对测试版本。验证范围为本地预算读取、预留、发送前复查及结算。未调用付费模型，未核实服务商账单或服务端硬上限。其他目标保留各自的预算。
