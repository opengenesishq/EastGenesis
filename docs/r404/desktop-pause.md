# R404 · 单步引导、暂停与接管

**历史结果原样保留。** [交接桌面复验](../../handoff/eastgenesis-r4-20261230/desktop/)首轮 86/87，Chrome 冷启动首次读取 0/3，真人验收 0/25。下列数据只描述断网夹具中的暂停、接管与完成时序。首读和原有授权边界分别见[启动核查](desktop-startup.md)和[桌面专项](desktop.md)。

## 实际故障与修正

- 任务以墙钟计算十分钟上限。挂起、回拨和超时回调延迟相遇时，旧任务仍可继续。保留十分钟上限，墙钟和单调计时任一到期即失效，失效后回拨不能恢复。最近任务的两分钟重看及本机练习入口同样取较早截止。重看仍须重新选择与确认。
- 标注窗口从准备到显示之间存在异步加载。暂停、撤权、接收方变化或中止后，加载结果仍可能点亮旧标注。主进程在准备前和显示前检查所属任务、授权、接收方及有效期。中断只处理对应任务，立即移除标注，保留已派发但无法确认结果的操作记录。已终止的请求不会自动重放。
- 正常结束时，仅允许已显示的轮廓或示意图完成原先的短展示，未显示的窗口立即销毁。明确暂停、接管、撤权、导航或重新选择会关闭旧标注。旧标注和重看入口的定时回调分别校验对象归属，不能清除后续对象。测试主动重放已取消回调以验证隔离，不表示操作系统已经发生过此调度。
- 中英文面板按任务保留最近 128 个终态标记，重复事件不重新激活已停任务。同一终态仍可补齐重看入口。接管和练习停止在等待中只发一次，失败可显式重试。停止意图优先于迟到的成功回读，终态后旧错误不会覆盖新任务。

## 同题对照与过程记录

每个目录位于 `tmp/r404/`，原始结果是目录内的 `result.json`。目录为本机临时证据，换机可用下方命令重新生成。基准使用本轮修改前的本地对象 `6e171de95a5c4c295f121c58eef875e9b7fdf6c9` 的相应产品文件。其余依赖和夹具与工作区一致。

| 范围 | 记录目录与通过数 | 解释 |
| --- | --- | --- |
| 主进程初测 | `desktop-pause-aRp72L` 21/60 → `desktop-pause-6lzqDz` 31/60 | 初版把练习交接的两条状态提示误计成一条。修正夹具后在相同基准重跑，31/60 才是可用基线。 |
| 分步修复 | `desktop-pause-s8n47i` 40/60 → `desktop-pause-h1vwra` 60/60 | 先验证时钟，再验证暂停、结束和接管的显示差异。 |
| 扩展时序 | `desktop-pause-fjpihp` 82/84 → `desktop-pause-CTXPNx` 83/88 → `desktop-pause-laskaK` 88/88 | 第二次标注在加载中结束时残留，另有旧计时回调误清理。基准同组 `desktop-pause-tjeHLC` 45/88。 |
| 结束后撤回 | `desktop-pause-SMu8vh` 88/100 | 新增撤权、导航和重新选择时应立即收回已保留的标注。 |
| 主进程最终同题 | `desktop-pause-8tpWyN` 45/100 → `desktop-pause-Kr20q8` 100/100 | 普通轮廓与本地示意图，两种时钟、旧回调、暂停、结束、接管和取消。 |
| 双页组件初测 | `desktop-pause-ui-1RMsrv` 26/48 → `desktop-pause-ui-01FpEx` 48/48 | 中英文组件，键盘、重复操作、终态与错误恢复。 |
| 双页组件最终同题 | `desktop-pause-ui-vKs6Ic` 34/60 → `desktop-pause-ui-f8D9Wu` 60/60 | 增加切页与迟到回调交错。两个页面，外部请求与页面错误均为零。 |
| 组件至主进程 | `desktop-link-Eq1HZ3` 86/86 | 一个页面顺序运行两种语言和五种流程，外部请求与页面错误均为零。没有对本组推断历史分数。 |

## 复验入口

在仓库根目录使用 Node 24 和原锁依赖。无界面测试只接受本机 `chrome-headless-shell`，每次使用独立临时目录，顺序执行。普通模式不需要 Git。前两组可单独加 `--baseline`，要求本机已有上述对象，禁止延迟拉取，预期失败并返回非零。

```powershell
node scripts/verify-r404-desktop-pause.cjs
$env:EG_CHROME = Join-Path $env:LOCALAPPDATA 'ms-playwright\chromium_headless_shell-1260\chrome-headless-shell-win64\chrome-headless-shell.exe'
node scripts/verify-r404-desktop-pause.mjs
node scripts/verify-r404-desktop-link.mjs
```

原有离线回归通过 `desktop-takeover-required.cjs` 52/52、`desktop-practice-handoff-required.cjs` 93/93、`verify-r404-desktop.cjs` 49/49、`verify-r404-desktop-chrome.cjs` 15/15、`verify-r404-desktop-panel.cjs` 中英文各 81/81。Node 和 Web 的 TypeScript 无输出检查均成功，记录目录 `desktop-pause-tsc-cb330c00`。

## 链路范围

串联组挂载真实 React 面板、练习清单与消息底栏，执行真实桌面 preload API、IPC 处理程序、运行时和权限范围检查。使用内存通道限定可调用动作，在测试进程内复用原 `desktop-takeover-required.cjs` 的窗口与记录桥，并补齐练习读回。原探针未改动。五个场景包括纯本机停止、引导后停止练习并延迟读回、定位中暂停、等待批准时接管，以及批准后只执行一次所选操作。另检查未选择的控件和无关草稿不会进入模型请求。

会话队列、批准回调、模型、Electron 窗口、原生观测和输入均为替身。任务暂停在 `stopDesktopTurn` 边界注入，未驱动完整会话引擎。真实系统焦点、快捷键抢占、原生进程取消、显示器和操作系统计时仍需独立实机证据。无系统输入、用户窗口操作或模型调用。
