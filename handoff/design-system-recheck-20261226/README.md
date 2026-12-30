# EastGenesis 桌面控件第三次复验证据

2026 年 12 月 26 日 · 内部验收 · Windows x64 · 0.1.9

[独立报告](../../docs/EastGenesis-DS整改第三次独立复验-20261226.md) · [下一轮任务书](../../docs/EastGenesis-DS整改第三轮开发与验收任务书-20261226.md) · [逐条对照](checks.md) · [当前判定](results.json)

## 1. 先看什么

核心问题可从 [查看前](screens/flow360-approval.png)、[差异](screens/flow360-difference.png)、[关闭后](screens/flow360-after-diff.png) 和 [重置后](screens/flow360-after-reset.png) 四张实屏图复核。结合 [操作记录](chain-360.json) 中的 `actions` 及 `available` 区分可见与可用。按键中间经过的控件以 [逐次事件](focus-trace.json) 为准。

| 证据 | 采集条件 |
|---|---|
| [候选与构建](build.json)、[通知测试](notification-control.json) | 工作区快照与两份临时副本比对。类型检查、构建和原测试各自留退出码。仅通知诊断在内存补齐依赖 |
| [首次尝试](entry-first.json)、[前台重测](layers.json)、[焦点模拟组](entry.json) | 首轮未保证页面在前台，重载后出现快捷键未生效。第二组显式切到前台，记录受信事件，再启用焦点模拟做其他操作。第三组使用窗口焦点模拟。三组主验证均不预置 egShowcase |
| [20 组控件](controls.json)、[独立弹窗及决定](dialogs.json) | 原 electron-vite dev 配置。全新用户，Ctrl + Shift + D 打开。无临时滚动样式、不强制定位屏外元素。20 组滚轮和命中按 CSS 像素记录，底部容许整数取整误差 |
| [窄窗](chain-360.json)、[宽窗](chain-1320.json)、[焦点事件](focus-trace.json) | 同一次挂载的连续操作。可见下拉在滚动后使用浏览器 select 选值，其他操作由指针和键盘完成。监听焦点事件，保留关闭前后的首启状态 |
| [外观](preferences.json) | 临时用户内用应用 updateSettings 保存和恢复，系统明暗用 Chromium 媒体查询模拟。最后单独兼容测试才预置一次开关，不用于入口通过认定 |
| [组件夹具](component.json) | Chrome 159、React 18.3.1 与仓库原组件。包含故意缺回调、覆盖原生 type 两类越过 TypeScript 的运行时输入。中文组合事件由自动化模拟。没有真实执行或系统输入法取样 |
| [生产首次](production-current.json)、[画面对照](production-comparison.json)、[延时复跑](production-settled.json)、[延时对照](settled-comparison.json) | 对比 12 月 25 日生产副本和 12 月 26 日两次新运行。每次 12 张原图加 6 张消除输入焦点的对照，分别存于 desktop/prior、current、settled。检查 PNG 摘要并解码逐像素比较 |
| [窄窗布局](desktop/narrow/electron.json) | 另开生产实例，360 宽首启滚轮、进入工作台、空白页侧栏展开及折叠。输入本地测试草稿后切换五宽，无发送。目录内有同名截图 |
| [上轮判定](prior-36.json)、[上轮摘要](prior-build.json)、[原式复算](legacy-replay.json)、[本轮判定](results.json) | 使用同一批新数据运行旧脚本和第三次复核。24 个补充场景与 36 个目标有交叉。序号以 checks.md 为准 |
| [复验快照来源](preview-build.json) | 交接页的互动快照从当前挂载器及样板编译，保留源摘要。本地浏览器不含 Electron 的首启引导、命令面板或 IPC。它没有参与上面桌面判定 |

`screens` 目录共 57 张图，其中 8 张来自 Chrome 独立组件，分别是 `blank-source`、`risk`、`long`、`long-label`、`nested`、`native-switch`、`matrix-dark`、`matrix-light`。其余为 DEV Electron。`desktop` 另收录生产图，含历史基线。所有厂商、按钮和通知数字均按示例处理，不能用作业务回执。

## 2. 在本证据目录复算

原始证据归档后无需安装项目依赖即可在 Node 中复算。两个命令遇未满足项均退出 1。采集成功与测试通过分别记录。

```powershell
node repro/r2-original.cjs .
node repro/check-results.cjs .
```

上轮原脚本对本次新数据输出 31/36。现行脚本保留原脚本原文和 36 项顺序，独立检查按键过程、可用性、实际类型、非受控开关外观及默认按钮。预期结果 28/36，原有 15 项保持，13 项从未满足变为满足。第 3 项去除了正常入口的测试预置条件，另有启动前置 true 的兼容实验。改版后须先确认文字、定位和组件数。不要复用旧 JSON 判新版本。

## 3. 重新采集

使用一次性项目副本和全新输出目录，保持主工作区与既有测试记录不变。环境为 Node 24.21.0、npm 11.19.0、Electron 44.4.5、项目锁定依赖及本机 Chrome。包含 puppeteer-core、esbuild、postcss、pngjs。可用 EG_CHROME 指向本地 Chrome。桌面驱动只连接本机临时实例，使用隔离用户和缓存，测试期间保持测试窗口前台，避免其他输入打断。无需填入真实密钥。

### 生产与开发分离

在空白工作目录建 `prod` 和 `dev` 两个副本，复制 src、resources、design-system、scripts、package.json、package-lock.json、tsconfig.node.json、tsconfig.web.json、electron.vite.config.ts。保留安装好的相同依赖，分别使用副本自己的构建和 Vite 缓存。prod 另带品牌测试使用的 .github、.signpath、GOLDEN-USER-TASKS、docs、根级 Markdown、NOTICE 和 electron-builder 配置。本证据目录的 repro 文件放在两个副本根，生产与开发分别执行。不要在主仓库根执行测试驱动。重新采集时先执行第 4 节的快照命令。

```powershell
# 从 prod 副本执行。record-build.ps1 为本轮采集后整理的复跑辅助脚本。
# 出现通知原测试失败时保留结果，类型检查与构建通过后可分别采集 GUI。
pwsh -NoProfile -File ./record-build.ps1 ../build-observations
node production.cjs ../current
node production-settled.cjs ../settled
node narrow-shell.cjs ../narrow
node verify-components.cjs ../component
node preview-build.cjs ../isolated-preview
```

最后一行生成 `../isolated-preview/preview.html` 和摘要。直接打开可复核组件，状态只存在当前页面。它用于本地质量复验，不应复制到产品 out 或代替正式 DEV 引导场景。比较不同批次的桌面画面时用 `node compare-desktop.cjs <基线截图目录> <本轮截图目录> <新结果文件>`。每个目录均应含对应的 electron.json 和 PNG 文件。

```powershell
# 从 dev 副本逐项执行，输出目录必须不存在。每条启动和关闭单独的测试实例。
node dev-probe.cjs ../entry-first entry.cjs
node dev-probe.cjs ../entry entry-focused.cjs
node dev-probe.cjs ../layers layers.cjs
node dev-probe.cjs ../dialogs dialogs.cjs
node dev-probe.cjs ../controls controls.cjs
node dev-probe.cjs ../chain-360 user-flow.cjs 360
node dev-probe.cjs ../chain-1320 user-flow.cjs 1320
node dev-probe.cjs ../focus-trace focus-trace.cjs
node dev-probe.cjs ../preferences preferences.cjs
```

layers.cjs 在独立 dev 副本只更新一次挂载器文件的修改时间，以确认 Vite 响应和文件字节不变。观察到加载新文档，未覆盖保留原页面的模块热替换。新批次在单独的证据目录中收集各同名目录的 `result.json`，例如 `chain-360/result.json` 存为 `chain-360.json`，包括 component、entry-first、entry 等目录。把 `current/electron.json` 另存作 `production-current.json`，加入第 4 节生成的 `build.json`。对照 2026 年 12 月 25 日的 36 项时，保留本轮提供的 `prior-36.json` 与 `repro/r2-original.cjs`、`repro/check-results.cjs`。重新运行两条复算命令，保留未通过的输出。三次复验与下一轮的比较另用本轮 `results.json` 的序号与状态，避免混用基线。

## 4. 生成候选摘要

从 prod 运行 `scan-build.cjs`。指定本轮源目录和保留的上一轮生产副本。比较完整历史摘要需要上轮的实际文件，离线交接包只提供关键摘要与图像。下列参数按本机实际目录替换。`$candidate` 是候选仓库根目录，`$previousProd` 是上轮生产副本目录，`$priorBuildJson` 是本证据目录的 `prior-build.json`。用绝对路径传入这三项。快照须在运行构建前生成，最后一步在全部采集后执行。原日志只留本地。本轮实际执行顺序、退出码与耗时见 [build.json](build.json) 的 `build.runs`，前五条为原命令，第六条为内存诊断。

```powershell
node scan-build.cjs $candidate ../dev $previousProd $priorBuildJson --create ../snapshot.json
node scan-build.cjs $candidate ../dev $previousProd $priorBuildJson ../snapshot.json ../build-observations/runs.json ../build-observations/notification-control.json ../build.json
```

若只核对本轮 12 组画面，使用交接包内的 `desktop/prior`、`desktop/current` 与 `desktop/settled` 三个目录作输入，另选未使用过的文件路径输出。可选的第四个参数为 12 月 25 日归档的 `production-current.json`，用于比较历史记录。未传时 `priorMatchesArchive` 为 null，不影响像素及几何结果。

## 5. 离线交付复核

交接包根目录提供实屏评审页，双击即可在本机浏览。它内嵌本轮样板、报告和主要观测数据，无需启动正式应用。操作样板可独立重现查看差异后的锁定。交接包中另附校验记录与 SHA-256 清单。要重跑交接页验证，在装好项目依赖的临时 prod 副本执行 `node viewer-check.cjs <评审页路径> <全新输出目录>`。该脚本验证当前归档能重现缺陷，返回 0 只代表交接页工作正常。修复后应使用新样板与更新后的预期。

采集驱动是可复用的复验辅助程序。脚本运行时要保留所有失败并另记网络、权限、版本和主题条件。共享包仅包含复验文档、白名单文件、截图、摘要和复跑脚本，不包括配置目录、完整源码、依赖、签名材料、真实会话或未脱敏调试日志。
