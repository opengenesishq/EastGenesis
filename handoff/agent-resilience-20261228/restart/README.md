# 首次保存连接后异常退出

2026 年 12 月 28 日 Windows 本机复验。Node v24.21.0，Electron 44.4.5。

**Windows 首次启动初始化版通过 [4/4](prepared/summary.json)，同一组测试在旧构建只通过 [2/4](before/summary.json)。** 两组首次保存后强退的失败都已在这份独立构建中恢复。保存后立即强退、重启，无需重填就能发送。首段回复后强退，重启后可打开历史、取回改稿并处理未决请求。

## Windows 首次启动初始化版

本次 `prepared` 构建包含 Windows 首次启动检查，尚未加入离线历史的主进程改动。它在首次显示窗口前用固定公开文字检查同一临时档案能否跨进程恢复保护存储。脚本在主窗口就绪后才把一次性合成值交给连接创建接口。[构建通过](prepared/build.json)，[四份测试脚本](prepared/manifest.json)与旧版验证完全相同。[补充清单](prepared/extra-manifest.json)列出首次启动检查与运行环境源码的摘要。

| 场景 | 重启后看到的结果 | 本机模型 POST |
| --- | --- | ---: |
| [保存返回立即强退](prepared/save-kill/save.json) | 同一连接仍为加密可用，先确认零请求、零未决，再主动完成两轮问答 | 2 |
| [保存返回正常退出](prepared/save-quit/save.json) | 同一连接可用，两轮问答的原凭据认证、界面与账本核对通过 | 2 |
| [首次使用时首段回复后强退](prepared/delta-kill/anthropic-interrupt.json) | 原问答和改稿均可取回，未决仍在，取消前发送与重试均被拦截，取消后追问成功 | 4 |
| [先正常退出，再于首段回复后强退](prepared/saved-delta-kill/anthropic-interrupt.json) | 同样通过，主动追问携带完整原问答，没有沿用旧响应标识 | 4 |

专项[退出码 0](prepared/run.json)。四组共 12 次本机 POST，3 次测试进程强退，6 次正常退出，均没有自动重放或额外请求。进程统计只计测试直接启动的桌面进程。[校验清单](prepared/verification.json)与旧构建分开保存。这组证据覆盖新档案正常完成初始化的情况，不能据此认定此前已经不可读的连接已修复，或断开连接后也可打开历史。

## 旧构建

采用 20 时 14 分的独立构建副本，主进程、预加载与渲染器入口摘要均与[前轮清单](../../agent-continuity-20261228/draft/first-run/manifest.json)一致。本轮将新测试复制到另一份临时副本，原证据不变。旧构建的[默认中断回归](before/default/run.txt)通过 3/3，但首次保存后立即强退的情况此前没有覆盖。

| 场景 | 启动后的凭据 | 界面及请求结果 | 本机模型 POST |
| --- | --- | --- | ---: |
| [保存返回立即强退](before/save-kill/save.json) | 不可读 | 原连接仍在，未决为零，没有触发问答 | 0 |
| [保存返回正常退出](before/save-quit/save.json) | 可用 | 重新启动后主动问答两轮，服务端验证原凭据，两轮均成功 | 2 |
| [首次使用时首段回复后强退](before/delta-kill/anthropic-interrupt.json) | 不可读 | 历史列表有原会话，点击后输入框未出现，账本仍有原文、改稿及一笔未决 | 3 |
| [先正常退出，再于首段回复后强退](before/saved-delta-kill/anthropic-interrupt.json) | 可用 | 原问答可读，改稿可取，禁止自动重发，取消未决后主动追问成功 | 4 |

两组失败都发生在创建连接的同一进程被强制结束时。保存时 `credentialStorage=encrypted`，`ready` 和 `credentialSelectable` 均为真。重启仍是同一连接，存储状态为 `unavailable`，`credentialBlockedCode=unreadable`，两个可用标志均为假。连接中唯一一项凭据的状态相同。该证据排除了这两组初次保存时退化为仅会话使用，无法单凭这些结果确定底层故障。

专项命令[退出码 1](before/run.json)，共 9 次本机模型 POST。另跑原命令[退出码 0](before/default/run.json)，[Chat Completions](before/default/chat-interrupt.json)、[Responses](before/default/responses-interrupt.json)和[已正常保存过的 Anthropic Messages](before/default/anthropic-interrupt.json)共 12 次 POST。两套用例独立统计，均无意外请求和自动重发。[构建及测试脚本摘要](before/manifest.json)与[结果校验清单](before/verification.json)一并保留。

## 复跑方式和验收条件

在已完成构建的仓库副本执行下列两条命令。可分别在命令末尾附加一个新的空输出目录。省略时结果写入独立临时目录。专项脚本会拒绝复用已有报告目录。

```powershell
node scripts/provider-first-save-restart-loopback-required.cjs
node scripts/chat-revision-interrupted-loopback-required.cjs all
```

1. [首次保存专项](../../../scripts/provider-first-save-restart-loopback-required.cjs)每组使用新建的空档案和新的随机合成值。第一对用例从连接创建接口取得回执就立即退出，中间没有设置更新、再次读取列表或人为等待。重启后先确认未决和请求数均为零，再用同一连接主动完成两轮问答，检查服务端认证、原问题和回复、界面文字及两笔成功记录。
2. 第二对用例复用[编辑中断回归](../../../scripts/chat-revision-interrupted-loopback-required.cjs)。收到编辑回复的第一段文字、尚无结束事件时终止测试进程。重启应保留两轮原问答和可取回的改稿，仍有一笔结果未知的请求。普通发送和授权重试都必须被拦截，取消动作不得新增请求。取消后主动追问才允许出现第 4 次 POST，请求须带完整原问答且无旧远端响应标识。
3. 全部用例均须核对保存后的加密状态及同一连接重启可用，不能重新输入凭据或改变测试断言。专项应通过 4/4，原三协议中断测试应通过 3/3。只通过已正常退出的对照组无法证明首次保存能抗异常退出。

## 验证范围

使用隐藏的 Electron 测试窗口，执行已构建的主进程、预加载及渲染器。测试隔离用户目录，只允许脚本启动的本机回环模型服务。强退只作用于当前脚本创建的测试子进程。报告仅记录合成标记、布尔值、枚举及计数，不记录凭据、完整请求或真实用户数据。未覆盖整机断电、安装包、真实厂商的扣费与执行状态或其他操作系统。
