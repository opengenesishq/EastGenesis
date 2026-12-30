# 项目目标回执与等待期间的状态变化

[第二轮完整复验](runs/fa8c1170c7eb.failed.json)在 `fa8c117` 的项目目标准备中保留 13/15。Windows 在临时文件替换既有提交记录时两次返回 `EPERM`，分别影响历史或快照身份、重复主会话或错误归属检查。两次没有证据表明是哪个进程占用文件，也不能据此推算生产故障率。

## 变更边界

- [提交存储](../../src/main/project-workspace/goal-submission-store.ts)保留原文件、版本和同步接口。首个预留继续使用禁止覆盖的发布方式。更新先对齐原记录，包括会话 ID、启动决定、目标、阶段和修订号。仅修订号相同不足以覆盖。同步迁移入口不做定时等待。
- [生成计划](../../src/main/project-workspace/goal-submission-service.ts)和[直接启动](../../src/main/project-workspace/goal-start-service.ts)继续共用同一目标队列和任务写锁。Windows 的 `rename` 出现 `EPERM` 或 `EBUSY` 时，[持久化模块](../../src/main/durable-file.ts)最多等 10、40、150、500、1,200 毫秒，每次使用同一份已刷盘的临时文件，复查源、目标和业务归属。1.9 秒为请求等待合计，实际耗时还包含调度和文件系统操作。没有重放任务、计划生成、提交输入或模型调用。
- 放置会话前再查活动会话、历史、快照和待处理日志。切换会话归属、关闭窗口对应的任务会话、改变直接任务的查看策略或权限均会中断当前操作。写入就绪回执时比对实际计划 ID、版本和摘要。用户显式重试可取回原计划。
- 对项目归档另做[执行前核对](../../src/main/project-workspace/goal-task-service.ts)。归档使用另一把锁。准备好会话后，即使回执已经落盘，也需核对项目、目标和工作项仍然有效才生成新计划、排队或提交新输入。已接收的凭据仍用于对账。

## 实测和复现

Windows x64、Node 24.21.0，在独立临时资料目录执行。专项使用真实目标、工作项、计划、输入和文件存储，受控会话边界与文件系统故障注入。模拟非 Windows 路径时，Windows 不支持的目录刷盘调用单独隔离，文件刷盘仍为真实操作。没有连接模型。

| 阶段 | 结果与限制 |
| --- | --- |
| 初稿 | 旧版 5/31、第一版 29/31。测试生成第二版计划时漏写变更理由，模拟 POSIX 时在 Windows 上对目录做了不受支持的刷盘。两项都未触达预定条件，不作为修复幅度依据 |
| 相同脚本重跑 | `8d5cfb9` 原始产品通过 7/36，首版修复通过 36/36。脚本 SHA-256 为 `2d42ec5130bd018b2ca81cfb1f36dcf2f4244db1ddab0d6cfb1a4a9febc95f0c`。覆盖两种启动方式各阶段的重复提交、持久拒写与重试、临时文件或目标被替换、权限和归属变化、旧计划回执丢失、非目标错误立即失败 |
| 补入归档 | 创建前、会话已创建后各两种路径。中间版 38/40。在 `session_ready` 发布遇阻时归档，旧行为会继续生成计划或发送输入。补入执行前核对后 40/40，网络调用 0 |
| 原入口 | 项目目标准备 15/15，额外 5 个独立进程各 15/15。直接启动 11/11、提交 12/12、回执迁移 8/8。主进程类型检查通过。单次手工命令曾误写不存在的 `project-goal-task-required.ts`，Node 返回模块未找到，按以下命令调用实际提交入口复验 |

```powershell
node --import tsx scripts/verify-r404-goal-publication.cjs
node --import tsx scripts/project-goal-preparation-required.ts
node --import tsx scripts/project-goal-start-required.ts
node --import tsx scripts/project-goal-submission-required.ts
node --import tsx scripts/submission-receipt-portability-required.ts
```

测试覆盖单个主进程内的多实例排队和模拟外部文件变动。真实应用双窗、真实模型、跨进程非协同写入的最后时隙和突然断电仍需独立验证。测试不会把发布后的变化当作已撤回，也不声称其他 Windows 落盘点已经全部恢复。
