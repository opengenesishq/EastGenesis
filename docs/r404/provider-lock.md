# Windows 模型配置写锁

[事前约定](provider-lock-protocol.md)和 [34 项控制脚本](../../scripts/verify-r404-provider-lock.cjs)固定于 `aff5f1a9`。[结果和原始文件摘要](provider-lock-results.json)保留 22 个初测失败、两次修后复验，以及独立的[后续申请](../../scripts/verify-r404-provider-lock-turnover.cjs)结果。

## 现场与独立回放

`e835f9e4` 第六轮 `run-TyhJaV` 的摘要故障组通过 52/54，175 次尝试。disconnected 对照尚未取得配置存储锁，后续也就缺少重开所依赖的包。原失败只显示获取失败，没有具体系统代码。将同一提交另行导出，4,798 个文件的带路径摘要为 `0cd91c83c59788d12d22eae3ca55ac3ea0693fa19495b99245a7937bf84e2c56`，使用工作目录现有依赖独立复跑，54/54，182 次尝试。修后再跑 54/54。两次专项成功均不能覆盖整轮原始失败。

## 可以重复的故障

Windows 共享占用的注入点有四个，分别是新建持有者文件、发布锁、释放前读回持有者和释放锁的改名。旧实现遇到模拟 EPERM 或 EACCES 而目录不存在，会立即三次尝试，最后给出现场同一条获取失败消息。不能据此排除其他原因。释放出现一次失败后，本进程自己的锁会被识别为仍在使用，后续正常请求也无法进入。

| 记录 | 实测结果 | 环境 |
| --- | ---: | --- |
| provider-lock-d4nb6e | 12/34 | 未修改 |
| provider-lock-icQClv | 34/34 | 修改后 |
| provider-lock-fnY0iC | 34/34 | 与授权和上下文回归一起复跑 |
| provider-turn1 | 6/6 | 持续失败后的再次申请 |

所有试验仅接触临时目录。另起两个 Node 进程分别检查正在持有的真实锁与持有者提前退出。回调异常与释放异常并存时保留两项原因。持有者被替换、记录损坏或无关目录发生写入时，再次申请没有删除别人的锁或重放原回调。

## 代码与限制

[配置写锁](../../src/main/provider/providerStoreMutationLock.ts)只针对 Windows 的 EPERM、EACCES 和 EBUSY 做有限重试，每处最多五次，四次额外等待为 3、7、14、24 毫秒。无冲突时没有新增定时等待。重试读取及移动前核对持有者。连续失败后向调用方报告，若业务已经执行，后续调用只在旧锁编号和进程仍一致时尝试释放。其他进程的活跃锁沿用原拒绝语义。发布时未能观察到持有者的共享错误报告 LOCK_IO，并保留原错误原因。

```powershell
node --import tsx scripts/verify-r404-provider-lock.cjs
node --import tsx scripts/verify-r404-provider-lock-turnover.cjs
node scripts/verify-r404-context-recovery-faults.cjs
```

七个相关入口单独复验均退出 0，包含 34 项写锁、54 项摘要故障、67 项登录、88 项授权刷新、320 项发送、持久化清单和连接身份轮换。上述等待只给出同步阻塞请求的上限，文件系统开销及线程调度时间另计。未验证系统断电、外部共享盘及不遵守协议的写入者。请将此记录与[项目工作区写锁](workspace-lock.md)分开阅读。
