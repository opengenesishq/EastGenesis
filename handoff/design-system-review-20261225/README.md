# 设计系统独立复验记录

2026 年 12 月 25 日 · Windows x64 · 内部使用

先读[独立复验](../../docs/EastGenesis-设计系统独立复验-20261225.md)和[整改任务书](../../docs/EastGenesis-控件统一整改与接入任务书-20261225.md)。包内的离线评审页可直接打开，原有独立 HTML 和 Electron 实际效果分别留图。演示与文案均为合成示例。

## 证据

| 文件 | 范围 |
|---|---|
| [构建和输入](build-and-source.json) | 输入范围、关键源码摘要、产物、令牌与控件声明统计 |
| [桌面](desktop.json) | 入口、快捷键、八次尺寸与主题密度记录、输入、选择、审批、首启弹窗和焦点 |
| [无引导对照](without-onboarding.json) | 跳过首次引导后再次打开样板中的弹窗 |
| [离线 HTML 和临时表单](components-and-html.json) | 鼠标命中、直接派发事件及真实组件的隔离调用。直接触发不代表鼠标可达 |
| [现有检查](existing-tests.json) | 原品牌、工作台和通知脚本。通知另保留了前一版与内存补依赖对照 |
| [前后核对](desktop-comparison.json) | 首启和新任务各六组截图的像素差及文件摘要。首启取原样，新任务另去焦点对照 |
| [上一版](previous-sample.json)、[本轮](current-sample.json) | 各视口的按钮等坐标与样式。boxes 数组依次为 x、y、宽、高、背景色、文字色、字号、圆角、字体 |

`screens/` 中 `standalone.png` 为原独立 HTML。其余七图为 Electron 真实样板。调试开关在文档初始化前由测试脚本传入。图中的任务、审批内容和发布信息是样板预设文案，和本次产品结论无关。

## 如何复跑

在一次性 Windows 项目副本内操作。准备同版源码、锁定依赖、资源、原脚本、根说明、品牌所需文档及工作流文件。使用空白测试账户并阻止访问外部服务。源项目和用户配置不得作为输出位置。运行环境为 Node 24.21.0、Electron 44.4.5、本地 Chrome、项目原有 puppeteer-core 与 esbuild。不要把临时浏览器目录、完整日志或凭据放入交付物。

将 `repro` 里五份脚本复制到临时项目根目录。以下相对路径均以该副本为基准，各个输出名称均应未使用。脚本创建临时配置和样板测试数据。相同输入重跑须换新目录。

```powershell
npm.cmd run typecheck
npm.cmd run build
node scripts/eastgenesis-branding-required.mjs
node scripts/simple-workspace-ui-required.mjs
node scripts/desktop-notification-navigation-required.mjs
node notification-control.cjs notifications.json
node desktop-review.cjs desktop-evidence
node compare-desktop.cjs first-launch-control --exercise
node desktop-pixels.cjs current-sample
node isolated-controls.cjs component-evidence
```

按顺序分别保留 `$LASTEXITCODE`。通知对照脚本会在内存中补齐缺的测试依赖，不改原文件。最后五个采集程序退出成功仅说明采集完成。逐项对照实际 JSON 和 [DS-01 至 DS-08](../../docs/EastGenesis-控件统一整改与接入任务书-20261225.md) 判定。`desktop-review.cjs` 的预置开关只用于复现当前实现，修复后应另测真实开发入口。`compare-desktop.cjs` 模拟系统颜色偏好，若产品本身选择浅色，页面仍是浅色。该脚本只用于首启引导关闭后的焦点对照。

要做前后比较，另备 12 月 24 日 Phase 3 独立副本，用同一份 `desktop-pixels.cjs` 在该副本运行并换用 `previous-sample` 输出目录。该脚本通过临时配置切换应用主题。核对真实 data-theme、原有 --bg 和 --accent、坐标及画面。首页失焦对照仅移除输入焦点，未注入产品样式。若无旧副本，只能查阅已归档的基线数据。打包产物、旧副本、个人配置和实物签名未随附。
