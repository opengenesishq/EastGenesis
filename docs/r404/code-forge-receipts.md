# Code Forge 验证回执的首次发布

## 问题和复现边界

同一会话、Run 和工具调用的冻结验证记录只能有一份。正常的 `openaiTools.runBash` 会在数据生命周期锁内复核任务仍有效再调用 `finishCodeForgeVerification`。锁内调用应当串行，这次单独验证的是另一个文件写入者未参与同一把锁时的行为。

[回归脚本](../../scripts/verify-r404-code-forge-receipts.cjs)用两个 Node 工作线程、同一个临时数据目录和相同调用身份。两个写入者都先完成存在性检查、临时文件写入和同步，再让失败结果先发布，成功结果后发布。脚本保留真实的写入、校验、摘要、回执读取和审计代码，只把源码版本观察替换为可变的本地样本，并在文件操作边界控制顺序或注入故障。命令记录和事件均为合成数据，不执行命令，不启动应用，也不访问真实项目或用户档案。

| 观察 | 修复前 `917f1b67f41e` | 修复后 |
| --- | --- | --- |
| 后发写入 | 覆盖首份，未报错 | 返回已有记录冲突，保留底层 `EEXIST` |
| 首份失败记录与原始事件对账 | `skipped` | `failed` |
| 后发成功记录与对应事件对账 | `passed` | `skipped` |
| 检查后有外来文件先占用目标 | 被覆盖 | 字节原样保留 |
| 最终 20 项要求 | 12/20 | 10 轮均为 20/20 |

首轮脚本为 18 项，修复前 10/18，修复后 18/18。随后追加损坏记录和未知错误两项，旧版与新版都按最终 20 项重测。旧版 8 项不符合预期，其中 3 项专门约束硬链接策略和故障行为，不应把 8 项视为 8 个独立产品缺陷。

## 修复与限制

[发布入口](../../src/main/code-forge/verification-evidence.ts)仍先检查目标，最终提交使用原 [durable-file](../../src/main/durable-file.ts) 的 `replace: false`。同目录临时文件完成同步后，以排他硬链接创建最终路径。只将 `link` 抛出的 `EEXIST` 映射为已有回执，并保留原错误为 `cause`。不支持硬链接时报告失败，不退回覆盖写。缺少错误码及其他操作抛出的 `EEXIST` 原样交给上层。

硬链接已发布、清理临时名失败时，最终文件保持可读，重试仍无法覆盖。测试中的单次 `unlink` 故障通过原清理分支移除临时文件，调用者仍收到第一次异常。没有改动命令执行权限、生命周期锁、记录格式、读取或审计判定。不同 Run 正常保存，跨会话借用、来源变化、损坏记录、修改事件和缺失 Effect 均被拒绝。

此处只验证本地文件系统下的排他发布与特定故障。未覆盖断电、崩溃后临时名清扫、目录或临时源文件遭外部替换、无硬链接能力的真实卷以及原生命令执行全链路。清单将本项标为委托发布、恢复待验证。原有 9 个缺口保留在[首次审查记录](durable-inventory.md)，当前还有 8 个。

## 复验

```powershell
node scripts/verify-r404-code-forge-receipts.cjs --before
node scripts/verify-r404-code-forge-receipts.cjs
node scripts/durable-write-inventory-required.mjs
node scripts/verify-r404-durable-inventory.mjs
node scripts/effect-entry-inventory-required.mjs
node scripts/studio-delivery-audit-required.mjs
node scripts/verify-r404-draft-storage.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
```

`--before` 只读加载指定旧提交的两个模块，预期退出码为 1。Windows、Node 24.21.0 上最终版本 10 次独立运行耗时依次为 281、250、244、251、248、234、237、240、243、235 毫秒。原清单 13/13、独立归属 16/16、Effect 入口 11/11、工作室交付审计 5/5、既有写入及草稿回执 48/48，Node 类型检查通过。未启动 Electron 原生审计。
