# 桌面公共控件与长列表复验 · 2026 年 12 月 28 日

本批修复了定时运行详情打开后仍在屏幕外的问题，统一了记忆、定时任务、收件箱和设置中的同类控件。新增 [96 项检查](recheck/lists/results.json) 全部通过。验证覆盖真实 React 组件与本地模拟数据，未做正式安装包、真实更新或用户环境验收。

## 最影响操作的问题

在 24 条定时运行记录中用 Enter 打开第 1 条。修复前，记录已被标为已读，详情却位于列表最后，用户仍停留在第 1 行。4 组复现都看不到详情。现在打开时滚动到详情标题并聚焦，关闭后焦点回到原记录。若开启“只看未读”导致该行消失，焦点回到搜索框。用户切换筛选时，迟到的详情不会把旧记录标为已读，迟到的已读回执也不会把筛选退回旧值。

![同一操作的前后实测截图](inbox-comparison.png)

| 实测项 | [修复前](before-shell/results.json) | [最终复测](recheck/lists/results.json) |
| --- | --- | --- |
| 打开后详情可见、焦点进入、关闭后返回 | 每项 0/4 | 每项 4/4 |
| 任务状态行、计划行、运行行 | 两处没有悬停反馈，焦点外描边 | 一致的悬停底色、8 px 圆角、2 px 内描边 |
| 设置中的单行任务 | 约 42.6 px | 常规 32 px、紧凑 28 px |
| 记忆表单、计划和运行筛选框 | 水平内边距 12 / 9 / 9 px，边框和底色不同 | 三者均 12 px，文字、边框和底色相同 |
| 删除动作 | 记忆用透明底红字，计划用实心底白字 | 均使用公共危险按钮，28 px 高、12 px 水平内边距 |
| 4 个视图中仍携带旧类的可见控件，包含重复行 | 每组 126 处 | 每组 0 处 |

4 组分别覆盖 900 px 常规浅色和深色、360 px 紧凑浅色和深色。基线采集保留了当时的实际值，初版只断言关闭行为，判定缺陷请查看各组的 `opened`、`restored` 和样式记录。新增检查使用独立输出目录，可在仓库根目录直接运行 `node scripts/desktop-control-lists-required.mjs`。

## 改动与边界

- [运行收件箱](../../../src/renderer/src/components/workbench/RoutineRunInbox.tsx) 拦截旧筛选回执，保留用户手动移走的焦点。已读请求、任务身份校验和原任务入口沿用原来的主进程接口。
- [公共行按钮](../../../src/renderer/src/design-system/components.css) 统一悬停、焦点、禁用、选中和展开状态。定时任务状态改用 EGTag，清理旧开关轨道和滑块样式。保留原有开关定位类、审批和删除回调。
- [修改前清单](inventory-before.json) 与 [复测清单](recheck/inventory.json) 显示，9 份组件文件去掉 48 处旧按钮类和 19 处旧字段类。其余页面仍有 285 处旧按钮类、235 处旧字段类，以及 98 组相关 CSS 选择器。其中包含布局、兼容定位和已排除公共控件的规则，仍需要按页面实测。此处统计源码引用，和上表含重复行的渲染数量分开计算。

## 复验记录

| 检查 | 结果 |
| --- | --- |
| [公共控件 8 个脚本](recheck/summary.log) | 均返回 0。折叠入口 6 处、摘要 70 处、内联箭头 11 处 |
| [按钮](recheck/buttons.json)、[字段](recheck/fields/fields.json)、[设置表单](recheck/settings-fields/desktop-settings-controls.json) | 15 类图标、8 组按钮条件、40 组字段条件及原生表单提交通过 |
| [设置分区](recheck/settings-sections/results.json)、[视图标签](recheck/tabs/results.json)、[长列表](recheck/lists/results.json) | 118/118、60/60、96/96 |
| [中英布局](memory-40.json) | 记忆、来源、知识库、定时编辑、计划 5 个视图，1040 / 600 / 360 / 304 px 共 40 组，未发现横向溢出或未命名字段，19 项交互检查通过 |
| [任务记忆](task-memory.log)、[保留期限](retention.log)、[定时收件箱](inbox.log) | 隔离 Electron 4/4、3/3，本地模拟运行记录 5/5 |
| [Web 类型检查](web-tsc.log) | 通过 |

另附 [记忆](recheck/lists/memory-dark-compact.png)、[定时任务](recheck/lists/routine-light-normal.png)、[主题](recheck/lists/colors-dark-compact.png)、[状态页](recheck/lists/status-dark-compact.png) 的实际组件截图。截图中的任务、版本、日期与路径属于测试数据。
