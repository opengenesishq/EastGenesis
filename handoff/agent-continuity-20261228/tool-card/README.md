# 工具卡与文件工作台复验

2026 年 12 月 28 日，四组独立浏览器复验共 34 个场景，644 项断言通过，保存了 53 张截图。四组记录的 369 份源码输入摘要一致，未记录页面异常、控制台告警或外部请求。[汇总及源码摘要](summary.json)

## 用户能看到的变化

- 展开工具卡可读到完整的长文件名。折叠箭头为 14 × 14，描边 1.9 px。用 Enter 或空格展开卡片或输出，Tab 可移至预览。触发预览不会切换卡片状态。
- 同一会话内两个工具即使同名、同路径，也分别显示「运行中」「等待授权」「已拒绝」等状态。另一会话的同编号回执不会改写当前卡片。[并发请求](review-accepted/en-approval-waiting.png) · [分别结算](review-accepted/zh-approval-split.png)
- 一次预览只发起一次文件读取。首次打开文件列表只列一次目录。切换会话时不会在新工作区自动读取上一工作区的同名文件。延迟到达的成功或失败回执不会改写新预览、批注草稿、差异或 Git 状态。[保留新草稿](delayed-accepted/aba-save-reject-settled.png) · [新工作区](files-accepted/files-incoming-workspace-b.png) · [切回原工作区](files-accepted/files-completed-return.png)

![344 像素宽的窗口中，展开后的长路径修复前后对比](tool-card-comparison.png)

对比图取自 [原画面](switch-2/compact-zh-body.png) 和 [复验画面](switch-accepted/compact-zh-body.png) 的相同区域。折叠时标题保留省略，展开时文件名中的 182 个连续英文字母可自然换行。

## 证据

| 场景 | 检查 | 截图 | 复验重点 |
| --- | ---: | ---: | --- |
| [工具卡与授权](review-accepted/report.json) | 442/442 | 21 | 8 组视口与主题组合、每组 22 条状态样本、65 组预览条件、实时回执、英文和中文并发请求 |
| [跨会话切换](switch-accepted/report.json) | 54/54 | 18 | 预览、差异与 Git 各一次读取，旧卡失效，344 像素宽度中英文布局 |
| [切回同一会话](delayed-accepted/report.json) | 112/112 | 8 | 同一会话和路径再次打开，首次访问的预览、批注读写、差异、Git 回执迟到，欢迎页旧卡不可操作 |
| [文件列表与编辑器](files-accepted/report.json) | 36/36 | 6 | 三组读取时序分别为已完成、迟到成功、迟到失败。回到原会话只恢复先前已读完的标签页，结果面板跟随会话 |

- 视口宽度涵盖 344、360、520、600、1280、1320 像素。八组样本覆盖中英文、深浅色及两种密度。输出长文从 4,000 字符展开至 4,098 字符再收起。
- 根据实际渲染颜色和祖先背景合成，样本最低对比度为状态文字 4.55、输出标签 4.97、输出正文 4.80、等待授权 4.55。数值限于被采样的元素。
- 65 组条件中，19 组显示预览、46 组隐藏。验证了写入成功已确认、相对路径、支持的后缀和授权回执。旧版已确认且缺少授权回执的写入仍可预览。仅有「用户拒绝」字样的错误不会被标成用户明确拒绝。
- 已主动打开的差异面板可以随当前会话刷新。特意保留的旧卡不得触发新工作区读取。
- 初检中，[工具卡](review-1/report.json) 393/401，8 处长路径溢出。[切换会话](switch-2/report.json) 40/52，涉及重复读取、旧卡误触、迟到结果、跨工作区预览和窄屏截断。[文件面板](files-verified/report.json) 33/36，首次打开目录在三组场景中都请求了两次。上述断言在复验中全部保留并通过。其余历史试跑目录未计入复验总数。

## 复验方式与边界

使用临时配置的 Chrome 159.0.8154.113、产品渲染组件、事件处理、状态库及文件面板的 Monaco 纯文本编辑器。测试使用两个模拟会话和模拟的 Electron IPC。没有对接真实模型、桌面主进程、业务文件或真实 Git 工作区，没有提交真实授权或保存批注。未覆盖其他语言编辑器服务、生产安装包和真人可用性。

从仓库根目录运行 `node test-results/agent-continuity-20261228/tool-card/check-evidence.cjs` 可校验本批输入及截图摘要、初检断言覆盖、检查数量与最低对比度。源码后续变更会触发摘要不符。需要新数据时，在已安装项目依赖和 Chrome 的同一环境下运行以下 PowerShell，结果单独保存。

```powershell
$d = 'test-results/agent-continuity-20261228/tool-card'
$run = [Guid]::NewGuid().ToString('N')
foreach ($suite in @('review','switch','delayed','files')) {
    node "$d/$suite.cjs" "$PWD" "$suite-$run"
    if ($LASTEXITCODE -ne 0) { throw "$suite failed" }
}
```
