# 桌面控件二次复验证据

2026 年 12 月 25 日 · Windows x64 · 仅供项目内部复验

[复验报告](../../docs/EastGenesis-DS整改二次独立复验-20261225.md) · [第二轮任务书](../../docs/EastGenesis-DS整改第二轮开发与验收任务书-20261225.md) · [判定记录](results.json)

## 证据分层

| 文件 | 采集方式和边界 |
|---|---|
| [build.json](build.json) | 两套隔离项目输入、工作区与生产构建、静态扫描及原测试退出码。基线为首次复验的同日副本 |
| [entry.json](entry.json) | 原配置 Vite 开发版。先验证正常冷启动，再单独于文档脚本前设置开关。五组尺寸滚动不改样式 |
| [dialogs.json](dialogs.json) | 开发版预置开关后，用程序定位屏外触发点再按 Enter。另做可撤销的单项滚动样式对照。记录引导、焦点、决定和重置 |
| [chain-360.json](chain-360.json) | 360 × 520 浅色紧凑流程。先试正常赋值加快捷键，再预置开关。滚轮没有效果后临时只给宿主加纵向滚动，结束恢复 |
| [controls.json](controls.json) | 5 宽度 × 2 主题 × 2 密度的原样测量。独立记录字段、控件状态、计算颜色与数字类型。屏外选择使用临时滚动条件 |
| [component.json](component.json) | 原组件在 Chrome 中独立组装。传入模拟状态检查风险、双击、非受控、字段、96 按钮组合、长弹窗和嵌套。不含真实 IPC |
| [production-current.json](production-current.json) 和 [production-comparison.json](production-comparison.json) | 临时配置运行正式构建，首启与新任务画面对照。两次原始及失焦对照摘要、坐标和样式 |
| [notification-control.json](notification-control.json) | 原通知测试报错。仅临时补齐依赖的诊断另记 |
| [results.json](results.json) | 对上述观测中 36 条明确条件进行判定。只代表记录的条件，不替代完整产品回归 |

`screens/` 收录 30 张实屏图。`cold` 为普通启动按快捷键后。`wide`、`w*`、`wheel360`、`light`、`light-compact` 为测试开关加载后，未改样式。`active-diff`、`after-esc`、`narrow-diff` 和 `narrow-delete` 是定位屏外按钮并按 Enter 的结果。`risk`、`long`、`matrix` 为 Chrome 独立组件。其余在 Electron 开发版临时开启纵向滚动后采集。通知的通过数字、升级和厂商内容均为样板预设。仅在临时配置中使用假数据。

## 直接核对本轮结论

只复算归档的 JSON，无需启动应用。在本目录执行。发现未满足条件时退出 1，采集程序退出 0 只代表采集完成。

```powershell
node repro/check-results.cjs
```

## 重新采集

使用全新的一次性 Windows 项目副本，保留当前锁定依赖、项目配置、资源、源代码、原脚本及品牌测试所需的根文档与工作流。以 Node 24.21.0、Electron 44.4.5、本地 Chrome、项目的 puppeteer-core 和 esbuild 为本次环境。原项目不作输出目录。禁用真实服务，不要填入任何凭据。所有输出位置须未使用。每条命令独立留存退出码。

**生产构建副本。** 把 `repro` 中的 `desktop-pixels.cjs`、`notification-control.cjs`、`check-components.cjs` 和 `component-cases.tsx` 放在临时项目根目录执行。后者为合成夹具，由 esbuild 转译，含故意缺少回调的边界传参，单独标记。

```powershell
npm.cmd run typecheck
npm.cmd run build
node scripts/eastgenesis-branding-required.mjs
node scripts/simple-workspace-ui-required.mjs
node scripts/desktop-notification-navigation-required.mjs
node notification-control.cjs notification-control.json
node desktop-pixels.cjs production-shots
node check-components.cjs component-probe
```

**另一个开发副本。** 将 `repro` 里的以下五个开发版脚本放在副本根目录。每次由驱动以项目原配置启动 electron-vite dev，仅使用本机回环端口、独立用户与缓存目录，结束关闭测试实例。依次运行，避免开发构建覆盖正式副本的 out。

```powershell
node dev-probe.cjs startup-run entry.cjs
node dev-probe.cjs dialogs-run dialogs.cjs
node dev-probe.cjs controls-run controls.cjs
node dev-probe.cjs chain-run chain-360.cjs
```

测试工具为当前失败路径保留了预置开关、屏外定位与临时滚动实验。修复后回归应先删去这些辅助条件走通普通入口。采集脚本依赖本版文案和结构，后续改版应按真实结构同步脚本。初次自动化试跑曾遇到快捷键及键盘定位等待超时，本轮单独记录实际键盘事件或明确启用测试焦点，成功采集后判定。未将驱动超时作为产品失败。

复算新一批证据时在新目录准备同名 JSON。四个 DEV 目录和独立组件目录各有 `result.json`，分别对应 `entry.json`、`dialogs.json`、`controls.json`、`chain-360.json`、`component.json`。按新候选实际文件复点 `build.json` 中的产物、入口和旧独立页状态，再传目录给 `node repro/check-results.cjs <目录>`。旧证据保留。前后画面比较需要上一版隔离副本，原依赖、完整构建、个人配置、缓存与测试日志未随包交付。
