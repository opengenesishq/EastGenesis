# 并发请求与冷却期的恢复试探

2026 年 12 月 30 日，Windows x64、Node 24.21.0。两组检查使用同一版的旧产品归档 `5426ca441dc0413b9aabcd52b7de718c72eabcbd`。核对了 4,576 份受控文件，归档摘要 `6345ba3e29b7534294a518bea3a8afccdcc847e5dce6912cdbbe56e847018547`。新脚本与仅导出原路由夹具的适配器在核对后复制到临时目录。

| 检查 | 旧版 | 本次 |
| --- | ---: | ---: |
| [状态、取消、跨进程恢复](../../scripts/verify-r404-circuit.cjs) | 5/25 | 25/25 |
| [三个原生协议及本地网关](../../scripts/verify-r404-circuit-runtime.cjs) | 32/49 | 49/49 |

## 为什么会提前解除冷却

一个对话仍在等待回复，另一个请求已使同一连接进入冷却。在旧版中，先前对话的迟到成功可直接使连接进入半开状态。若此时已有恢复试探在运行，迟到成功还可替它记一次成功，旧请求的取消也能清除正在使用的名额。网关拒绝并发请求后，会把本机拒绝算作服务商失败，重新开始冷却，最后再释放别人的试探名额。这五种情况在 Chat、Responses、Messages 及网关共触发了 17 个断言失败。

[状态登记](../../src/main/provider/circuit-ownership.ts)在内存中关联每次准入、实际健康记录和当时的熔断状态。每次切换状态都会开启新一轮。只有当前轮被准入的尝试能改变恢复进度。一轮之前的成功或失败仍计入同一连接的累计次数。重复结算、未准入、已取消、切换资料目录后收到的旧通知都不能触碰现有试探。真实费用、请求尝试账本和回复分开处理。

[Chat 与 Responses](../../src/main/openaiEngine.ts)、[Messages](../../src/main/anthropicEngine.ts)和[网关](../../src/main/provider/providerGatewayService.ts)分别在准入与结束时交还同一个标识。网关中，未获试探名额的并发请求返回 503，保留本地请求记录，只有第一个请求到达模拟上游。网关测试使用 Node 内存流，未开监听端口。普通探测、重试上限、凭据选择、外发约束与费用判定均沿用原策略。

## 复验边界

先启动真实引擎，拦截传输使其等待，再向[健康记录](../../src/main/providerHealth.ts)写入另一请求的合成 503 故障。分别核对超时前完成、已有试探时完成、已有试探时取消和正常试探。三协议每个场景均只有一次出站准备和一份尝试记录。无对外网络。独立 Node 进程用临时目录从磁盘读回冷却时间，检查 59,999 毫秒与 60,000 毫秒边界。仅在显式请求时试探。该对照没有等待真实服务恢复。

原有路由 45 项、等待与记账 21 项、原恢复入口 7 项、尝试记账 143 项（26 次尝试与 52 个事件）、账单对照 43 项、冻结续聊 27 项、凭据选择 20 项、原项目资料 39 项和来源投影 142 项也已复测。另通过凭据轮换、能力卡和主进程类型检查。

```powershell
node --import tsx scripts/verify-r404-circuit.cjs
node --import tsx scripts/verify-r404-circuit-runtime.cjs
node --import tsx scripts/verify-r404-routing.cjs
node --import tsx scripts/verify-r404-routing-wait.cjs
node scripts/session-routing-recovery-required.mjs
node scripts/model-attempt-usage-required.mjs
node scripts/request-budget-reconciliation-required.mjs
```

ROUTE-01 原约束不变。进程内并发试探和单次健康记录重读仅覆盖该项的一部分。实际应用重开、跨主进程并发、原服务真实恢复、新凭据与费用均需另验。现有健康文件写入失败仍可能导致重启后读到旧值。
