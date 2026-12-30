# 任务策略、计划与目标基线

本页是分项开发复核。初始交接仍以[原验收条件](../../handoff/eastgenesis-r4-20261230/current.csv)为准。运行环境为 Windows x64 和 Node 24.21.0。没有打开安装版或使用外部模型。

| 范围 | 实际检查 | 不能据此确认 |
| --- | --- | --- |
| MODE-01 | [首页和独立窗口策略脚本](../../scripts/welcome-task-strategy-required.mjs)在无界面浏览器验证 25 个场景、24 组默认策略和限制、11 个本地回执及草稿情形 | 真实输入法、原生窗口切换、安装版系统权限 |
| PLAN-01 | [原计划合同检查](../../scripts/plan-confirmation-contract-required.mjs) 15 项通过 | 两个独立应用窗口争用同一批准及撤回，过程中变更连接 |
| GOAL-01 | [原目标修订](../../scripts/session-goal-revision-required.ts)运行到第 5 个成功标记。覆盖目标替换、验收条件、旧版拒绝、重启后旧请求、未知结果与导入 | 修订生成失败后两窗同步的完整体验 |
| GOAL-02 | [目标继续](../../scripts/goal-continuation-required.ts)30/30，[截止时间继承](../../scripts/goal-due-inheritance-required.cjs)10 项，[目标边界](../../scripts/goal-objective-boundary-required.ts)6/6，[需求提取](../../scripts/goal-request-requirements-required.ts)通过 | 父任务真实重发的路由错误、供应商账单与进程退出后的外部结果 |
| 项目准备 | [提交](../../scripts/project-goal-submission-required.ts)12 项、[启动](../../scripts/project-goal-start-required.ts)11/11、[准备](../../scripts/project-goal-preparation-required.ts)15/15 | 完整的长周期无人值守任务 |
| CTX-04 | [压缩包持久化](../../scripts/context-pack-persistence-required.ts)保存、重启读回和篡改拒绝，[生命周期](../../scripts/context-pack-lifecycle-required.ts)9 项 | 真实用户数据迁移、跨设备恢复与断电恢复 |

项目提交、启动和准备，截止时间、目标边界和需求提取，以及两项压缩包检查在 `36360e2` 独立导出目录执行，导出时核对 4,480 个文件。其余项目按当时的工作区分开运行。依赖 Electron 实际应用窗口的脚本未执行。原任务图停止、超时及重新审批另见[多 Agent 回执](parallel.md)。

## 复核入口

查看 [R404 检查清单](../../scripts/r404/suites.mjs)。下列命令先列出范围，再运行规划和上下文检查。无界面页面检查需要预先配置 `EG_CHROME`，见[复验说明](verification.md)。完整复验另外包含所有浏览器组。

```powershell
npm run test:r404 -- --group planning --group context --extended --list
npm run test:r404 -- --group planning --group context --extended
```

## 第六次源码快照中的目标修订中断

固定源码 `e835f9e4` 的 `session-goal-revision-required` 在第三个成功标记后以 1 退出。第 103 行的通用应用路径遇到“请在原任务的定时计划中核对本次补充”。[手动应用保护](goal-dispatch.md)在 `2efb0a21` 增加了从原计划恢复已排队任务的要求，测试使用的精简运行时没有提供 `resumeScheduled`。故障时发送数为零，不能用这个结果证明未知派发已被核对。

本次只向[测试运行时](../../scripts/session-goal-revision-required.ts)增加六行。先确认缺少协调器时明确拒绝、发送数为零、原输入仍在排队，再按[主进程的路径](../../src/main/task/session-input-runtime.ts)调用同一份 `RoutineHeartbeatService.resumeInput`。旧文档中的所有断言和 5 个成功标记逐行保留。未提供任何跳过检查的派发回调。单独复跑得到全部 5 个标记，包括未知结果只发送一次和目标导入核对。另跑 `verify-r404-goal-dispatch.cjs` 19/19，网络 0、采集器错误 0。第六次快照的结果保持失败。此处的模拟发送没有接触真实模型、系统定时服务或外部账单。
