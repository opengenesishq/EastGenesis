# 快速关闭会话时的最终用量记录

[五个场景](desktop-close-protocol.md)于 `0d3318c8` 固定。[逐项判定和代码摘要](desktop-close-results.json)保留相同脚本执行前后的原始结果。只使用本机合成模型输出和临时档案，不代表实际账单或客户验收。

## 为何会丢记录

在[撤权复核](desktop-revoke-protocol.md)中，任务发出终态，动作回执已经写入并能从历史读取。此时关闭任务，仍可能得到 `Supervisor accounting failed`，原因是 `strict task snapshot barrier lost active session`。第一批共享档案中 14 个抵达审批的任务，快速关闭后都没能在监督账本找到终态对应的用量事件。其中第一次撤权已留下取消回执，合成用量为 10 个输入、8 个输出，监督账本却仍显示运行中且记录为 0 轮。

[会话管理器](../../src/main/sessionManager.ts)的终态事件会把严格快照与用量写入加入[该会话的观察队列](../../src/main/session-supervisor-runtime.ts)。原关闭流程已等待执行器、子任务和工作流，随后便可删除快照和会话。最后一项观察若未开始，取快照时已找不到所属会话。修改后，关闭时等本会话已排队的观察结束，随后才移除会话和对应的运行记录。其他会话的观察不参与等待。未改发送、审批、用量计算、失败重试或外部动作逻辑。

## 同题结果

| 关闭路径 | 原版 | 修复后 |
| --- | --- | --- |
| 先明确等观察完毕 | 通过 | 通过 |
| 正常收到终态立即关闭 | 会话已丢失 | cancelled，1 轮，10/8 |
| 终态观察延迟，两次并发关闭 | 会话提前移除 | 同一关闭请求，cancelled，1 轮，10/8 |
| 其他会话的观察被阻塞 | 会话已丢失 | 无需等其他会话，cancelled，1 轮，10/8 |
| 故意令最后一次严格快照失败 | 关闭返回时后台工作仍未结束 | 异常仍可查，未虚构成功或用量，队列已退出 |

原版 1/5，修复后 5/5。四个正常写入的场景都只记录一次终态事件。按相同事件编号核对第二次，修订和轮数均未增加。每例均有一次模拟模型传输、一次待批，撤权后零次记录桥写入。无真实桌面、操作系统输入、外联或付费。

**最后一个场景仍缺账。** 这是故意注入的 `synthetic final observation fault`，日志中应出现一次。此场景通过仅指明确失败、无虚构用量且能结束等待。修复后读回监督状态仍可能为 `running`，显示 0 轮。不能据此认为请求没有发生、实际费用为零或重启后一定能恢复。

## 入口

```powershell
node scripts/verify-r404-desktop-close.cjs
```

Windows，Node 24，原锁依赖。脚本调用[实际撤权流程](../../scripts/verify-r404-desktop-revoke.cjs)，再通过独立的监督账本实例读取终态。末行 JSON 为 `passed=total=5`、`failed=[]`，`blocked.network`、`blocked.subprocess`、`blocked.unexpected` 均为零。当前版不需要 Git。旧版复验需保留三份脚本并使用上表原版产品文件。

原始目录为 `tmp/r404/desktop-revoke-Z09qls` 和 `tmp/r404/desktop-revoke-jelKJ5`。记录文件为 `close.json`、`result.json`，日志为 `tmp/r404/desktop-close-before-4fbfefa3.txt` 和 `tmp/r404/desktop-close-after-76580ad5.txt`。计时分别 33,498 与 32,136 毫秒，不包含 Node 和 TypeScript 模块加载。
