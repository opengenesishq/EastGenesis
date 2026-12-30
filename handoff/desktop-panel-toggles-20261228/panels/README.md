# EastGenesis 面板开关对照

2026 年 12 月 28 日，使用离线 Chrome 159.0.8154.113 编译并加载实际 React App、侧栏、工作台和终端面板。两轮使用相同脚本和同一份内存数据。

| 项目 | 冻结版 layout/prod | 修后版 toggles/prod |
| --- | --- | --- |
| 验证断言 | 338/456，退出码 1 | 456/456，退出码 0 |
| 三个顶部控件的中心高度 | 左侧 28 px，右侧两处 24 px | 统一 24 px |
| 图标 | 15、16、17 px，描边 1.8 或 2 | 六处 16 px，描边 1.8 |
| 点击范围 | 舒适模式下终端收起 28 px，其他 32 px | 舒适 32 px，紧凑 28 px，圆角均 8 px |
| 右栏和终端开关 | 顶部图标无方向变化，内部收起按钮样式不同 | 图标随开合反向，展开后与内部收起图标一致 |
| 交互 | 24 次鼠标点击和 24 次键盘激活 | 24 次鼠标点击和 24 次键盘激活 |

测试覆盖左侧栏收展、窄窗抽屉入口、顶栏右侧开关、顶栏底部开关、右侧面板收起、终端收起。另验窄窗返回任务按钮的文字、左箭头、可点区域和还焦行为。返回按钮有文字，单独验证，未套用纯图标按钮的方形尺寸。

## 页面与记录

![静止状态下六处开关对照](comparison.png)

六列均使用相同静止态。静止图采集前将鼠标移出目标、移除控件焦点，核实活动元素为 BODY、各目标均无悬停和焦点、中心点可命中。六列从舒适模式宽窗双面板及[窄窗](after/light-comfortable-zh-narrow.png)原图按实际位置裁剪，原像素放大 3 倍。旧版窄窗入口的轮廓是按钮本身的静态边框。另存[真实焦点示例](after/light-comfortable-zh-wide-both-focus.png)。

- [旧版展开双面板](before/light-comfortable-zh-wide-both-plain.png) 和 [新版展开双面板](after/light-comfortable-zh-wide-both-plain.png)。
- [英文紧凑悬停态](after/dark-compact-en-wide-hover.png)、[中文窄窗侧栏](after/light-comfortable-zh-drawer.png)、[右侧返回](after/light-comfortable-zh-side-back.png)、[终端返回](after/dark-compact-en-dock-back.png)。
- [旧版原始数据](before/report.json)、[新版原始数据](after/report.json)、[样式明细](measurements.csv)、[摘要和变更文件](summary.json)。

每版 36 张截图、56 个状态样本。中文舒适和英文紧凑各测浅色、深色，使用 1320×820 与 360×560 两种窗口。中文使用真实鼠标点击，英文使用 Enter 与 Space，检查浏览器原生 click 事件的 isTrusted 和 detail。测试主动设置目标焦点，采集真实鼠标悬停和键盘可见焦点。读取样式前结束 CSS 过渡以比较稳定状态。未覆盖八种语言、密度和主题的全排列。失败数是断言数，重复出现的同一问题合并理解。

所有桌面接口均在内存模拟。终端面板只显示未启动状态，启动函数仅计数，未创建终端、发送命令、结束进程或启动 Electron。未连接外部网络。两轮异常、未实现 IPC 和页面 HTTP(S) 请求均为零。

## 复跑与核验

以下命令在 Windows PowerShell 7、Node.js 和桌面 Chrome 环境中执行。证据目录可单独复制。摘要校验只需要 Node.js 及本目录文件。重新编译旧版与新版需要对应项目源代码及已有 node_modules，含 esbuild 和 puppeteer-core。两轮分别记录 374 和 378 份实际参与打包的渲染器源码摘要。

```powershell
# 从本证据目录核验原始数据和清单
.\replay.ps1 -VerifyOnly

# 如果证据目录与 layout、toggles 同级，可全套复跑
.\replay.ps1

# 移动后可显式传入两个冻结项目根目录
.\replay.ps1 -BeforeRoot 'D:\snapshots\layout\prod' -AfterRoot 'D:\snapshots\toggles\prod'
```

全套复跑会在本目录下创建独立的新目录，不会覆盖原始记录。它执行相同的 check.cjs 和 fixture.tsx、生成对照图，再通过 evidence.cjs 验证正式结果。冻结旧版预期返回 1，新版预期返回 0，脚本异常返回 2。若使用另一个版本单独验证，在对应项目目录运行 `node "证据目录\check.cjs" repeat`，结果保存在证据目录内，repeat 需是未存在的子目录名。

旧版 118 个未通过断言包含样式、几何、属性和方向等重复项目。页面静止态另加独立采集校验，不计入 456 项交互及样式断言。manifest.json 列出所有正式数据、原图、脚本与说明的 SHA-256。