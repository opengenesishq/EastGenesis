# 长对话里的查找、阅读与复制

2026 年 12 月 28 日。修后 234 项对照检查和 120 项长回复追加测试全部通过。修前同一套对照检查通过 188 项，46 次未通过包含同一表格在不同操作、不同尺寸下的重复越界记录。

![长对话原尺寸前后对照](overview.png)

## 复验结论

| 窗口与样本 | 修改前 | 修改后 |
| --- | --- | --- |
| 320 × 700，中文浅色，常规，聊天字号 125%，101 条 | 30 列表格超出消息宽度 633 像素。第二个搜索结果未挂载 | 越界 0 像素，[第 51 条消息可见且可复制](current/small-second-match.png) |
| 360 × 680，英文深色，紧凑，244 条 | 表格超出消息宽度 593 像素 | 越界 0 像素，[查找可见末列](current/narrow-table-end.png) |
| 1320 × 860，中文浅色，常规，244 条 | 表格超出消息宽度 181 像素 | 越界 0 像素，列表首次挂载 19 条消息 |
| 720 × 770，独立任务窗，英文深色，紧凑，100 条 | 表格超出消息宽度 253 像素，对话区横向溢出 231 像素。追加第 101 条时首行跳到第 48 条 | 两处越界均为 0。[首行保持在第 53 条](current/boundary-after-append.png)，相对视口位置变化 0.31 像素 |

- 宽表格保留原生表格结构，可用左右方向键独立滚动。窄表格不增加键盘焦点。检索表格末列和长代码末尾时只滚动对应内容。
- 查找通过 Ctrl+F 和菜单进入，验证 Enter、Shift+Enter、上下按钮、循环、Esc 返回焦点，按消息计数。含正则字符的文本按字面查找，合成的内部思考内容未进入命中或复制结果。查找消息正文时，长回复的[最后一行](current/narrow-last-line.png)和预览命中可见。若命中只存在于 Markdown 源码语法或折叠内容中，仍按整条消息定位。
- [代码复制](current/narrow-code-copied.png)验证了拒绝后重试、逐字比对和回执状态。追底时新消息可见，回看历史时保留原阅读位置。把 36 行示例扩展至 156 行后，100 条切换至 101 条时，消息上沿相对视口从 −3751.14 变到 −3751 像素，变化 0.14 像素。
- [修前记录](original/report.json)含 112 帧和 32 张截图，[修后记录](current/report.json)含 112 帧和 32 张截图，[156 行测试](extended/report.json)含 56 帧和 16 张截图。[对照数据](comparison.json)核对了修前 426 份输入、修后 429 份输入和截图。所有页面错误、控制台警告及对外请求计数均为 0。

## 范围与复跑

离线 Chrome 挂载实际 AppListView、TaskWindowApp、ChatView、MessageItem、Markdown 和 CopyButton 等组件，使用本地模拟消息、状态、IPC 和内存剪贴板。浏览器执行点击、滚轮及按键，未读取或写入系统剪贴板，未启动 Electron、真实模型、任务或外部页面。对照包含同期工作区共享样式和对话布局更新。

从项目根目录执行。示例使用保留的修前和修后快照；复跑时在同级创建新的测试目录，原始记录保持不变。修前预期返回 1，具体失败写入报告。比较脚本还会核对运行时的工作区源码，后续源码变化会显示差异。

```powershell
$t = "$env:TEMP/eg-desktop-flow-1228"
$e = "$t/long/recheck-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Path $e | Out-Null
Copy-Item -Path "$t/long/archive/*.cjs","$t/long/archive/*.tsx" -Destination $e
node "$e/verify.cjs" "$t/before" original
node "$e/verify.cjs" "$t/prod" current
node "$e/verify-tall.cjs" "$t/prod" extended small,boundary
node "$e/compare.cjs" original current snap4.json extended
```
