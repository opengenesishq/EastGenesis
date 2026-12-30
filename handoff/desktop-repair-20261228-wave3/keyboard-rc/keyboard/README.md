# EastGenesis 桌面控件键盘复验

2026 年 12 月 28 日，在当前项目根目录通过 esbuild 编译真实 React App、侧栏、工作台、计划编辑器、对话页、回退页和键盘钩子。Chrome 159.0.8154.113 离线运行。测试使用合成会话、示例计划和内存 IPC，保留真实 React 事件、原生按钮、捕获阶段和页面焦点。

## 结论

| 项目 | 修前 | 修后 | 关键现象 |
| --- | --- | --- | --- |
| 计划编辑器 | 41/101 通过 | 101/101 通过 | 8 组双 Esc 误开回退由 8 次降至 0 次。初始焦点、双向回绕、取消与还焦恢复正常 |
| 抽屉及会话行 | 未取修前样本 | 77/77 通过 | 覆盖鼠标遮罩、首尾循环、Enter 与空格开关、菜单分层、三种会话的调用次数 |
| 输入法标志和快捷键 | 11/17 通过 | 17/17 通过 | 组合输入和 keyCode 229 均忽略，正常快捷键保持有效 |
| 普通 Esc 中间穿插输入法标志 | 2/8 通过 | 8/8 通过 | 首次 Esc 记忆已在输入法边界清空，之后的两个正常 Esc 仍可匹配 |

通过数为测试断言数。同一缺陷跨语言、窗口和模式的多次失败只说明复现范围。各轮报告内均有检查名称、实际焦点、调用次数和源码摘要。各套件浏览器异常、控制台警告、HTTP(S) 请求及未实现接口调用均为零。

## 四处点击容器

- `components/AppListView.tsx` 的抽屉遮罩用于鼠标关闭，键盘可用关闭按钮和 Escape 实现同一操作。360 与 600 像素下，打开后背景 inert，首尾循环，关闭后还焦。
- `components/RoutineEditor.tsx` 的遮罩用于鼠标关闭，内层弹窗点击处理器只阻止冒泡。首个 Esc 关闭编辑器、刷新一次、还焦“新建”或“编辑”，不关闭下层工作台。360 像素下再次按 Esc 可以按正常规则收起下层侧页。
- `components/Sidebar.tsx` 的会话行由内部原生按钮激活。已打开会话选择一次并标记已读，历史会话存在运行实例时同步一次并切换，不存在时仅请求一次模拟恢复。更多菜单不触发导航，首次 Esc 只关菜单并还焦，窄屏第二次再关侧栏。

## 证据

- [编辑器修前记录](before/report.json) 对照 [修后记录](after/report.json)。追踪的 16 份源码仅 `RoutineEditor.tsx` 不同。中英文 × 1320/360 × 新建/编辑，共 8 组。覆盖 Tab、Shift+Tab、Esc、第二次 Esc、按钮取消与鼠标关闭，另含合成长按和输入法事件。
- [修前双层弹窗](before/1320-zh-add-double-esc.png) 对照 [修后双 Esc](after/1320-zh-add-double-esc.png)，另见 [英文窄屏初始焦点](after/360-en-edit-first.png)。
- [侧栏交互记录](sidebar/report.json) 和 [窄屏菜单](sidebar/360-more.png)。
- [输入法兼容事件记录](ime-before/report.json) 对照 [修后记录](ime-after/report.json)。窗口内派发合成 KeyboardEvent，分别模拟 isComposing 和 keyCode 229。正常、组合输入、旧式标记下的快捷键判断另外执行纯函数检查。未直接驱动操作系统输入法。
- [普通 Esc 间夹入输入法事件的修前记录](boundary-before/report.json) 对照 [修后记录](boundary-after/report.json)。1320 和 360 像素，事件间隔均在 700 毫秒内。
- 两处快捷键模块变更后，最终工作区 [编辑器](editor-final/report.json) 101/101、[侧栏](sidebar-final/report.json) 77/77、[输入法](ime-after/report.json) 17/17、[输入法边界](boundary-after/report.json) 8/8，合计 **203/203**。早期同项回归不重复计数。

## 边界

外部执行全部隔离。没有启动 Electron、发起任务、真实会话恢复、提交审批、修改计划、删除或回退文件。回退预览只计数，验证到渲染器调用路径。键盘通过 Puppeteer 发送，特定输入法和长按标志以合成事件覆盖。测试主动将焦点移动到指定控件以验证边界，未覆盖全程无鼠标巡检。未验证已安装客户端、主进程、系统快捷键或真实供应商。

## 复跑

在有项目依赖与本机 Chrome 的仓库根执行以下命令。将 `$d` 指向本证据目录。每次运行使用未存在的新输出目录。返回码 0 表示全通过，1 表示断言未过，2 表示运行异常。带 `--before` 的对照脚本预期返回 1，与当前项目中其他文件保持一致，仅在内存中替换指定冻结文件。

```powershell
$d = Join-Path $env:TEMP 'eg-ui-wave3-20261228-1138\keyboard-extra'
node "$d\editor.cjs" editor-repeat-old --before
node "$d\editor.cjs" editor-repeat
node "$d\sidebar.cjs" sidebar-repeat
node "$d\ime-paired.cjs" ime-repeat-old --before
node "$d\ime-paired.cjs" ime-repeat
node "$d\ime-boundary.cjs" boundary-repeat-old --before
node "$d\ime-boundary.cjs" boundary-repeat
node "$d\proof.cjs" --verify
```

归档依据 `manifest.json`。只收录正式配对测试、侧栏回归、冻结输入、脚本和对应截图，探索性试跑不参与结论。