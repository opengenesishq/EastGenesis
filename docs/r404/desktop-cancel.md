# R404 · 暂停本地跟随与跨页撤权

本轮接续[单步引导与暂停](desktop-pause.md)。真实窗口、模型和系统输入均未使用。桌面首轮 86/87，Chrome 冷启动首读 0/3，真人 0/25，仍按交接原口径保留。

## 问题与边界

1. 本地跟随先取控件树，变化时再取图。中英文面板关闭跟随并显示关闭后，先前发出的控件查询若迟到并报告变化，主进程还会发一次新的取图请求。隔离复现 `desktop-follow-trial-zQdYjG` 8/10。两种语言都记录到取图标志 `[true,false,true]`，第一个是手动预览，第二个是无图轮询，第三个发生在关闭之后。该标志来自记录桥，无真实图像，也未发生外发或写入。
2. 停止时桌面工具的权限已先置为停止，但桥关闭异常可打断后续收尾，使已派发未确认的步骤错报普通结束，丢失 `unconfirmed` 和控件引用。标注关闭或观察方查询抛错还可能跳过会话中断。已有的消息发送异常分支表现正常。
3. 一次撤权存在多个页面时，旧页面的状态查询、桥关闭或标注窗口关闭抛错，会阻断剩下页面的撤权。三个故障注入中，第二页面原先都可再成功读取一次。故障注入由测试替身受控抛出，不推断实机发生频率。

## 处理方式

- 每次跟随轮询带独立编号。暂停由现有 `desktop-assist/release` 通道传入目标、版本、读取编号，主进程只接受同一发送页面的匹配请求。原本按窗口或完整释放的能力仍在，历史直接 IPC 请求可按原形状调用。手动暂停或页面隐藏时停掉定时器并通知主进程，不等待下一次界面刷新。关闭面板或撤权仍清理整个选择。
- 控件未变化时保留原选项，发送同意始终清空，允许主动恢复跟随。发现变化后若已经暂停，不再发起后续取图。已经开始的取图无法追溯取消，结果到达时丢弃。即使主进程已完成而响应仍在传输，界面也会收起变化后的过时预览，要求重新选择和确认。原有权限复核、750 毫秒主进程限频、1,350 毫秒组件间隔、120 秒预览期限不变。
- 停止先撤销授权，分开处理进程桥关闭、标注与快捷键清理、状态通知和会话中断。终态保留尚未核实的写入，禁止自动重放。全局撤权先摘除所有页面的选择，再逐项释放资源。即使遇到旧观察方异常，其他页面也无法沿用授权。标注或浮条窗口销毁时报错，只尝试隐藏该实例，不寻找或关闭其他窗口。

## 复验

在仓库根目录使用 Node 24 与原锁依赖，串行执行。普通运行无须 Git。前两个 `desktop-cancel` 命令支持追加 `--baseline`，只从本机 Git 对象 `e12ee01846fa1e4286cc9b3486ae32d0a7309275` 加载相应产品文件，禁止按需下载，预期返回非零。旧的单步串联不带基准参数。

```powershell
node scripts/verify-r404-desktop-cancel.cjs
$env:EG_CHROME = Join-Path $env:LOCALAPPDATA 'ms-playwright\chromium_headless_shell-1260\chrome-headless-shell-win64\chrome-headless-shell.exe'
node scripts/verify-r404-desktop-cancel.mjs
node scripts/verify-r404-desktop-link.mjs
```

结果位于本机 `tmp/r404/<目录>/result.json`。以下为同一任务拆分后的独立断言组，不相加计作用户任务通过率。

| 复验范围 | 证据目录及结果 |
| --- | --- |
| 关闭异常初测 | `desktop-cancel-09mPDa` 6/21 → `desktop-cancel-fDLAyv` 21/21 |
| 加入轮询时序与同名编号 | `desktop-cancel-0Y0Gu7` 25/52 → `desktop-cancel-qF8g0d` 52/52。共用夹具后 `desktop-cancel-Y1Plzr` 25/52 → `desktop-cancel-d1Ujnr` 52/52 |
| 追加跨页故障 | `desktop-cancel-oz5LTX` 52/55，保留三个旧页面故障阻断撤权的失败 |
| 主进程同题 | `desktop-cancel-lQkLOr` 25/55 → `desktop-cancel-BuaAlS` 55/55。提取 [follow.ts](../../src/main/desktop-assist/follow.ts) 后 `desktop-cancel-f5D61T` 25/55 → `desktop-cancel-ZRt74Q` 55/55 |
| 双页组件首次复验 | `desktop-cancel-ui-iAfGhW` 140/142。关闭整个面板的两个场景受传输夹具影响，保留失败 |
| 双页组件最终同题 | `desktop-cancel-ui-9UzGZT` 110/142 → `desktop-cancel-ui-XbCXHl` 142/142。两个页面均正常退出，外部请求和页面错误均为零 |
| 上轮单步串联 | `desktop-link-l2D26a` 86/86。单页正常退出，外部请求和页面错误均为零 |

双页测试在同一个独立无界面进程中运行中英文各八组。覆盖正常跟随、控件检查期间手动暂停、模拟页面隐藏、取图已经开始、结果仍在传输、内容不变后恢复、关闭面板、两个页面同时读取。键盘事件只送往测试页面，隐藏事件由测试覆盖该页面的 `document.hidden` 并派发 `visibilitychange`。授权与页面归属使用两个不同的内存发送对象。

首次测量发现 Puppeteer 将调用参数数组经 JSON 传输。旧夹具把末尾的 `undefined` 变成 `null`，导致原有无参数释放窗口的调用失效。只在测试桥中省略末尾的缺省值，明确传入的 `null` 仍保留。产品主进程没有放宽释放条件。再增加断言确认两种语言关闭面板时主进程均实际收到缺省参数。正常跟随的取图标志为 `[true,false,true]`，在控件检查期间暂停或隐藏后为 `[true,false]`，双页中另一个页面仍为 `[true,false,true]`。

既有主进程回归仍通过暂停 100/100、接管 52/52、练习交接 93/93、模拟 Chrome 15/15、预览授权 49/49 和中英文面板回调各 81/81。旧的 `node scripts/verify-r404-browser.mjs transitions` 54/54，记录在 `test-results/r404-browser/run-yJacZc/transitions/`。使用原动作清单的静态发现与校验函数发现 618 条，分类无失败。Node/Web TypeScript 无输出检查均成功，目录 `desktop-follow-tsc-d4a1ec95`。共用夹具只抽出隔离环境与内存传输。逐字节核对上一版单步串联的动作白名单、全部场景断言和终态输出均未变化，忽略行尾差异。

新增 `follow.ts` 后，另跑原有启动验证时，隔离环境因未登记新模块在加载阶段中断。补入相同的实际模块，保留原有题目、计数与基线，`node scripts/verify-r404-desktop-startup.cjs --compare` 再次得到原版 27/111、当前 111/111。

## 证据限制

组件路径使用本机独立的无界面 shell、断网、管道与临时用户目录。测试执行实际 React 面板、preload API 和主进程 IPC 处理程序，受控替身提供窗口、控件版本、取图请求计数和必要的权限响应。IPC 收到暂停之前，已发给原生层的请求可能完成。验证只约束收到暂停后的新请求及迟到结果的处理，不证明真实系统已经停止底层读取、销毁所有标注，或完成实际会话引擎取消。
