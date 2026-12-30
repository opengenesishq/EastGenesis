# 计划批准、接收方与最后一次决定

2026 年 12 月 30 日，Windows x64、Node 24.21.0。与[双页面的计划复核](plan.md)分开执行。保留 PLAN-01、APR-01、GOAL-01 的原始验收状态。

## 问题与用户可见的变化

当本地计划第一次绑定模型时，已有检查会验证那次选择。普通连接没有该标记。旧实现只需相同计划版本和摘要，批准后的连接、模型或授权账号发生变化，主进程仍可能认可旧批准。另一类错误发生在两个窗口先后撤销再批准同一版，旧点击会意外作用在新决定上。

- [计划协调器](../../src/main/task/task-plan-session-coordinator.ts)在查看时提供临时摘要，审批时独立计算。在检查目标、投影工作项、写入账本与派发前分别核对。仅使用主进程计算的值写入[不可变审批事件](../../src/main/task/task-plan-contract-store.ts)。随意在输入里添加同名字段不会改变记录。
- [接收方检查](../../src/main/task/task-plan-recipient.ts)覆盖会话创建时间、项目与任务绑定、选定策略、执行器、模型、连接代次与修订、配置的密钥标识、授权账号及有效目标。持久化与页面预览均只带摘要，不附加地址、密钥、令牌或原始配置。批量读取连接身份时对照一次存储快照，逐个核对授权池。
- 锁定模型只关联相应连接。优先路由包含顺序和备选。全局自动选择关联可用连接及模型目录，运行时可以在相同目录内重新选择。显示名称、预算、短期健康观测及上一轮路由结果不单独使批准失效。连接配置或目录改变时可能需要重新审批。每次外发原有的权限、预算和资料检查继续执行。
- [计划面板](../../src/renderer/src/components/experience/TaskPlanWorkbench.tsx)随点击带上所见的最后一条决定编号和可用的预览摘要。发起执行时改用刚收到的批准事件编号。旧调用方未传可选字段时仍由主进程核对已批准的配置和异步期间的事件变化，但无法判断客户端此前看到哪条决定。切换执行策略也会异步写入，[会话管理器](../../src/main/sessionManager.ts)返回后再核对批准事件。
- 已存档的旧批准缺乏接收方时可以查看和撤销，执行前需重新批准。接收方变更时同样需要先撤销再核对。失联允许查看、撤销与刷新。刷新不会批准或派发任务。没有连接的本地规划仍可保留本地批准，执行仍受首次绑定规则约束。
- 如果外部变化发生在工作项投影或写入批准之后，本轮可能留下已投影的工作项或需要重新核对的批准。它们不构成派发回执。没有回滚已完成的外部动作。

## 实测

| 入口与边界 | 结果 |
| --- | --- |
| [真实私有计划、工作流账本和内存模型目录](../../scripts/verify-r404-plan-recipient.cjs) | 在 `65758f7` 冻结导出目录核对 4,513 份文件，加入同一测试脚本，旧版 3/37。当前 37/37，网络 0。含新字段、拒绝条件和正例，不能当作 34 个线上事故 |
| [真实 IPC 处理器、主进程、临时连接和批准](../../scripts/verify-r404-plan-host.cjs) | 派发边界由计数器替代。中间版 11/12，整个脚本触发两次派发。补齐保存执行模式后的复核，12/12，仅有效并发请求合并为一次，网络 0 |
| [两个离线页面](../../scripts/verify-r404-plan.mjs) | 原 35 个场景复测 86/86，原按压与键盘 31/31、14/14，长按 Enter 只批准一次。另加[中英文接收方提示与事件编号传递](../../scripts/verify-r404-plan-review.mjs)14 项。由内存桥模拟不同主进程响应 |
| 原检查 | 本地计划派发 14 项、首次绑定、连接身份轮换、目标和要求修订、计划合同 15 项、组织模板、迁移 15 项、Mission 生产计划 12 项及执行源 8 项通过。调度管理器 33 项、Council 4 项通过。主进程及渲染进程类型检查通过 |

首次运行主进程脚本的撤销用例过晚订阅被拒绝的 Promise，Node 提前退出。把拒绝断言移至开始审批的同一步，得到上表 11/12。该问题与后续派发缺陷分别处理。

历史测试的 `local-plan-first-binding-required` 和 `council-lifecycle-required` 从类中单取清理方法，缺少新的 `hasStoppedDag`，均抛出 TypeError。补入类中的真实方法，并新增停止后保留父快照、下一 Run 可清理两项。`mission-execution-source-required` 通过空原型实例模拟管理器，缺少停止代次表，首次读取失败。改用真实构造器，按实际归属登记子会话，让子计划和重批走协调器，先断言修改目标前子计划确实可执行。保留所有原拒绝与成功断言。

## 复跑入口

`EG_CHROME` 需指向本机的无界面浏览器。其余检查仅使用本机独立档案。无真实系统窗口、原生按键或模型请求，未在两扇安装版窗口中连续跑完全链路。

```powershell
node --import tsx scripts/verify-r404-plan-recipient.cjs
node --import tsx scripts/verify-r404-plan-host.cjs
node scripts/verify-r404-plan.mjs
node --import tsx scripts/local-plan-first-binding-required.cjs
node --import tsx scripts/local-plan-dispatch-required.cjs
node scripts/council-lifecycle-required.mjs
node scripts/mission-execution-source-required.mjs
node --import tsx scripts/plan-confirmation-contract-required.mjs
```
