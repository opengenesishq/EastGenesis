# PACK-03 输入区恢复复验

2026 年 12 月 29 日 · Windows x64 · Chrome 159.0.8154.113

**真实 React 输入区和会话状态管理通过 110 项离线断言。** 用户可以看到超限来源、上次估算用量和模型上限，选中后半段手动缩短，或打开模型选择。工具调用后提示先核对已经发生的操作。恢复、选中文本、关闭提示和切换任务均不会发起重试。

[修复前观察](before/results.json) · [修复后断言和尺寸](after/results.json) · [引擎回执](../overflow-engine/turn-results.json) · [输入文件摘要](source-hashes.json)

## 同尺寸前后对照

| 场景 | 修改前 | 修改后 |
|---|---|---|
| 单条输入，3,777 字符 | [草稿和两份附件仍在，没有超限提示](before/message-zh-900.png) | [指出本轮输入超限，可直接选中后半段](after/message-zh-900.png) |
| 工具结果加入后超限 | [输入框为空，两份附件消失](before/tool-en-360.png) | [原文与附件已恢复，提醒先核对工具记录](after/tool-en-360.png) |
| 摘要失败后仍超限，拒绝事件先于提交回执 | [只有通用路由错误](before/history-zh-900.png) | [显示历史占用和上限，保持原稿和两份附件](after/history-zh-900.png) |
| 粘贴 209,014 字符 | [输入框清空，存储只剩 200,000 字符前缀](before/long-paste-zh-900.png) | [完整原稿和图文附件恢复，并标明仅当前窗口保留全文](after/long-paste-zh-900.png) |

修复前的 9 项检查只确认采样完整、消息没有重复和没有自动派发。两处丢失记录在 `observations` 中。修复前后使用相同测试脚本、模拟附件和预览回执，产品代码分别取自独立副本。

## 已验证的交互

- [分段编辑](after/selection-zh-900.png)优先在中点附近按行选中，连续文本按完整字符簇定位。按钮只改变选区，输入替换所选部分。覆盖键盘操作及包含家庭表情的文本。
- [等待回执期间已开始新稿](after/conflict-zh-900.png)时，原稿与附件暂存，用户选择追加才合并。旧预览完成不能触发发送。编辑后新预览通过，再点击发送才提交一次。
- 回放三种协议在隔离 Electron 引擎中生成的 13 组结果，保留原消息编号与上限。10 组本地超限均恢复原稿和两份附件，包括[摘要分片](after/engine-chat-summary.png)与[工具调用](after/engine-anthropic-tool.png)。另 3 组模拟远端错误缺少可匹配的消息编号，未自动回填、重发或排队。
- 运行状态迟到时，恢复稿只能手动保存补充，未启动自动跟进。另复跑既有输入预览用例 26 项、任务本地数据清理用例和网页端 TypeScript 检查，均通过。
- 英文深色和中文浅色各测舒适、紧凑两种密度，视口为 320、344、360、600、760、900、1320 像素宽和 640 像素高。28 次布局测量中，工具警告按钮均可见且高至少 28 像素。窄屏附件栏保留横向滚动。

## 证据范围

使用离线 Chrome 临时档案，输入、图片和文档引用均为合成数据。IPC 用例模拟预览和发送回执，通过真实会话事件处理器回放引擎结果。测试记录的网页外部请求、未授权 IPC 和运行错误均为零。未连接真实模型，未访问真实附件，未验证供应商计费或安装版联调。

恢复依赖原窗口内可核实的提交记录。超过 200,000 字符的全文保留在当前窗口，关闭前须缩短或另存。恢复的图片保留名称和发送引用，已释放的临时缩略图显示 IMG 占位符。未验证重启、崩溃或跨窗口取回这些恢复稿。估算用量含预留输出，不能据此推算实际账单。

## 复跑

在已备好依赖的项目副本中运行。脚本要求新证据目录。省略最后的回执文件时只运行不依赖引擎回放的 83 项。

```powershell
$target = Join-Path ([IO.Path]::GetTempPath()) ("pack03-" + [guid]::NewGuid())
node scripts/composer-overflow-required.mjs $target test-results/context-fidelity-20261229/overflow-engine/turn-results.json
node scripts/composer-outbound-preview-required.mjs
node node_modules/tsx/dist/cli.mjs scripts/task-local-data-cleanup-required.ts
node node_modules/typescript/bin/tsc -p tsconfig.web.json --pretty false
```
