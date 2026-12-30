# 设置页动态字段复验

2026-12-30，Windows，Node 24.21.0，HeadlessChrome 161.0.8219.4。延续 [DS-01 控件复核](controls.md)，对厂商配置管理和浏览器偏好的 12 个旧字段做单独测量。原设置页 68 个初始下拉及既有断言保持不变。

[同题脚本](../../scripts/verify-r404-controls-fields.mjs) 的交接版结果为 **628/728**，修复版为 **728/728**。每版实际检查 144 次输入框或下拉框。默认配色和临时自定义配色合计比较 288 对样式，272 对完全相同，16 对仅长名称候选在窄屏下的宽度变化。首轮完整前后对照在本机 `tmp/r404/control-fields-xRPind`。

## 复现和修复

| 场景 | 交接版 | 修复后 |
|---|---|---|
| 同时出现两个厂商候选，其中一个名称较长 | 下拉框固定撑到 660 像素。360 和 320 像素窗口的面板横向多出 356 和 396 像素。控件与关闭按钮中心无法同时命中 | 下拉框在两个窄屏中宽 288 和 248 像素，横向溢出均为零，宽屏仍为 660 像素 |
| 取消原生配置预览或文件导入预览 | 8 次取消均未回到对应操作 | 焦点分别回到扫描或导入按钮 |
| 撤回清除历史确认 | 12 组均缺少确认区与触发点关联，Esc 不退出，点击取消后没回到原按钮 | 确认区有可访问名称，初始焦点在取消。直接取消和 Esc 都回到清除按钮。搜索条件改变继续撤回旧确认，搜索焦点保持 |

[设置页布局](../../src/renderer/src/components/settings/settings-layout.css) 允许候选标题栏的文字列收缩，保留关闭图标和下拉框原生语义。[配置管理](../../src/renderer/src/components/settings/ProviderProfileManager.tsx) 的还焦只在用户取消时执行。[浏览器偏好](../../src/renderer/src/components/settings/BrowserPreferences.tsx) 的 Esc 处理只作用于清除按钮和当前确认区，跳过组合输入、按住重复和已经处理的事件。提交中不提供误导性的撤回操作。本轮没有真正执行清除或导入。

## 逐项去除旧类名

| 原始标记 | 对应字段 | 本轮处理 |
|---|---|---|
| `profile-1`、`profile-2` | 本机客户端、候选厂商 | 使用公共原生下拉样式，候选控件父列收缩 |
| `profile-3` | 本机导入动作 | 在 [styles.css](../../src/renderer/src/styles.css) 的 720 像素断点下，按动作区的公共下拉控件分配宽度 |
| `profile-4` | 文件内逐项导入动作 | 保留 `provider-profile-action-select` 定位和布局类 |
| `browser-1`、`browser-3`、`browser-5` | 历史搜索、下载目录、站点地址 | 保留现有行布局、下载目录只读属性和原生输入节点 |
| `browser-2`、`browser-4` | 保留时间、默认站点权限 | 保留标签和控件各自的宽度分配 |
| `browser-6` | 新站点权限 | 由[网站规则表单](../../src/renderer/src/components/settings/browser-preferences.css)分配宽度，避免影响单独的工作台站点控件 |
| `browser-7`、`browser-8` | 已有站点访问和下载规则 | 保留以站点来源命名的两个下拉框和现有行内宽度 |

直接去掉旧类名曾导致 `profile-3` 在小窗从 234 缩到 72 像素，`browser-6` 在宽窗从 351 缩到 72 像素，同时把相邻站点地址从 351 撑到 630 像素。对照脚本在各组交互完成前短暂移除旧类名、测量并复原。旧版在默认和自定义配色下各有 32 次差异。用上表的限定布局规则替代后，比较前后真实源码的宽度、高度、前景色、背景色、边框、圆角、字号、内边距及焦点阴影。

历史导入脚本引用的原生 `select`、`data-provider-native-preview`、`data-provider-native-apply` 和 `provider-profile-action-select` 保留。项目自定义主题通过 [theme.ts](../../src/renderer/src/theme.ts) 和配色令牌预览。没有加载用户档案，也没有读取或更改本机实际主题。

## 计分与证据

- 旧版使用本机 `35bf3d6` 的上述五个产品文件，其余环境与修复版相同。原夹具 [desktop-settings-sections.jsx](../../scripts/fixtures/desktop-settings-sections.jsx) 的 SHA-256 是 `3cc7f6da81dae73b7c155c08af1b5f85eb951986078e2f874d78008f29c41249`，临时数据版是 `372804221cf9e2492c3c5b956085e9cd4c3f8ae4bbaae451eedbfafc2a12b1fc`。在内存中加入第二候选、非空导入条目、长站点来源及本地配色预览。仅向测试包注入字段位置，未修改原夹具。
- 每个字段在 1280×800、360×520、320×420 三个视口中，按浅色和深色分别搭配中文舒适、英文紧凑。每次测量核对浏览器无障碍树的准确名称和角色、只读状态、尺寸、中心命中、Tab 后反向返回及焦点环。另核对候选切换、两种预览取消、清除确认撤回和搜索更新。没有打开操作系统选择框。
- 旧版 100 项失败包含窄屏候选 32 项、两种预览回焦 8 项、浏览历史确认 60 项。`control-fields-reVmZZ` 是最初 576/636 的定位样本，`control-fields-AJlv65` 是 628/728 的扩充观察。最终比较保留两份 `evidence/results.json`、源文件摘要、全部字段和交互观测及 `comparison.json`。旧版运行完成只表示采样成功。
- 当前清单为 118 个文件的 557 处标记。R403 的 570 处中，556 处起始行原文一致，1 处地图无障碍翻译沿用上轮核对，12 个旧字段和 1 个旧 CSS 标记在本轮消除。仍有 270 处旧按钮、119 处旧字段和 85 处旧样式，合计 474 处需要后续核实。上轮 `audit.json` 的 `pendingVisualReview` 按历史清单统计，仍包含这次已消除的 13 处。
- 完整回归见 `tmp/r404/controls-Ty7VYI/summary.json`。原 9 个子命令、EGApproval 的 14 个回调和 552 项小窗审批反例全部通过。原设置页维持 118/118，仍覆盖 68 个初始下拉和 43×4 次按钮测量。网页端 TypeScript 检查与 `git diff --check` 均通过。

## 复验命令

在已安装项目依赖、包含交接提交的本地仓库根目录执行。程序以管道启动独立无界面进程，每次使用新的临时目录并要求正常退出。默认只测工作区，`original` 仅记录旧版，`compare` 先后运行两版并比较样式。

```powershell
$env:EG_CHROME = "$env:LOCALAPPDATA\ms-playwright\chromium_headless_shell-1260\chrome-headless-shell-win64\chrome-headless-shell.exe"
node scripts/verify-r404-controls-fields.mjs compare
node scripts/verify-r404-controls.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json
```

证据限于内存服务的真实 React 组件。没有调用外部模型或网络、系统输入、系统剪贴板、真实文件选择、真实浏览历史、Electron 或安装包。未验证所有用户字体、系统缩放、屏幕阅读器和真实厂商配置。
