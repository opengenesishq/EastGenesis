# R404 主进程文件写入清单

## 结果与边界

2026-12-30 首次运行原门禁失败，报告为 `test-results/durable-write-inventory/2026-12-30T08-08-43-656Z/report.json`。原注册表有 112 项。用同一扫描器检查交接提交 `35bf3d6` 的源码副本和当时的工作树，两者均发现 148 个模块、41 个未登记、5 个过期，涉及路径完全相同。副本中 1,005 个 `src/main` 文件均已对照交接提交的 Git 对象校验。

本轮只改[注册表](../../scripts/durable-write-registry.mjs)，未修改[原扫描器](../../scripts/lib/durable-write-inventory.mjs)、[门禁或负例](../../scripts/durable-write-inventory-required.mjs)。另有 R404 新增的 Git 预演文件，单独登记。原门禁在 `917f1b67f41e` 加本轮工作树通过 13 项，含原 6 个反例。报告为 `test-results/durable-write-inventory/2026-12-30T08-22-21-840Z/report.json`。

| 指标 | 当次结果 |
| --- | --- |
| 注册与扫描 | 149 个模块，677 处调用，未登记和过期均为 0 |
| 已实现、恢复能力待验证 | 111 |
| 明确豁免 | 29 |
| 恢复缺口 | 9，含 3 个格式版本缺口 |
| 已独立验证恢复 | 0 |
| 门禁状态 | `inventoryStatus=complete`，`requirementStatus=open` |

调用位置包括创建目录、改权限、删除、文件发布等。静态扫描无法证明断电后内容可读、多个文件同步提交或清理操作可重入。并行修改中的既有写入路径维持原记录，后续合并仍需重扫。

## 交接时缺失的 41 项

下表路径相对 `src/main/`，省略 `.ts`。每个入口均有独立的实际格式、策略、负责人文件和理由。完整字段可用原门禁输出的 `writers[].contract` 核查。

| 用途 | 数量 | 模块 |
| --- | ---: | --- |
| 会话、已读、知识和设置 | 9 | `activity/activity-read-store`、`agent/context-pack-persistence`、`browser-management/store`、`ipc/knowledge-handlers`、`memory/memory-retention`、`migration-subscriptions`、`routines/routine-inbox-read-store`、`side-chat/side-chat-store`、`sites/local-site-catalog` |
| 权限和归属 | 6 | `git/worktree-pr-draft-store`、`mcp/mcp-oauth-store`、`permission/preparation-permission-store`、`permission/task-execution-authority-store`、`task-handoff/ownership-store`、`temporary-task/temporary-task-service` |
| 状态迁移及清除 | 4 | `data-lifecycle/` 下的 `context-pack-files`、`preparation-data-files`、`preparation-portability`、`task-execution-authority-data-files` |
| 提交回执及多阶段操作日志 | 10 | `data-lifecycle/submission-receipt-files`、`data-lifecycle/submission-receipt-portability`、`git/pull-request-workspace-service`、`plugin/catalog-files`、`plugin/catalog-service`、`project-workspace/goal-submission-store`、`sites/local-dev-server-service`、`task/session-input-service`、`temporary-task/profile-store`、`workspace-handoff` |
| 只保留必要元数据的审计 | 2 | `code-forge/verification-evidence`、`voice-input/usage` |
| 用户文件和工作区变更 | 7 | `browser-management/downloads`、`external-browser-cdp`、`git/workspace-handoff-files`、`ipc/composer-review-handlers`、`ipc/feedback-handlers`、`media/media-files`、`plugin/catalog-archive` |
| 运行期管道和临时预览 | 3 | `launcher` 的 3 号描述符连接 Windows 父进程管道，`sites/local-site-preview` 和 `sites/site-deployment-snapshot` 仅管理可重建的预览副本 |

上述 41 个入口中，29 个已实现待验证，9 个保留缺口，仅 3 个有运行期豁免。临时任务中的密钥配置、生命周期标记和返回路径给调用者的截图均保留独立归属。清除操作中的四个辅助模块由 `project-session-purge` 负责，旧媒体清理由 `project-deletion-coordinator` 负责。委托给清除流程仅说明恢复责任，逐文件删除仍可能中断。准备材料导入、回执导入和用户另存草稿均走 `durable-file` 的 `replace: false` 硬链接发布。

旧表中的 `media/media-ffmpeg.ts`、`media/media-provider-runtime.ts`、`media/media-runtime.ts`、`remote/store.ts`、`vendorIcons.ts` 在交接提交和当前源码均不存在，移除的只有过期登记。

**另列 R404 新增的 1 项**。Git 预演的 `git/hunk-text-rules.ts` 仅在 `createGitScratch('discard-hunk')` 目录以 `wx` 和 `0600` 写入 `checkout-attributes`。调用方在 `finally` 删除预演目录。此豁免仅限该临时配置，不涵盖 Git 对项目的实际变更。

## 首次登记时的 9 个缺口及验证方向

| 路径 | 原因与下一项验证 |
| --- | --- |
| `code-forge/verification-evidence.ts` | 已存在检查和可覆盖式发布之间存在竞争窗口。应在检查后写入抢先回执，核对首次发布的字节、失败清理和重放。 |
| `ipc/knowledge-handlers.ts` | 会话文档含用户提交的原文，裸数组没有版本，临时文件未同步。需验证旧数据兼容、中断恢复和并发清空。 |
| `mcp/mcp-oauth-store.ts` | 私有临时文件未同步，读取失败可使授权记录不可恢复。需在隔离目录验证撤销失败、坏记录与重启，避免错误恢复旧授权。 |
| `workspace-handoff.ts` | 交接日志有版本，查找指针没有版本且单独发布。需在两次写入之间模拟中断，检查发现和重放。 |
| `browser-management/store.ts` | 偏好修订号无法替代数据格式版本，历史和下载也为裸数组。需测试旧记录、损坏文件和跨文件恢复。 |
| `browser-management/downloads.ts` | 排他复制仍可能留下半份下载，需验证中断时保留既有目标与清理归属。 |
| `external-browser-cdp.ts` | 截图路径可在请求结束后存留，应确认所有消费者的使用期限和清理责任。 |
| `plugin/catalog-archive.ts` | 逐个文件排他解压，崩溃后可能遗留部分目录。需验证重新准备时的识别和清除。 |
| `plugin/catalog-service.ts` | 下载包和准备记录分开发布，需验证网络中断或进程退出后拒绝不完整包。 |

## 本地复核

在有交接提交的工作树中，使用 Node 24 运行下列命令。第二项仅通过 Git 读取旧树与旧注册表，不执行旧代码。

```powershell
node scripts/durable-write-inventory-required.mjs
node scripts/verify-r404-durable-inventory.mjs
```

[新增检查](../../scripts/verify-r404-durable-inventory.mjs)共 16 项，含 7 项反例。它另行核对调用者、排他发布、临时豁免和 Git 目录归属，拒绝把真实数据标成临时文件、填错委托、把普通改名说成已同步、凭空提升恢复等级或将预演配置写回项目。此结果不覆盖设备断电、崩溃后真实重启及人工验收。

## 后续修复

首次登记提交 `6c44b27` 保留了 9 个缺口。[Code Forge 验证回执](code-forge-receipts.md)改为排他发布后，原门禁在 `test-results/durable-write-inventory/2026-12-30T08-26-00-015Z/report.json` 再次通过 13 项。归属检查也通过 16 项，并新增对回执委托路径的核对。仍有 149 个模块、677 处调用。112 项已实现待验证、29 项豁免、8 个缺口，含原 3 个格式版本缺口，0 项标记为已验证恢复，`requirementStatus=open`。

[会话知识原文](knowledge-storage.md)保留兼容数组，以 v1 绑定文件记录会话、版本和内容摘要。原门禁在 `test-results/durable-write-inventory/2026-12-30T08-52-58-653Z/report.json` 通过 13 项，独立归属检查通过 16 项。新统计为 149 个模块、679 处调用，113 项已实现待验证、29 项豁免、7 个缺口，含 2 个格式版本缺口。没有提升任何记录到 `verified`，恢复要求仍为 `open`。旧数组缺少内嵌身份，首次授权修改之前保留此限制。

[连接健康记录](health-history.md)改用现有写入器，同步路径的首次登记为 149 个模块、681 处调用。后台保存独立到 `provider/health-history.ts` 后，原门禁在 `test-results/durable-write-inventory/2026-12-30T10-16-27-601Z/report.json` 复核 149 个模块、682 处调用，13 个检查通过。归属检查通过 16 项。113 个实现待验证、29 个豁免和 7 个缺口均未变更。
