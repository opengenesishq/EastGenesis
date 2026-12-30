# EastGenesis 桌面审查证据与复验说明

2026 年 12 月 27 日 · Windows x64，Node 24.21.0，Electron 44.4.5，React 18.3.1。应用版本 0.1.9，摘要及命令退出码见 [build.json](build.json)。

[桌面审查](../../docs/EastGenesis-桌面控件与组件统一审查-20261227.md) · [整改任务书](../../docs/EastGenesis-桌面简化与组件统一整改任务书-20261227.md) · [第四次复验](../../docs/EastGenesis-DS整改第四次独立复验-20261227.md)

## 快速查证

| 需要核对 | 文件 | 使用边界 |
|---|---|---|
| 控件是否已接入 | [源码统计](source/summary.json)、[逐文件](source/files.csv)、[逐控件](source/controls.csv)、[复合交互](source/composites.csv)、[键盘与确认](source/imperative.csv)、[样式文件](source/css-files.csv)、[选择器](source/css-selectors.csv) | TypeScript 语法树和 PostCSS 扫描渲染目录，排除公共样板。静态声明、条件和启发式建议不能推算用户看见的数量 |
| 入口覆盖和待办 | [迁移表](migration.csv)、[结构化清单](source/inventory.json) | 10 条核心路径、15 个工作面板、21 个设置及旧值映射。源码路径相对 `src/renderer/src`。每一行标明实测或待测，所有整改均待实施 |
| 实际应用 | [实屏摘要](surface-summary.json)、[定向断言](desktop-checks.json)、[三处发送原图坐标](crops/origin.json) | `surfaces` 中按 shell、session、enabled、expanded 和 light、dark 分开。每种主题 77、20、8、5 个观测。不是 110 个不同页面，部分仅存 JSON |
| 首启、命令与窄窗 | [本轮按键](desktop/keyboard-current/electron.json)、[上轮按键](desktop/keyboard-prior/electron.json)、[空白页](desktop/narrow/electron.json)、[静态基准](settled-comparison.json) | 以窗口前台实测为准。几何单位为内容区 CSS 像素。首启固定定位元素以键盘和窄窗直接测量为准，不据祖先裁剪估算判断 |
| 布局诊断 | [浅色](experiment/light/electron.json)、[深色](experiment/dark/electron.json)、[脚本](repro/layout-probe.cjs) | 仅此目录含临时注入的两条容器样式。其余正式构建观测不含该干预。每个主题 14 个状态，第二句为未发草稿 |
| 组件与边界 | [逐项清单](checks.md)、[本次判读](results.json)、[差异及回调](edges.json)、[样板](preview/controls.html) | `screens` 是样板及测试场景。产品 PermissionBar 用模拟 store、翻译和请求渲染，未批准任何真实操作 |
| 简化提案 | [交互原型](prototype/workspace.html)、[测试记录](prototype/check.json) | 自包含示例，状态留在页面内。无产品连接、真实文件写入、凭据、授权或模型调用。新版界面未实施 |
| 一致性 | [复算](replay.json)、[首次生产试跑](desktop/first-attempt.json)、[通知对照](notification-control.json) | 复算一致只说明记录可重现。首次试跑[等待首启超时](desktop/first-attempt-error.txt)，空帧记录无效。正式结果使用重跑 |

## 只读复算

在该目录执行，需要 Node。不打开应用，也无需账号。

```powershell
node ./repro/replay-bundle.cjs .
node ./repro/check-results.cjs .
node ./repro/desktop-checks.cjs .
```

第一条对存档内容做一致性核对，预期退出 0。后两条分别检查组件和桌面已知问题，本候选均返回 1，代表仍有失败。第一条固定对照本次记录，勿用作以后版本的放行条件。`r2-original.cjs`、`r3-original.cjs` 是旧脚本，两者本次也返回 1。`repro/summarize.cjs .` 将观测汇总到标准输出，传入第二个全新目录时还会写入逐项检查和摘要。`repro/migration.cjs .` 根据原始 ID 校验并输出带 BOM 的 CSV，映射与建议适用于本次版本。

聚合摘要采用相对路径升序，每项是路径、制表符、文件摘要、换行，UTF-8 编码后取 SHA-256。主要证据保留原始数值与选定截图，未打包真实用户配置、依赖、构建目录或完整控制台日志。`*-status.txt` 仅为当时分批运行的进程状态，不能替代断言。

## 在新候选重新采集

使用带有相同构建输入和本地依赖的临时 `prod`、`dev` 两份副本，各自独立缓存。把 `repro` 文件放在副本根目录，不替换仓内同名文件。保留 `scripts`、`docs` 等测试需要的项目文件。工具使用本机 Node、PowerShell 7、Chrome、Electron、puppeteer-core、esbuild、TypeScript、PostCSS 和 pngjs。Chrome 地址可以用 `EG_CHROME` 指定。运行时输出目录均使用新名称。不要拿正在使用的桌面配置测试。

先在 prod 副本记录未改动的候选输入。`$candidate` 指向待验项目目录。下面的连字符仅占位。

```powershell
node ./scan-build.cjs $candidate - - - --create ../snapshot.json
pwsh -NoProfile -File ./record-build.ps1 ../build-observations
node ./component-audit.cjs ../source
node ./production.cjs ../current
node ./production-settled.cjs ../settled
node ./keyboard-production.cjs ../keyboard-current
node ./narrow-shell.cjs ../narrow
node ./verify-components.cjs ../component
node ./edges.cjs ../edges
node ./preview-build.cjs ../isolated-preview
foreach ($theme in @('light','dark')) {
  node ./surface-audit.cjs "../shell-$theme" shell $theme
  node ./surface-audit.cjs "../session-$theme" session $theme
  node ./enabled.cjs "../enabled-$theme" session $theme
  node ./expanded-settings.cjs "../expanded-$theme" shell $theme
  node ./layout-probe.cjs "../diagnosis-$theme" session $theme
}
```

`record-build.ps1` 按原命令保留失败。类型检查和构建成功后才采集正式窗口。最后一个脚本只用于诊断，不能作为修后验收。会话类脚本在隔离配置内使用 127.0.0.1 合成服务、临时占位值、一条列表和一条文本回复，未连接实际厂商。为避免抢焦点，逐个运行，不操作其余桌面。前一版本的键盘采样用其真实构建另行运行 `keyboard-production.cjs`。

在 dev 副本串行运行以下命令。`layers` 与 `layers-front` 在临时副本中只更新时间戳来观察 Vite 文档变化。其快捷键复测的前台窗口与之后的模拟聚焦测试分开记录。

```powershell
node ./dev-probe.cjs ../entry-first entry.cjs
node ./dev-probe.cjs ../entry entry-focused.cjs
node ./dev-probe.cjs ../layers layers.cjs
node ./dev-probe.cjs ../layers-front layers-front.cjs
node ./dev-probe.cjs ../dialogs dialogs.cjs
node ./dev-probe.cjs ../controls controls.cjs
node ./dev-probe.cjs ../chain-360 user-flow.cjs 360
node ./dev-probe.cjs ../chain-1320 user-flow.cjs 1320
node ./dev-probe.cjs ../focus-trace focus-trace.cjs
node ./dev-probe.cjs ../preferences preferences.cjs
```

新采集的 `result.json` 按目录名归档为同名 JSON，包含 component 和 edges。`current/electron.json` 对应 `production-current.json`，键盘和 narrow 目录放入 `desktop`，四类桌面样本放入 `surfaces`。保留 `prior-36.json`、`prior-r3.json` 与旧判定脚本以便复跑。用 `check-results.cjs` 的新输出生成该批 `results.json`，再汇总及检查桌面。构建对照脚本需上一候选实际副本与摘要，若仅有压缩包则只做只读复算。换版本重跑时同步更新脚本中的产品日期与历史元数据。

```powershell
node ./scan-build.cjs $candidate ../dev $priorCopy $priorBuild ../snapshot.json ../build-observations/runs.json ../build-observations/notification-control.json ../build.json
node ./compare-desktop.cjs $priorFrames ../settled ../settled-comparison.json
```

`$priorCopy` 是带实际 out 的上次副本，`$priorBuild` 为上次 build.json，`$priorFrames` 为对应截图目录。缺项目副本时不可据旧记录声明当前构建或真实业务通过。

## 样板和原型的区别

- 对项目开发样板，在 DEV 前台使用 Ctrl+Shift+D 或设置 `window.egShowcase = true`。正式构建没有调试入口。`preview-build.cjs` 使用候选组件打包 QA 入口。生成的 preview.html 收录为 `preview/controls.html`，摘要为 [preview-build.json](preview-build.json)，在目录层执行 `node ./repro/preview-check.cjs .` 可重跑离线冒烟。该页原生无 Electron 背景，测试仅限样板自身。
- 对单独的设计提案，打开 `prototype/workspace.html`，选“简化新任务页”可查看差异与拒绝，选“整理读书会通知”可试普通对话。`verify-mock.cjs` 使用本机 Chrome。下面的命令从归档的独立版提取相同测试片段到全新临时目录，覆盖含内嵌版的 72 组布局与 56 个交互检查。省去最后一个参数时仅检查独立版。

```powershell
$tempCheck = New-TemporaryFile
node -e "const fs=require('node:fs'),s=fs.readFileSync('prototype/workspace.html','utf8');fs.writeFileSync(process.argv[1],s.split('<body>\n')[1].split('\n</body>')[0])" $tempCheck.FullName
node ./repro/verify-mock.cjs ./prototype/workspace.html "$($tempCheck.FullName)-checks" $tempCheck.FullName
```

本包涉及界面审查、模拟和方案。真实模型、授权执行、端到端冷却恢复、签名、安装和发布各自需要独立证据。
