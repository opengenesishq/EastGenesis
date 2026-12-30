# EastGenesis 设置和插件工作台按钮复验

2026-12-28　·　仅检查界面表现　·　未修改产品代码

**同一组件在不同页面仍可呈现不同的文字、边框和交互状态。** 两个“取消”按钮的文案、变体、尺寸参数和最终 class 完全一致，渲染宽度、字号、颜色却都不同。验收需要比对按钮内层标签和图标，仅检查按钮外壳或组件引用会漏报。

![各页面按钮的默认、悬停、键盘焦点状态对照](./settings-buttons.png)

## 需要整改的差异

以下路径相对于 `src/renderer/src/`。每项均在浅色、深色和两种密度下检查。

| 场景 | 实际结果 | 触发原因及建议 |
| --- | --- | --- |
| 账单对账和 WebDAV 的“取消” | `components/settings/ProviderBillingReconciliation.tsx:170` 为 50×28，标签 12 px，深色 #F4F4F6，浅色 #161618。`components/settings/ProviderProfileWebDavPanel.tsx:160` 为 48×28，标签 11 px，深色 #9A9A9A，浅色 #6A6A6A。两个按钮外壳均为 12 px。 | `styles.css:10612` 的 `.provider-webdav-head span` 命中了按钮内部标签。把规则收窄到地址说明文字，或给说明文字单独加类。 |
| 浏览历史和插件工作台的“刷新” | `components/settings/BrowserPreferences.tsx:61` 和 `components/workbench/PluginRegistryPanel.tsx:401` 均 50×28。深色下，历史刷新边框由 #3D3D46 变为悬停 #666，插件两态都是透明，未加旧类的公共对照两态均为 #3D3D46。页面标签行高分别为 16.8 和 16.2 px。 | `styles.css:1775` 的 `.btn:hover` 改写边框，`components/workbench/plugin-registry.css:67` 强制透明。行高见后者第 142 行和 `components/settings/settings-layout.css:37`。让公共按钮管理同种变体的边框和行高，宿主保留必要的换行和布局。 |
| 数据保留的“刷新” | `components/settings/DataRetentionSettings.tsx:257-258` 外壳 12 px，标签 11 px，文字和图标跟随次要文字颜色。 | `styles.css:7693` 的 `.retention-toolbar span` 应仅作用于版本说明。 |
| 远端历史和本机导入的取消图标 | `components/settings/ProviderProfileRemoteHistory.tsx:28` 为 14 px 灰色，`components/settings/ProviderProfileManager.tsx:312` 为 15 px 正文色。外壳均为 28×28。 | `styles.css:10615` 的 `.provider-webdav-preview-head span` 命中了图标包裹层。建议限定说明文字的选择器，标准化同尺寸关闭图标。 |
| 授权额度、网关和用量的刷新图标 | 依次为字号 17 px 的 ↻、15 px 和 14 px 的 RefreshCw，均为 28×28。深色悬停时前者边框 #3D3D46，后两者为 #666。 | `components/settings/ProviderAuthorizationQuota.tsx:27-35`、`ProviderGatewayPanel.tsx:27`、`ProviderUsageDashboard.tsx:335`。统一小号刷新图标，保留各自的可访问名称、加载反馈和禁用状态。 |
| 键盘焦点 | 12 个页面样本都出现了 2 px 外轮廓和公共焦点阴影的叠加，公共对照只显示阴影。页面焦点可见。 | `components/settings/settings-layout.css:61`、`components/codex-desktop-shell.css:333` 和 `design-system/components.css:44`。统一由组件处理焦点，保留原生控件和强制颜色环境的可见焦点。 |

## 已一致的部分

账单对账及 WebDAV 的“保存”默认背景均为 #D60000、悬停均为 #B80000、文字均为白色，按钮高度均 28 px。WebDAV 多一个 14 px 保存图标，按内容自然变宽。单纯宽度不同不计为视觉缺陷。两个主题和两种密度下的小号图标按钮均为 28×28。

## 复测与证据

- 使用 `toggles/prod` 构建的五个原始 CSS 分块，顺序为 index、WorkbenchRoot、App、SettingsModal、PluginRegistryPanel。工作区、生产副本与 `toggles/input3.json` 逐文件比对 SHA-256，435 个渲染端文件中包含 64 份 CSS，未发现不一致。文件见 [source-identity.json](./source-identity.json)。
- 在离线 Chrome 159 中以 980×800、设备像素比 1 渲染真实 React 组件和模拟业务数据。测试打包时临时导出未公开组件，仅用于内存中的测试代码。覆盖 12 个页面按钮和 2 个无宿主覆盖的公共对照，双主题、双密度、默认/悬停/键盘焦点共 168 张原图。所有样本均确认启用且中心可命中，悬停和键盘焦点均核对实际伪类。控制台警告或报错、外部请求均为 0。
- [measure.json](./measure.json) 记录全部状态、类名、实际尺寸、文字、图标、边框及焦点结果。[archive](./archive) 收录 168 张截图和测试脚本。图中仅展示舒适密度的原始裁剪。
- 本次为界面取样，没有点击业务按钮、触发授权或写入设置。未覆盖完整 Electron 交互、禁用态、加载态和全部页面，不能据此认定通过整体验收。

