# EastGenesis 桌面收展控件复验

2026 年 12 月 28 日 · Windows x64 · 0.1.9 · 本地候选

[打开实屏对照](review.html)　[六处开关局部放大](panels/comparison.png)　[桌面正式构建截图](desktop/1320-right.png)　[本轮增量补丁](panel-toggles.patch.zip)

## 原因与修复

上次只核对了通用按钮的接入。旧组件通过图标参数、局部类名和标题栏内边距，分别决定了图形和排版。左侧和右侧按钮中心距窗口顶边曾为 28 和 24 px，终端收起图标为 15 px，窄窗侧栏入口为 17 px，部分位置还画了独立的边框和选中底色。内容区域同时存在原生展开标记、手写三角和线型箭头。

- 面板的六个入口使用 [PanelToggle](../../src/renderer/src/components/PanelToggle.tsx)。图标统一为 16 px、描边 1.8，点击范围按舒适和紧凑密度分别为 32 或 28 px，圆角 8 px。箭头按面板所在边和下一步动作改变方向。顶栏和面板内部的同一动作共用图标及名称。
- Windows 顶栏三个按钮中心统一距顶边 24 px。检查整窗截图时发现右侧三个收起入口离右边缘的间距仍分别为 12、8、14 px，最终统一读取同一边距。在宽度 1320 px 的实测窗口中，三个中心横坐标在舒适密度均为 1292 px，紧凑密度均为 1294 px。
- 64 处详情标题使用 [DisclosureSummary](../../src/renderer/src/components/DisclosureSummary.tsx)。保留浏览器原生展开、折叠和键盘语义，和文件树、最近任务、归档、工具记录等复用 14 px 的 [DisclosureChevron](../../src/renderer/src/components/DisclosureChevron.tsx)。收起向右，展开向下。超长工具输出能从全文再收回到 4000 字符预览。
- 输入区菜单有自己的菜单触发器和键盘操作。窄窗返回任务、终止终端和关闭资源保持原有动作。

## 核验结果

| 范围 | 结果与证据 |
| --- | --- |
| Windows Electron 44.4.5 正式构建 | [113/113](desktop/electron.json)。隔离用户目录，程序设置视口、主题与密度。用鼠标和键盘操作侧栏、抽屉和右侧面板，核对焦点归还、草稿保留和底部入口。宽度为 360、899、900 和 1320 px。 |
| 离线 React 整窗 | [修前 338/456，修后 456/456](panels/README.md)。含悬停、焦点、图形、尺寸和点击。重复断言覆盖不同控件与配置。离线模拟终端并核对收起不会调用停止或发送命令。 |
| 聊天与工具 | [24/24 组收展、8/8 组菜单、20/20 项补充检查](chat/README.md)。修前 20 组显示原生三角，修后为零。 |
| 工作台 | [135 项通过](workbench/report.json)。结果面板、窄窗返回、终端折叠和还焦等使用离线场景。 |
| 源码与编译 | [八条命令均成功](build.json)，包含类型检查、正式构建、品牌、工作区、通知导航、审批、字段与设置。构建有混用静态和动态导入、部分压缩后分块超过 500 kB 的提示。[收展控件专项检查](../../scripts/desktop-collapse-controls-required.mjs) 在修前源码上能检出差异，[修后通过](controls.json)。 |
| 交付核对 | [66 个路径](changes.json)，新增 5 个、修改 61 个、移除 0 个。[补丁已在隔离目录验证正反应用](patch-verification.json)。[本地核验](verification.json) 对照来源摘要、右边缘对齐、测试数量及离线页面 34 组视图。 |

64 处为源码调用点统计。已实测的界面见上表，未逐项走遍所有业务数据状态。测试没有调用真实模型、启动实际终端、替换原项目的 out 或安装应用。主进程、预加载及共享协议未改。未验证 macOS 窗口或安装包，也没有对外发布。

## 复核

在当前项目根目录运行以下命令。第一项检查控件接入，第二项核对证据、源码和离线页面，第三项重新核对两版原图与数据。

```powershell
$dir = 'test-results/desktop-panel-toggles-20261228'
node scripts/desktop-collapse-controls-required.mjs
node "$dir/verify.cjs"
node "$dir/panels/evidence.cjs" --verify
```

若需重跑桌面窗口，在包含当前依赖和新构建产物的隔离项目副本根目录运行 `node "<证据目录>/panel-electron.cjs" "<新结果目录>"`。离线整窗及聊天脚本见各目录说明。补丁以 2026 年 12 月 28 日桌面第三批最终源码为起点。当前工作区已经包含修改，无需重复应用。
