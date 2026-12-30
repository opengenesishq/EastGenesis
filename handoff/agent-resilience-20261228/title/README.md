# 窄窗任务标题和审批状态复验

2026 年 12 月 28 日。英文界面 344 和 360 px 宽窗口中，「检查读书会报名表」从只能显示 5、21 px 恢复为完整的 112 px。标题栏维持 44 px，等待授权时状态文字可读，审批卡可用。与[冻结版基线](../../agent-continuity-20261228/plan-ux/accepted/README.md)对照，8 个窗口的消息区高度均保持原值。

![英文界面同一任务在两个窄窗中的前后对照](title-comparison.png)

## 使用行为

- [会话视图](../../../src/renderer/src/components/ChatView.tsx)和独立任务窗口共用[标题组件](../../../src/renderer/src/components/ChatTaskHeading.tsx)及[容器样式](../../../src/renderer/src/components/chat-task-heading.css)。标题栏内容区小于 360 px 时分成两行，标题 14 px，状态 12 px。小于 224 px 时资料按钮收为图标，保留可访问名称、悬浮提示和按下态。
- [英文 344](layout/main-en-dark-344.png) 和[中文 360](layout/main-zh-light-360.png) 的长标题按可用宽度省略。点按标题或按 Enter 可读[英文全文](layout/main-en-dark-full-title.png)和[中文全文](layout/main-zh-light-full-title.png)。超长连续字符会换行，正文可选中、滚动。Esc 关闭后焦点回到原按钮。切换任务时旧弹窗关闭。
- [主窗口 320](layout/main-en-dark-320.png)和[独立任务窗口 600](layout/task-en-light-600.png)均保留资料与更多菜单。任务已空闲时，未结算的审批仍显示等待授权，审批同步出错显示待核对。两种情形都不会显示额外的工作中提示。

## 同场景测量

每组包含 90 条消息、10 步计划、16 行草稿和 1 张工具授权卡。标题宽度按相同的 112 px 样例测量。消息区两列按等待授权和手动展开计划两种状态测量，单位为 CSS 像素。

| 界面及窗口 | 标题宽度，前 → 后 | 等待授权 | 展开计划 |
|---|---:|---:|---:|
| 英文 344 × 481 | 5 → 112 | [87](plan/en-344-481-approval.png) | [35](plan/en-344-481-inspect.png) |
| 英文 360 × 520 | 21 → 112 | [116](plan/en-360-520-approval.png) | [60](plan/en-360-520-inspect.png) |
| 中文 360 × 520 | 110 → 112 | [121](plan/zh-360-520-approval.png) | [66](plan/zh-360-520-inspect.png) |
| 中文 360 × 780 | 98 → 112 | [248](plan/zh-360-780-approval.png) | [145](plan/zh-360-780-inspect.png) |
| 英文 520 × 560 | 112 → 112 | [145](plan/en-520-560-approval.png) | [83](plan/en-520-560-inspect.png) |
| 英文 600 × 520 | 112 → 112 | [114](plan/en-600-520-approval.png) | [58](plan/en-600-520-inspect.png) |
| 中文 920 × 610 | 112 → 112 | [151](plan/zh-920-610-approval.png) | [79](plan/zh-920-610-inspect.png) |
| 中文 1320 × 860 | 112 → 112 | [315](plan/zh-1320-860-approval.png) | [198](plan/zh-1320-860-inspect.png) |

另用 392 px 的英文长标题测量，344 和 360 窗口可用宽度分别为 127 和 143 px。所有长标题样本的最小值为 123 px。**仍有局限**　344 × 481 极小窗里，手动展开计划后消息区仅剩 35 px，连续阅读需折叠计划。

## 可复验记录

- [标题专项](layout/report.json) 339/339，含 288 组布局与状态样本。主窗口 15 个宽度覆盖 320–1320 px，独立窗口覆盖 600、920、1320 px。中英文各 8 种状态，深色舒适和浅色紧凑两组搭配有覆盖。另测空白、单字和超长标题、键盘聚焦和滚动、模拟触摸、切换任务、更多菜单、资料开关及展开分栏。
- [计划检查](plan/report.json) 296/296，[审批状态补测](status.json) 32/32。沿用[原脚本](../../agent-continuity-20261228/plan-ux/review.cjs)和[补测脚本](../../agent-continuity-20261228/plan-ux/accepted/status-width.cjs.txt)。无页面错误、警告或意外网络请求。
- [Web 类型检查](typecheck.log) 退出 0。[公共按钮](buttons.json) 8 组、15 个动作，以及[折叠控件](button-collapse.log) 6 个面板入口、72 个摘要、11 个行内箭头检查通过。
- [校验记录](verification.json)中，标题专项的 460 个源码与资源文件、计划测试的 462 个文件和测试输入均与复验时工作区一致。已核对 104 张新版和 96 张基线截图的 SHA-256。

在装有项目依赖及 Chrome 或 Chromium 的环境中，从仓库根目录执行[专项脚本](../../../scripts/desktop-task-title-required.cjs)，最后一个参数指定尚不存在的证据目录。若浏览器在其他位置，可设置 `EG_CHROME` 或 `CHROME_PATH`。

```powershell
node scripts/desktop-task-title-required.cjs test-results/title-repeat-01
```

本次使用 Chromium 内真实 React 界面、本地合成会话和模拟接口。真机触控、读屏软件、安装包、真实账号和付费模型调用尚未在本专项中验证。
