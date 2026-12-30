# EastGenesis 桌面控件统一复验

2026 年 12 月 28 日　｜　Windows　｜　本地源码与隔离生产构建

[打开离线对照页](review.html)　[五组前后截图](comparison.png)　[最终 Electron 设置页](render/terminal-light-comfortable.png)　[78 处按钮逐项对照](inventory/mapping.csv)　[变更清单](changes.json)　[补丁](changes.patch)

## 结论

已修改桌面渲染层 77 个文件，其中 5 个为新增文件。项目的类型检查、生产构建、下列分项检查通过。适合继续本地试用和视觉验收。本轮未制作、安装或对外发布新版本。当前安装版与工作区已有 out 均未替换。

## 哪些地方变了

| 区域 | 具体变化 | 核对依据 |
|---|---|---|
| 侧栏和列表 | 16 px 图标列，在线状态点与历史会话的文字起点对齐。普通行 32 px，紧凑行 28 px，触屏侧栏保留 44 px。菜单内长用户名截断，键盘可展开历史和归档。 | [改前](sidebar/before.json) · [改后](sidebar/after.json) |
| 菜单与输入建议 | 共用 4 px 内边距、8 px 项目圆角、13 px 文字。去掉菜单文案里的重复图标。文件建议末行自动滚入视口，Esc 后不再被抬键事件立即重开。 | [菜单图](menus/menu-comparison.png) · [记录](menus/README.md) |
| 输入与选择 | 旧 .input、.select 等视觉规则不再叠加于 EG 表单。单项字段在纵向容器内被压到 21 px 的问题已修复，按密度恢复 32 或 28 px。开关由 40 × 22 缩为 32 × 18 px，单复选 16 px。 | [控件图](fields/comparison.png) · [记录](fields/README.md) |
| 设置 | 通用页保留 4 个下拉和 5 个开关，移除 3 个卡片框和 6 条行分隔。1280 px 中文舒适模式下正文约 805 → 725 px。780 px 英文数据保留页溢出 16 → 0 px。 | [对照图](settings/settings-before-after.png) · [窄窗](settings/settings-narrow.png) · [记录](settings/settings-review.md) |
| 工作台 | 公共标题栏、返回、刷新、关闭操作。360 px 预览标题 94.39 → 44 px。64 个场景中 62 个为 44 或 40 px，320 px 英文终端两种状态保留启停文案，换行为 72 px。 | [面板图](panels/overview.png) · [记录](panels/README.md) |
| 弹窗与命令面板 | 命令、恢复、回溯、例行任务与通用对话框使用统一标题。正文独立滚动。底栏越界由 7/24 降到 0/24，按钮中心无法点击由 10/42 降到 0/42。 | [对照图](dialogs/overview.png) · [记录](dialogs/README.md) |
| 页签与活动列表 | 浏览器、文件标签、HTML、Office 预览、修订和冲突文件 6 组新增水平键盘导航。左右及 Home、End 移焦，Enter 或空格仍由原按钮激活。页签高度紧凑模式由实测 29 px 校正至 28 px。 | [专项测试](controls/tab-activity.json) · [中英示例之一](controls/views-en-dark-compact-360.png) |

## 按钮数量怎样理解

[基线清单](inventory/baseline/bare-buttons.csv) 的 78 处使用 EGButton 的 bare 模式。7 处改用标准按钮，包括首启示例、两处任务展开、快捷键录入、活动筛选和两个面板入口。2 处改用 PanelBack。当前 69 处继续保留行、页签或菜单的结构。逐一对应的源码位置见 [核对表](inventory/mapping.csv)。

[自动差异](inventory/after/delta.json) 只能识别直接写在按钮上的监听。表中 9 个页签调用点的键盘逻辑统一放在 6 个父容器，见 view-tab-keys.ts。浏览器和 HTML 两组经过实际按键测试，其余四组做了接线核对、类型检查和构建，没有逐个执行真实文件操作。自动差异中候选不明确的 Office 预览及修订项已在核对表补齐。保留裸布局不代表所有页面视觉均已验收。

业务 JSX 当前有 663 处直接 EGButton、0 处原生 button。439 个 EG 字段保留，3 个复选控件改为即时开关。另有 7 个原生 input 用于滑块、文件或颜色选择。详见[当前完整清单](inventory/after/all-controls.csv)和[局部样式候选](inventory/after/css-candidates.csv)。候选数量不等于实际缺陷数。

## 验证范围

- [类型检查](controls/typecheck.log)和[构建日志](controls/build.log)的退出码均为 0。Vite 仍有大分块和静态、动态混合导入提示。未调整构建阈值。
- [Electron 44.4.5](render/electron.json) 在独立临时资料目录运行，首次引导、首页、设置、搜索、文件与终端共 20 张全窗截图。52 组按钮命中、悬停和键盘焦点检查通过，另测搜索清空回焦和控件几何。主题与密度由测试直接切换页面属性。[简洁工作区流程](controls/simple-workspace/latest.json) 10 项通过。
- [侧栏](sidebar/after.json) 6 组 84 项通过，改前同样的检查中有 27 项未达到目标，包括多种主题重复测量。[会话竞态](controls/races.json) 18 项通过。[页签及活动列表](controls/tab-activity.json) 74 项通过，包含 6 项源码接线核对。
- 离线 Chrome 验证使用真实 React 组件、模拟数据和隔离接口。设置覆盖 15 页、420 组、3472 个字段实例、312 项交互。菜单 685 项，公共表单 235 项，弹窗 395 项，工作台 679 项均通过。专项样本会重叠，不合并为整机验收率。
- 另通过[折叠控件](controls/desktop-collapse-controls.txt)、[公共按钮](controls/buttons.json)、[表单样板](controls/showcase/fields.json)、[原生表单](controls/native/desktop-settings-controls.json)、[模拟审批回调](controls/eg-approval.txt)、[通知导航](controls/desktop-notification-navigation.txt)和[品牌检查](controls/eastgenesis-branding.txt)。
- 未执行真实授权、回退、文件修改、模型调用、真实终端命令或用户设置保存。触屏为浏览器模拟。Windows 安装版、macOS、Linux 和真实触控设备未验收。智能路由等部分英文界面仍有原有中文文案。

## 交接与复查

主入口为 review.html，整包解压后可离线打开。截图均为实测图，实际窗口与测试夹具已分别标注。补丁基于本轮开始的工作区，已在临时目录执行 git apply --check 和实际回放，77 份结果的 SHA-256 均与工作区一致。当前工作区已含全部变更，无需再次套用补丁。

[校验信息](checksums.json)覆盖本次构建输入的 1950 份文件和原有 out 的 168 份文件。可在项目根使用 node 加本目录 verify.cjs 的完整路径，校验源码、构建输入和已归档检查。若需重采，用独立项目副本和新的空输出目录。desktop.cjs 需要已构建的 out、Electron 和 puppeteer-core。sidebar/check.cjs 与 tab-activity.cjs 通过 esbuild 在内存加载实际组件。各子目录说明列出相应复验范围。
