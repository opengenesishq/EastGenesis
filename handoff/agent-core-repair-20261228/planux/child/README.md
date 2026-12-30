# 修订后已批准的子任务授权 · 2026 年 12 月 28 日

**已复现并修复。** 父会话已批准第二版，子任务也有对应的工作项，但没有自己的计划。原逻辑在读到目标修订事件后，先把子任务判成“要求已更新”，尚未核对父计划。相同的隔离断言从 [修复前拒绝](before.log) 转为 [修复后放行](after.log)。

本次补充检查发生在前一轮 Electron 证据归档之后。[两份源码的校验值](source-sha256.json) 只对应本补充复验。

- 修订子任务必须属于执行中的直接父计划。核对当前批准版本、摘要、修订事件、合同摘要、项目、目标、父工作项和子工作项，进一步比对派发编号、步骤编号与角色。
- 计划和执行归属在异步读取期间发生变化会阻断授权。工具审批、外发范围和付费权限保持原有规则。
- [修订测试 6/6](session-requirement-revision.log) 覆盖批准后精确命中、父仍在规划、缺少父会话、项目或目标错误、缺失或错配的工作项、步骤、角色及派发、授权过程中更换步骤、撤销、复用工作项的旧版计划、冒用兄弟步骤和再次修订。
- [目标修订 5/5](session-goal-revision.log)、[模板编排 12/12](mission-task-plan-production.json)、[职责映射](task-plan-institutions.log)、[自动计划](automatic-task-plan.log) 和 [目标要求](goal-request-requirements.log) 通过。Node 工程与另外纳入本次回归脚本的严格 TypeScript 检查均退出 0。

在隔离副本运行 `node --import tsx scripts/session-requirement-revision-required.ts` 可复验。测试使用实际项目、工作项、计划、审批、修订及持久化记录，构造本地父子会话并调用生产授权函数。没有请求模型、调用外部工具或验证真实任务交付。
