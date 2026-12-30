# 首次保存连接后强退，重开历史仍受阻

2026 年 12 月 28 日，在 Windows 的同一份 20 时 14 分构建副本上补做两组诊断。Node v24.21.0，Electron 44.4.5。

**首次设置后直接恢复 0/1。** 保存后和强退前，连接均显示凭据已加密、可用。重启后仍能找到原连接，凭据却显示不可读。点开历史时未出现输入框。**先正常保存并退出一次的对照组 1/1**，可以取回改稿、取消未决请求并主动追问。

本次可以排除首次写入时已降级为仅进程内保存。仍未查明同一连接为何在重启后不可读。首次设置后异常退出无需重填即可恢复的目标尚未通过。

## 两组实测

每组创建空白临时档案，以一次性随机值配置仅监听本机回环地址的模拟 Anthropic Messages 服务。连接只配置一项凭据。正常问答两轮后，编辑第二条问题重发，收到首段文字但尚未完成时，仅强制终止测试启动的 Electron 子进程。两组的区别是对照组在创建连接与开始问答之间多一次正常退出和重启。

| 观察点 | 新建连接后直接使用 | 新建后先正常退出再使用 |
| --- | --- | --- |
| 保存后 | `encrypted`，可用 | `encrypted`，可用 |
| 编辑回复出现首段文字，强退前 | `encrypted`，可用 | `encrypted`，可用 |
| 强退重启后 | `unavailable`，`unreadable` | `encrypted`，可用 |
| 点击原历史后 | 仍不可读，等输入框超时 | 可用，输入框出现 |
| 重启时未决模型请求 | 1 笔，保留 | 1 笔，明确取消后清零 |
| 模型 POST | 3 次，重启后无新增 | 4 次，仅主动追问新增 1 次 |
| 退出码 | 1，`opened-composer / TimeoutError` | 0，`complete` |

四个观察点均核对到原连接 ID。表中“可用”对应 `ready=true`、`credentialSelectable=true`、`credentialBlockedCode=null`。不可读时前两项为 `false`，`credentialStorage=unavailable`、`credentialBlockedCode=unreadable`。单项凭据的 `available`、`credentialStorage`、`routingBlockedCode` 与连接结论一致。

失败组的当前账本标记为 `111100000`，另一版本仍有改稿 `110010000`。重启后的三笔状态仍为 `succeeded, succeeded, started`。账本保留不能证明界面可取回。对照组取回成功，取消动作没有发请求，后续追问携带完整原问答，最终状态为 `succeeded, succeeded, cancelled, succeeded`。

两组均无意外请求或自动重放。补测 7 次回环 POST 单列，与[原报告](README.md)中的 82 次分开统计。[此前独立重填复验](reentry/anthropic-interrupt.json)已证明可从设置重新保存原连接，仍需用户提供凭据。本次未接触真实配置、真实厂商或外部网络，未验证断电、安装包或真实费用。

## 代码证据与边界

- [连接保存](../../../src/main/providers.ts#L758)会调用[凭据代理](../../../src/main/providerCredentialBroker.ts#L143)。成功加密返回加密记录，保护不可用或加密异常时只保留本进程的会话值。此次两次强退前的 `encrypted` 均来自运行中的[连接视图](../../../src/main/providers.ts#L586)。
- [连接仓库](../../../src/main/provider/providerStoreRepository.ts#L109)调用[文件写入函数](../../../src/main/durable-file.ts#L40)，刷写应用临时文件并替换 `providers.json`。Windows 分支不做父目录同步。该过程不能证明 Electron 的保护存储也已完成跨进程持久化。
- [读取凭据](../../../src/main/providerCredentialBroker.ts#L174)时，保护后端不可用、密文格式异常、解密异常或返回值无效都可能得到同一不可用状态。[路由选择](../../../src/main/providerKeyRouting.ts#L192)将其映射为 `unreadable`。[指定连接的会话创建](../../../src/main/session-create-lifecycle.ts#L812)在没有可用凭据时抛出提示。当前证据无法区分上述底层失败分支。
- 所用 Electron 本地类型声明 `node_modules/electron/electron.d.ts` 第 12035–12110 行仅声明加密结果、可用性和异步初始化。第 13234–13236 行的 `flushStorageData()` 针对 DOMStorage。未找到受支持的 SafeStorage 持久化完成信号。不能据此把改成异步、固定等待时间或文件存在性作为可靠保存的验收标准。

## 下一步及验收

1. **先保障可读。** 连接不可用时允许在原会话只读查看已确认问答和取回改稿，展示原连接修复入口。不得覆盖已有草稿，未决请求仍须提供核对入口，禁止自动更换连接或重发。
2. **定位首次保存。** 在同一隔离场景只记录保护服务是否可用、记录格式是否合法、解密操作是否成功等分类。不得输出凭据、密文、异常原文或系统凭据文件。验证跨进程恢复前，界面区分当前可用、仅本次会话和重启不可读。保留原有加密记录的读取兼容性，禁止降级写明文。
3. **保留两条独立验收。** 新建后直接强退和先正常退出后再强退，均应无需重填即可恢复原连接和问答，取回改稿，保留一笔未决且无重放。明确取消后主动追问才增加一次请求。另测保护服务持续不可用，要求历史可读、草稿可取、执行仍受限，修复原连接本身不得发送模型请求。

## 如何复核本次诊断

[原始首次失败记录](first-run/anthropic-interrupt.json)和[原对照记录](interrupted/anthropic-interrupt.json)保持不变。原[中断脚本](../../../scripts/chat-revision-interrupted-loopback-required.cjs#L81)读取了 `credentialIssue?.code`，故原记录的 `blocked=null` 无法证明没有阻断。补测在独立临时脚本中改读 `credentialBlockedCode`，调用 `listProviders()` 后只摘取表中的枚举和布尔值。原[构建与脚本清单](first-run/manifest.json)列出的 22 个输入文件摘要均匹配。

可在临时副本按原脚本的 `anthropic <空输出目录> first-run` 和 `anthropic <另一空输出目录>` 两种方式对照。分别在 `configureFixture` 保存后、首段文字到达后、重启列出历史后以及点击历史的等待结束时采样。仅在内存中比较连接 ID，留存是否相同。补测摘要如下，临时脚本和临时输出未并入原归档。

| 临时文件 | SHA-256 |
| --- | --- |
| 诊断脚本 | `70971495450e14e8c9f388b61777d0f9b656c65c886994b0d9b4cd9df5692245` |
| 直接使用组结果 | `8b2b856c703f7027c51c0d0bd701bf97f5c3e6a4e51f77f19534f81874fa44fc` |
| 正常退出对照组结果 | `09250a0c8838428f6c6bf96254e0fe5efac0922145c85e0e5c1bf722d2fe4137` |
