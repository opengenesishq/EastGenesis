# R404 开发记录 · Windows 写锁

R403 的[桌面首轮](../../handoff/eastgenesis-r4-20261230/desktop/r403/复验结论.md)在一次撤权测试中遇到 `open command-write.lock EPERM`。当次没有进入审批，原判仍为失败。单独重跑成功，尚不能确认操作系统拒绝打开文件的原因。

## 处理边界

采用 [lock-v2](../../handoff/eastgenesis-r4-20261230/desktop/r403/lock-v2/proposal.patch)。仅对 Windows 独占新建锁文件时、尚未取得句柄的 `EPERM` 且 `syscall === 'open'` 重试。每次等待 20 毫秒，最多两次，沿用原有 60 秒总限。已有锁仍须检查所有者。取得句柄后，即使写入、同步或关闭报 `EEXIST`，也直接抛出。业务回调只执行一次。

## 复核

在 Windows x64、Node 24.21.0 执行以下两项，均不启动桌面。

| 命令 | 结果 |
| --- | --- |
| `node scripts/project-workspace-shadow-lock-required.cjs` | 同一批模拟故障，R403 为 12/20，改动后 20/20。旧版失败涵盖瞬态拒绝、持续拒绝、超时、重试后遇已有锁及写入、同步、关闭的 EEXIST。 |
| `node scripts/project-workspace-shadow-lock-contention.cjs` | 4 个独立 Node 进程共进入 16 次临界区，含 4 次回调主动失败。每次进出成对，未重放、无遗留锁。仅使用本轮新建的临时目录。 |

故障注入和进程互斥均不能替代原桌面场景。下一轮应在隔离桌面同时复核审批是否到达、撤权后是否仍会写入，以及实际错误类别。
