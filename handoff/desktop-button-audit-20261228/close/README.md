# 关闭、清空、取消与删除按钮审查

2026-12-28 的只读基线。优先修正删除计划时的悬停文字，其次修浏览器标签关闭区与权限规则删除的反馈。对照图见 [comparison.png](comparison.png)。

## 实测结论与建议

|位置|观察|整改及回归要求|
|---|---|---|
|计划列表的删除按钮|中文舒适模式 42 × 28 px。鼠标悬停后，12 px 的“删除”文字在深红背景上对比度只有浅色 1.51、深色 1.95。英文紧凑模式使用同样的颜色。|清除旧悬停文字色覆盖。危险操作用有明确名称的按钮，字色和底色由一个变体成对管理。检查两主题下正常、悬停、聚焦文字对比度 ≥ 4.5，保留删除确认。|
|浏览器标签的关闭按钮|实测 23 × 22 px，X 图标 12 px，圆角 4 px。四组均确认鼠标已进入，悬停与静止截图的 SHA-256 相同。|纳入小号图标按钮，建议 28 × 28 px、图标 15 px。采用有效的悬停令牌和不被标签裁切的聚焦环。保留标签名、上下文与版本校验。|
|设置里的删除权限规则|32 × 28 px，14 px 白色 X 配红底，四组悬停均无可见反馈。操作改变当前草稿。|用垃圾桶或“移除规则”明确作用对象，区分于关闭。让组件控制悬停底色。保留先修改草稿、再保存生效的流程。|
|对话查找、文档、图片、设置搜索|均为 28 × 28 px、圆角 8 px。前三处 X 为 15 px，设置搜索为 13 px。部分历史 CSS 仍设成 20 或 24 px。|复用小号 X 按钮，统一尺寸、悬停、聚焦。清空后焦点回到搜索框，附件名保留在访问名称中，移除只作用于草稿。|
|恢复中心抽屉|舒适为 32 × 32 px，紧凑为 28 × 28 px，图标均为 16 px。聚焦只有阴影，若干小按钮同时出现轮廓和阴影。|共用中号 X 按钮，统一聚焦样式。抽屉继续支持忙碌禁用、关闭后归焦以及非模态导航。|
|组件样板的 EGModal|28 × 28 px，使用字符 ✕，圆角 6 px，英文时访问名称仍为中文。|复用图标按钮和本地化名称。当前为样板问题，勿外推为产品弹窗覆盖率。|
|设置返回与取消|返回应用使用箭头和文字，取消是文字按钮，处理未保存草稿的方式不同。|保留两种意图和已有禁用、确认处理。不要统一替换成 X。|

## 代码依据

下列行号对应测量时的 378 个渲染源文件摘要，路径相对 `src/renderer/src`。

- `components/workbench/RoutinePanel.tsx:347–354` 使用危险变体。旧 `styles.css:14853` 的 `.routine-panel-secondary-danger:hover:not(:disabled)` 设定红字，`design-system/components.css:62` 提供深红底色。`components/routines/routine-editor.css:27` 只约束未悬停状态。`components/workbench/WorkbenchRoot.tsx:387–388` 在删除前确认。
- `components/workbench/BrowserTabStrip.tsx:54–55` 选择裸按钮。`components/workbench/browser-tabs.css:9–10` 设置 23 px 宽、4 px 圆角和 `--bg-hover`。检查时变量为空，设计令牌中可用的是 `--eg-bg-hover`。
- `components/SettingsModal.tsx:343–347,1205–1213` 处理草稿删除，`styles.css:8176` 设最小宽 32 px。`components/settings/settings-layout.css:52` 以高优先级覆盖危险按钮的底色。`SettingsModal.tsx:533–543,563–572,1540–1545` 对应返回、搜索清空和取消。
- `components/conversation-find.tsx:118`、`components/DocumentAttachmentTray.tsx:41–48`、`components/ImageAttachmentTray.tsx:107`、`components/Composer.tsx:634–665` 对应查找与附件。`styles.css:6442,13422,13506` 的旧尺寸与实测不同。
- `components/TaskRecoveryModal.tsx:191–202,229–238` 负责恢复中心关闭和焦点。`design-system/components/Agent.tsx:272–279` 负责样板弹窗。
- 另有仅查看源码的操作，未计入 11 个样本。工作台 `DiffPanel.tsx:334–344` 的 × 会丢弃代码变更，先确认。工作台 `SideChatPanel.tsx:154–167` 的 X 用于结束侧聊。`components/experience/TaskPlanEditor.tsx:104–111` 的 × 删除计划步骤。以上行为分别保留，统一视觉时应明确其各自语义。

## 样本和边界

测试在离线 Chrome 的 1320 × 820 窗口中运行。脚本使用真实 React App、真实组件和 CSS，模拟会话、工作台数据、附件与主进程接口。浏览器标签条与 EGModal 在同一应用宿主中单独挂载。没有启动 Electron 主进程、访问实际项目、执行终端命令或发起任务。

中文舒适与英文紧凑各覆盖深浅主题，合计四组，未穷举语言和密度的全部排列。每组 11 个控件，逐一采集静止、悬停和可见焦点。焦点通过切到键盘输入后调用 focus 取得，未测试完整 Tab 顺序。点击区尺寸为沿按钮水平、竖直中心线逐像素检查命中所得。

- [controls/report.json](controls/report.json) 记录 44 个样本、132 张局部截图、11 张全页定位截图。47 项断言只证明采集有效、无非预期调用和页面报错。唯一的 4 次点击都是在内存中添加空白规则草稿，未保存。没有点击关闭、移除、删除、审批、恢复或取消。
- [verification/report.json](verification/report.json) 独立复核中文深浅色。使用唯一选择器，真实鼠标悬停 480 ms 后读取文字元素前景和不透明按钮底色，按 sRGB 相对亮度计算。浏览器标签关闭区也以真实悬停二次核对。共 4 张全页截图、4 项采集断言，零点击。
- [measurements.csv](measurements.csv) 逐状态保存位置、命中、图标、颜色、聚焦与截图路径。[summary.json](summary.json) 汇总测量。[manifest.json](manifest.json) 记录归档文件摘要，不含清单自身。
- 本报告只确认上述版本的外观、命中范围和 CSS 结果。行为依据为静态阅读。尚需在修后版本验证键鼠操作、嵌套遮挡、窄窗响应和真实 Electron 集成。

## 复核

在 PowerShell 将 `$d` 设为本归档目录的绝对路径。只检查存档一致性时使用 `node "$d\evidence.cjs" --verify`。在测量版本的项目根额外核对源码时使用 `node "$d\evidence.cjs" --verify --source`。后续版本与基线摘要不同是预期情况。

从装有项目依赖、Chrome 的项目根复跑时，请分别指定未使用的新目录名。结果写入归档下新子目录，父目录中会生成临时离线页面。两个脚本不会覆盖存档中的原始测量结果。

```powershell
node "$d\check.cjs" repeat
node "$d\confirm.cjs" recheck
```

复跑后的控件选择器随版本可能变化。采集脚本通过仍需核对实际对比度、截图、命中和行为。