# 第三批冻结版 · 文件工具与差异页对照

本次使用 rc/baseline 和 release/prod 两份冻结源码。前一次复验 files-final/run-bFvo8Y 记录的 83 个输入中有 81 个与最终冻结版一致。变更文件是桌面壳样式 codex-desktop-shell.css 和聊天翻译 chatTranslations.ts。本次按最终冻结版重新构建测试页面并独立复跑。

## 复验结论

- run-X8bE3b 的 147 项检查全部通过，覆盖 29 个界面状态，保留 23 张截图。80 个产品源码文件和 3 个测试文件的 SHA-256 全部相符。参见 report.json、verified-sources.json、reconciled.json。
- 14 个工作台 TSX 文件相对 rc/baseline 基线减少 117 处直接使用原生按钮和表单的写法。当前包含 75 个 EGButton、16 个保留原子节点的 EGButton、11 个 EGInput、8 个 EGSelect、5 个 EGTextarea 和 3 个 EGCheck，合计 118 处，其中新增 1 个“检查与提交”展开按钮。14 个文件中 data 标记名称和出现次数保持一致。
- compare-2RpmcM 的 45 项对照检查全部通过。comparison.json 记录两份冻结源码的输入哈希、浏览器版本、逐控件边界和命中情况、截图哈希及键盘操作结果。9 张图均为本次离线直接截图，与上轮 files-final/compare-JpiNG2 截图逐张核对 SHA-256 均一致。两个批次均无页面错误、控制台警告和外部资源请求。

## 差异页首屏

同一份中文数据含 3 个 Git 状态文件、2 个有文本差异的文件。每个尺寸的初始状态以全新页面从顶部打开，图片按面板的实际尺寸截取。所有数字以 CSS 像素计，箭头左侧为 rc/baseline，右侧为 release/prod 默认状态。

| 测试条件 | 首屏完整可见控件 | 其中 Git 区 | Git 区高度 | 第一条删除行顶部 | 第一条增加行顶部 |
| --- | --- | --- | --- | --- | --- |
| 360 × 520 浅色 | 16 → 8 | 12 → 2 | 366.8 → 83.4 | 523.1 → 227.8 | 543.1 → 247.8 |
| 1200 × 720 窗口中的 320 × 720 深色侧栏 | 16 → 8 | 12 → 2 | 418.7 → 83.4 | 575.1 → 227.8 | 595.1 → 247.8 |
| 900 × 720 浅色 | 18 → 8 | 12 → 2 | 322.4 → 63.8 | 478.8 → 208.2 | 498.8 → 228.2 |

首屏完整可见控件包括 button、input、textarea 和 select。元素须有可见尺寸，完整位于视口及各层滚动裁切区域内，且中心点可命中元素本身或后代。统计包括禁用项。360 × 520 下，完整可见且启用的控件由 12 个变为 8 个。两行变化在旧版均位于屏幕下方，新版无需滚动即可看到。对照图文件名为 narrow-before.png、narrow-after.png、narrow-expanded.png。侧栏和宽面板分别使用 side 和 wide 前缀。

按 Enter 可展开“检查与提交”，三种尺寸均能看到全部 13 个 Git 区控件，含新增的展开按钮。未选文件时暂存所选和取消暂存所选禁用。按空格全选后两个操作均可用。有已暂存文件、示例未配置测试且写入说明后，提交按钮启用。收起再展开保留选择与草稿。360 × 520 展开状态下第一处变更仍在视口下方，需要滚动或重新收起。对照测试未调用任何 Git 操作回调。

## 范围与复跑

测试通过 esbuild 加载冻结版 React 组件、EG 组件、翻译及样式。147 项检查中还使用真实 Monaco 和本地 worker，覆盖文件树、搜索、保存与关闭确认、差异、测试证据约束、预览、Office 编辑、重构及工作树表单等。操作回调和 IPC 使用内存模拟。对照脚本复用相同入口与状态，仅将入口默认打开的工具改成差异页。Chrome 以无头模式启动，页面离线且拦截外部请求。未连接真实仓库、Electron 主进程、生产 IPC、模型或外部服务，未发生实际写入文件内容、提交、推送、丢弃或发布等产品操作。

将本目录的 5 个测试文件放在同一可写目录。使用项目现有依赖与本机 Chrome。在第三批冻结源码目录执行下列命令。检查脚本需要 rc/baseline 冻结目录和上轮 files-final/run-bFvo8Y 报告，保留原来的临时目录结构可直接复跑。

```powershell
$tests = "$env:TEMP/eg-ui-wave3-20261228-1138/files-release"
$before = "$env:TEMP/eg-ui-wave3-20261228-1138/rc/baseline"
$after = "$env:TEMP/eg-ui-wave3-20261228-1138/release/prod"
Set-Location -LiteralPath $after
node "$tests/verify.cjs"
$run = (Get-ChildItem -LiteralPath $tests -Directory -Filter 'run-*' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).Name
node "$tests/check-sources.cjs" $run
node "$tests/compare.cjs" $before $after $run
```

每次测试均创建单独的结果目录。归档仅需本目录的脚本、说明、JSON 报告和截图，排除 profile 浏览器临时目录。

