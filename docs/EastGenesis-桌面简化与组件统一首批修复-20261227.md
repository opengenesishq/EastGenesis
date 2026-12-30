# EastGenesis 桌面简化与组件统一 · 首批修复

2026 年 12 月 27 日 · Windows x64 · 0.1.9 源码候选

**可以进入下一批页面迁移。** 首页、主聊和独立窗共用发送控件，普通回复默认留在对话。窄窗可以继续写、看结果、返回。已有 6 个业务文件直接使用公共控件。全桌面控件统一与正式发布仍待完成。

[修前修后实屏与复跑方法](../test-results/desktop-repair-20261227/README.md) · [源码补丁包](../test-results/desktop-repair-20261227/desktop-patches.zip) · [回退说明](../test-results/desktop-repair-20261227/source/patches.md) · [原任务书](EastGenesis-桌面简化与组件统一整改任务书-20261227.md)

## 先看用户会遇到的变化

1. 首启可以按 Tab 到“先进入工作台”，未连接也能输入草稿。[首启](../test-results/desktop-repair-20261227/desktop/keyboard-current/intro-tab-1.png) · [360 宽新任务](../test-results/desktop-repair-20261227/desktop/narrow/draft-360.png)
2. 连接后直接写任务。模型菜单保留厂商内自动、跨厂商自动和固定模型。设置常驻侧栏底部。[首页](../test-results/desktop-repair-20261227/desktop/light/home-enabled.png) · [两家模拟厂商](../test-results/desktop-repair-20261227/desktop/routes/two-providers.png)
3. 文字回答不再自动展开空成果页或显示“未通过”。只折叠完整匹配的默认任务说明，保留原文、编辑和复制。1320 × 860 内容区里，追问发送按钮上缘从约 897 移到 805，完整回到视口中。[修前](../test-results/desktop-repair-20261227/desktop/before-session/answer-enabled.png) · [修后](../test-results/desktop-repair-20261227/desktop/light/answer-enabled.png)
4. 缩小窗口后侧栏转成抽屉，成果详情单独显示，返回后草稿仍在。独立窗保留置顶和返回主窗。发送按钮默认 32 × 32，紧凑 28 × 28，默认红底白箭头对比度 5.44∶1。[窄窗](../test-results/desktop-repair-20261227/desktop/dark/chat-360.png) · [成果](../test-results/desktop-repair-20261227/desktop/panels-light/tabs-360.png) · [独立窗](../test-results/desktop-repair-20261227/desktop/dark/detached-narrow.png)
5. 运行中输入补充时保留停止，并显示“保存补充要求”。360 宽时按钮可换行。手动模式下保存一条补充，首轮结束后仍待用户继续，回环服务只收到一次模型请求。[运行中](../test-results/desktop-repair-20261227/desktop/queue/running-save.png) · [保存后](../test-results/desktop-repair-20261227/desktop/queue/manual-pending.png)

## 修复与验收

| 范围 | 本轮结果 |
|---|---|
| 键盘和弹窗 | 首启正反向、命令面板 Tab / Shift+Tab 和方向键、Esc 逐层关闭与原按钮回焦通过。首启下层未收到弹窗的焦点。 |
| 主窗、输入与详情 | 1440、1320、1024、800、600、360 六种宽度和明暗主题，主操作能命中，1206 字符长草稿内部滚动。两层 6 + 4 个页签在六种宽度均有可访问名称。独立窗验证 1100 和 600 宽。 |
| 设置和侧栏 | 21 个入口共 130 组中文详情布局，三层外壳最大横向溢出为 0 px。两主题各 140 次下拉观察均有名称。常驻设置与 Ctrl+, 一致。搜索 Esc 清空和关闭、语言取消及保存后重启、英文通用页三宽均通过。 |
| 审批与禁用 | 受管审批按会话及请求标识防重，查看和核对不占提交锁，结算后只读。布尔与字符串禁用均阻断点击和键盘激活。仅验证组件回调，未接管真实审批。 |
| 字段和主题 | 校正标签、分组、必填、描述、开关真实值、数字类型、对比度和密度。40 组字段布局，七类抽样最低文字对比度为 5.30∶1。 |
| 业务边界 | 两家可用模拟厂商时支持三种选择。仅一家可用时选择跨厂商会按原规则绑定该厂商。目录外文档被拒绝，目录内两个合成文本可加入和移除，未外发。 |

[31 项桌面检查全部通过](../test-results/desktop-repair-20261227/desktop-checks.json) · [字段实测](../test-results/desktop-repair-20261227/scripts-checks/fields.json) · [审批专项](../test-results/desktop-repair-20261227/scripts-checks/approval.json) · [构建指纹](../test-results/desktop-repair-20261227/build.json)

| 组件判据 | 上轮 | 本轮旧脚本 | 本轮复核 |
|---|---:|---:|---:|
| 基础 | 33 / 36 | 35 / 36 | 36 / 36 |
| 补测 | 15 / 24 | 24 / 24 | 24 / 24 |
| 边界 | 2 / 9 | 9 / 9 | 9 / 9 |

三组有交叉。第 33 项原脚本把 TypeScript 类型参数 `EGApprovalStatus` 识别成了一个控件。按语法树逐名核对，样板实际渲染 15 种公共控件，并保留 20 组主题、密度、宽度及命中和溢出检查。[原始输出](../test-results/desktop-repair-20261227/raw-results.json) · [复核结果](../test-results/desktop-repair-20261227/results.json) · [计数依据](../test-results/desktop-repair-20261227/source/summary.json)

类型检查、生产构建、品牌、工作台、桌面通知、审批和字段共 7 条命令均成功。源码、开发副本、构建副本共 1,928 个构建输入的摘要一致。43 个文件修改，13 个新增。无 Git 元数据，使用完整补丁和 9 个分组交付。双向应用后哈希恢复，未单独验证每个分组构建。工作区原有 `out`、`src/main` 和 `PermissionBar.tsx` 均未改动。[变动清单](../test-results/desktop-repair-20261227/source/manifest.json) · [双向验证](../test-results/desktop-repair-20261227/source/verification.json)

## 还需处理的地方

- **控件统一仍在进行。** 目前 6 个业务文件直接使用 EGButton、EGInput、EGTextarea 或 EGSelect。源码仍有 1,106 处原生声明，包含表单和必要的平台控件。先迁设置开关与下拉、工具栏、菜单和确认框，保留原生提交、权限范围及文件控件语义。[逐文件清单](../test-results/desktop-repair-20261227/source/files.csv) · [原 47 项入口表](../test-results/design-system-recheck-20261227/migration.csv)
- **下一批先收简成果页。** 手动打开时仍会重复标题、混入英文状态和零计数。360 宽时补充按钮换行，空输入的长占位提示可能只露出一部分。首页附件和工作目录需先确定个人任务入口如何传递，不添加无法提交的按钮。
- **组件接入前继续验证。** 样板审批完成后焦点落到 BODY，开发监听重载出现重复 createRoot 警告。没有稳定会话和请求标识的旧调用不能保证跨挂载防重。真实双窗审批、会话恢复、厂商故障切换和审计仍需独立验证。
- **测试范围。** 本轮使用隔离 Windows Electron、Chrome 与本地模拟服务。只检查了停止按钮的可见性和命中，未验证真实中断。未覆盖真实中文输入法、系统读屏、不同系统缩放、实际最小外框、macOS、真实云端请求、安装与升级。构建有分块大小和导入方式提示。未签名、安装或对外发布。
