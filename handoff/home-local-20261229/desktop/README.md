# 从首页生成本地计划的桌面复验

2026 年 12 月 29 日，Windows x64，中文界面。16 时 37 分的同一冻结构建通过 1,764 项断言。主流程通过 985 项，受限草稿通过 660 项，窄窗通过 119 项。共使用 13 个空白档案，启动 Electron 15 次，留存 39 张窗口截图。

## 用户在界面上能完成什么

| 操作 | 观察结果 |
|---|---|
| 未连接直接输入目标 | 执行模式下点击主操作或按 Enter 进入连接设置，返回时文字保留。“查看”权限下不提供本地规划。 |
| 首页选择“本地规划”，或在通用设置选择“规划” | [提交前](run-gR1WTO/button-02-preview.png)可见“生成本地计划”和“连接模型”。预先说明只在本机生成待审核计划，不发送给模型，也不执行任务。 |
| 输入中文、确认候选、再按 Enter | 确认候选保留草稿，不增加历史。单独按 Enter 后在原窗口显示[一份待批准 v1](run-gR1WTO/enter-02-pending.png)。 |
| 主按钮快速连击 | 同一坐标两次按下相隔 12 毫秒，第二次落在禁用状态。最终一条会话、一次目标记录、一份 v1。 |
| [项目目标](run-gR1WTO/project-01-existing-project.png) | 先取消建项目，再创建办公项目，关闭并从既有项目重开。首页草稿带入，提交前同样说明不会外发或执行。目标绑定到所选项目。 |
| 连接从可选变为不可选 | 测试配置改成需要密钥且未配置，重载后仍可明确选择本地规划。 |
| [恢复可选连接](run-gR1WTO/recovered-01-preview.png) | 已选择的本地规划保留，不自动发送。再次确认后仍只建立未绑定的本地计划。 |
| 审批与重开 | [初次生成](run-gR1WTO/button-03-pending.png)可单独批准或连接模型，没有直接执行入口。单独批准、打开连接设置再取消、关闭重开和[重启后重开](run-gR1WTO/button-05-restarted-approved.png)保留原审批、版本、目标、权限和预算。另在[待批重启](run-gR1WTO/enter-03-restarted-pending.png)后点击侧栏重开。 |

## 读书会校对计划

六个生成场景使用同一合成目标。

> 核对读书会文稿并整理校对计划，保留原文，不要执行。

首页和已有项目均产生[同样的三步](run-gR1WTO/button-03-steps.png)。每一步都说明预期产物、模型接收方尚未确定、本地规划未外发数据。第二步依赖第一步，第三步依赖第二步。

1. 界定校对范围，保留原文。未提供的资料留待确认，不覆盖原稿。
2. [列出逐段校对项目](run-gR1WTO/button-03-step-2.png)。只安排检查顺序和核对依据，不填写校对结果。
3. [整理校对计划与空白记录表](run-gR1WTO/button-03-step-3.png)。预留位置、原句、问题、修改建议、依据和待确认项。

以上仅为待审计划内容。复验没有执行校对，也没有实际生成文档。[展开的验收条件](run-gR1WTO/button-03-acceptance.png)为滚动区域，截图显示其中一段。[主流程记录](run-gR1WTO/summary.json)的 `proofreading` 项列出三步标题、依赖、预期产物和必需的验收条件。逐项比对界面与保存版本，检查原始目标和“记录表保留空白，不编造原句、问题或修订结果”等要求，重开和重启后复查。

## 草稿遇到限制时的处理

[六组保护检查](run-UUirZB/summary.json)覆盖[切到查看](run-UUirZB/guard-view-01-blocked.png)、[出现目录](run-UUirZB/guard-folder-online-01-blocked.png)和两者同时发生，每种各测未连接与恢复可选连接。策略通过设置页修改，目录通过隔离草稿注入临时文档目录后重载。

每组均保留本地规划标记、原文和已有目录。生成按钮禁用，提示原因及草稿未发送。实际点击该位置、在输入框按 Enter 均未提交。[点返回](run-UUirZB/guard-both-online-02-returned.png)后本地标记清除，重载后仍无新会话或执行。

## 截图与操作证据

- [主流程逐项检查](run-gR1WTO/summary.json)记录六个空白档案、八次 Electron 启动。每个档案退出后核对 SQLite，只有一条未绑定模型的原始会话流，任务运行记录为 0。六个档案均未创建模型尝试表，尝试数记为 `null`。会话预算字段与费用读数均为 0，未使用厂商账单。
- [窄窗结果](run-4sMgQg/summary.json)按真实内容区测量按钮边界、文字裁剪、重叠和中心命中。比较 320 像素宽的[执行](run-4sMgQg/layout-execute-320.png)、[切换到本地规划](run-4sMgQg/layout-local-320.png)、[默认规划](run-4sMgQg/layout-default-320.png)与 360 像素宽的[执行](run-4sMgQg/layout-execute-360.png)、[切换到本地规划](run-4sMgQg/layout-local-360.png)、[默认规划](run-4sMgQg/layout-default-360.png)。产品主窗最小宽度为 360，测试只在隔离进程临时降低下限。高度为 724，设备缩放系数为 1。
- 三套记录的 207 份输入摘要一致，包括构建产物、资源、启动脚本和关键源文件。分别核验[主流程](run-gR1WTO/manifest.json)、[受限草稿](run-UUirZB/manifest.json)、[窄窗](run-4sMgQg/manifest.json)的脚本、记录及截图摘要，运行后原始输入和执行副本内容不变。
- [原 75 项观察](../../agent-resilience-20261228/home-plan/summary.json)保持原样。[旧版反例复跑](run-v4CCLH/summary.json)中，选择规划后点击或 Enter 均进入连接设置，仅项目路径可建计划。[首轮截图](run-nHBqrD/button-03-pending.png)显示首页生成后标题为“新会话”。[首轮重启前后](run-fTvyeR/summary.json)均无法按目标检索。修复后两次通过 Ctrl+K 输入目标前五字并按 Enter，均回到同一会话。
- [二轮受限草稿反例](run-n6YSqO/summary.json)中，“查看”状态缺少明示的禁用原因，增加目录并恢复可选连接时[主操作变为发送](run-n6YSqO/guard-folder-online-failure.png)。发现后未点击发送。以上反例、截图调试和中间轮次均独立留存，不计入当前通过项。

## 隔离与边界

测试从独立构建复制运行文件，每个场景使用新档案。复用项目测试启动器，运行原始 Electron 主进程、预加载和渲染器。窗口透明且不接管用户鼠标和焦点，通过本机调试通道发送鼠标和键盘输入，截图来自 Electron 窗口。目标、项目和连接均为合成测试数据。

使用 Chromium 输入法组合事件，记录候选确认时 `isComposing`、Enter 和最终文字。未覆盖 Windows 原生输入法及实体触控。可用性变化通过隔离预加载接口创建和更新无密钥测试配置，再重载页面。没有启动模型服务、设置真实密钥、付费、签名或安装。

应用尝试的本机模型目录读取在主进程 fetch 入口即被拒绝。主流程拦截 30 次，窄窗拦截 6 次，受限草稿拦截 36 次。其他 fetch、Node TCP、Chromium 外部请求和外部应用调用为 0。无模型回复、工具事件、任务运行、待核对请求或本地费用增加。计数为这些场景的断言数，部分断言在不同检查点重复执行。

## 复跑

使用带成功 `npm_build` 的 `ready-run.json`、已构建 `out`、项目源码、资源、启动脚本及依赖的隔离目录。每条命令新建一份证据，控制台打印目录名。历史反例可对原始 15 时 33 分冻结构建单独传入 `baseline`。

```powershell
$build = 'D:\fixtures\frozen-build'
node test-results/home-local-20261229/desktop/replay.cjs $build
node test-results/home-local-20261229/desktop/replay.cjs $build guard
node test-results/home-local-20261229/desktop/replay.cjs $build layout
```

[复跑入口](replay.cjs)按文件核对构建副本和输入，[桌面脚本](desktop.cjs)记录各阶段、点击坐标、脱敏断言、网络拦截和退出码。
