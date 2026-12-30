# MODE-01 首页权限与连接状态复验

2026 年 12 月 28 日，Windows 本机隔离环境。可查阅 [run4 界面报告](run4/report.json)、[主窗口截图](run4/main-view-click.png)、[360px 界面](run4/required-plan.png) 和 [任务落盘报告](run4/personal-task.json)。

- 首页、独立任务窗和业务线任务入口采用相同规则。起始策略取用户默认、业务线权限上限、草稿或分叉约束中更严格的一项。需要验收的执行任务先规划，只读任务保持查看。设置默认值未变化。
- 主进程按当前策略复核。显式超出业务线权限或预算的请求仍拒绝。创建后到首次发送之间权限变化时保留原回执，阻止越权发送和自动重试。已发送的相同请求仍返回原回执。
- 已授权账户无需同时填写 API Key。首页保留用户选择的范围，单一可用连接不再悄悄改动跨厂商设置。冷却时提示本地重试时间，保留一个连接设置入口。到期只刷新本地连接状态，保留原草稿，等用户发送。可对照 [冷却提示](run4/cooldown-notice.png) 和 [到期后恢复发送](run4/cooldown-draft.png)。
- run4 通过 25 个真实 React 界面场景、24 个默认值与业务线组合，包含按钮、回车、中文输入法、快捷键、实时切换、旧草稿、授权账号、冷却和窄屏。后端另通过 12 个临时目录用例，含首次发送、并发、重开回执、验收计划和发送前权限变化。[19 个首页路由断言](../routing/welcome-scope.log) 及 [两套 TypeScript 类型检查](../routing/verified-typecheck.log) 通过。
- 本组浏览器使用合成配置和拦截 IPC。后端使用项目设置、任务服务、任务内核、回执、转录与计划存储，模拟会话创建和消息投递。真实 Electron 源码构建、本地模拟模型和文档交付另见 [路由与首问复验](../routing/README.md)。真实云厂商、安装包和线上使用仍待验证。

## 复跑

从仓库根目录指定新建输出名，保留原结果。首条命令会创建输出目录。需要本机 Chromium 或用 EG_CHROME 指定路径。

```powershell
node scripts/welcome-task-strategy-required.mjs test-results/agent-core-repair-20261228/defaultmode/run5
node --import tsx scripts/welcome-personal-task-runtime-required.cjs test-results/agent-core-repair-20261228/defaultmode/run5/personal-task.json
node_modules/.bin/tsx.cmd scripts/welcome-scope.spec.ts
npm run typecheck
```

run1 和 run2 留作早期排版及策略对照。run3 增补授权账号和冷却状态。run4 收起重复的设置入口并核对了到期后的输入内容。
