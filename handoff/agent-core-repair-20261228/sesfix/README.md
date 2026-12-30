# 会话恢复、计划记录与审批复验

2026-12-28 · Windows x64 · 0.1.9 · Node 24.21.0 · Electron 44.4.5

## 结论

在隔离副本中，正常退出再打开、从历史恢复已关闭任务、计划校验失败不写入假消息、双窗同时拒绝同一请求均已通过。并行挂起两项的验证使用了真实原生请求队列和模拟传输。真实桌面验证了两个串行请求，未作允许操作。APR-01 尚缺真实并行双窗下的允许与拒绝竞争、断连、撤权再授权及允许后文件与命令只执行一次的证据。

桌面脚本使用新建配置、隐藏窗口和无认证的合成本机回环服务。未使用外部模型、实际用户任务、签名或安装包。全部证据对应 [run.json](run.json) 的隔离源码与产物，主进程 SHA-256 为 `8170a59b3c54b956e2805dcd599ad1234569a69b79566d06e4831453a484c694`。采集时仓库的 `store.ts` 已另有工作树审查相关变动。本记录仅证明清单中的版本，不能直接替代后续统一候选的复验。

## 复验结果

| 检查 | 结果及证据 |
| --- | --- |
| 加载、接管和持续分发 | 原脚本 [4/8](baseline.json) → [8/8](registry-final.json)。修复前每个引擎产生 6 条，仅转发 1 条。现行和旧版文件、空闲与运行中均保留后续事件。另测 [17/17](checks/session-registry-handoff-required.cjs.log)，包含构造期、重入、撤销、并发和失败回滚。 |
| 打开和恢复 | [恢复守卫 10/10](checks/session-resume-guard.spec.ts.log)、[转录与搜索 9/9](checks/session-view-recovery-required.cjs.log)、[旧时序 41/41](history-41.json)、[实际侧栏和 store 11/11](checks/sidebar-history.json)、[通知 8/8](checks/desktop-notification-navigation-required.mjs.log)。侧栏与通知在这一组使用模拟 IPC。 |
| 健康重启 | 早期观察到[独立窗误报已关闭](prior/desktop-diagnosis2.json)和[初始列表过早返回](prior/desktop-handoff.json)。同一份构建复测[鼠标](desktop-click.json)、[回车](desktop-enter.json)、[已关闭历史](desktop-closed.json)均通过。每种各启动 2 次，退出码均为 0。两窗保留旧问答并收到同序、同标识的新事件。每次打开新增 POST 0，追问新增 1，转录追问 1 次，终态空闲、输入可用。已关闭模式还验证了同一进程中原独立窗重新接回。 |
| 目标和计划 | 上述三份桌面记录中 `rejectedPlan` 均为拒绝、无目标消息、无计划。切换到计划后同目标两次生成复用同一版本，只新增一条目标消息。冲突目标被拒绝，合成服务无新增请求。另有[本地计划 21/21](checks/local-plan-session.json)、[目标 7 项](checks/automatic-task-plan-required.ts.log)、[执行来源 8/8](checks/mission-execution-source.json)。这些检查不覆盖长对话压缩算法的质量。 |
| 审批状态与提交 | [原子快照 8/8](checks/permission-snapshot-required.cjs.log)，真实请求队列中同时保留两项。含实例更换、旧读取、过期回应、异常数据和旧接口重查。 |
| 桌面双窗审批 | [真实 Electron IPC](apr.json) 下两项按序到达。主窗和独立窗分别重载，错误实例返回 `session-changed`，两窗竞争同一拒绝得到一次 `submitted` 和一次 `already-processed`。独立窗按钮拒绝第二项，晚到响应未重复结算。两条转录均为 `user-denied`。重启时引擎实例改变，两窗卡片、待办、命令标记文件均为 0。 |
| 乱序及无回执 | 两个独立 Chrome 页面，实际组件与 store，模拟 IPC。[顺序 48/48](dual-ordered/result.json)、[逆序 49/49](dual-reverse/result.json)。挂起不回执分别在 3024 和 3041 毫秒进入未知状态，核对未重发。晚到结算后主窗与任务窗游标都为 9。 |
| Windows 执行授权 | [原先 9/11](prior/authority-9-of-11.json) 且[清理被软链接权限阻断](prior/authority-purge-error.log)。以跨平台固定字节命令重测，[五段 11+5+2+3+3 全过](authority.log)。创建软链接遇到 EPERM 后两处实际走目录联接，已核实真实路径、越界新建被拒、已有外部字节和清理目标不变。仍需有权限的受控 Windows 环境复跑原生目录和文件软链接。 |
| 构建 | [两套类型检查与构建退出码](run.json) 均为 0。[构建摘要](build-summary.log) 保留大分块提示，另有静态和动态导入重叠提示。 |

## 窄窗和旧脚本

360 像素宽时，[早期截图](prior/before-recheck.png) 中状态条挤掉核对入口。复测[核对前](dual-ordered/before-recheck.png)按钮可见，允许和拒绝禁用。[手动核对后](dual-ordered/after-recheck.png)才恢复操作。该组为浏览器夹具，输入区为简化文本框。

原存档 `dual-verify.cjs` 依赖旧接口直接提交及 `.permission-card:first-child`。[原脚本在现有实现上停于 13/17](prior/dual-apr3.json)，未计入通过。保留旧存档，另提供 [dual-modern.cjs](dual-modern.cjs) 适配原子快照、实例、重复提交回执、失败后显式重试及状态条后的首个卡片，并增加无回执超时检查。适配中曾发现[核对入口不可见](prior/dual-modern2.json)和[结算游标落后](prior/dual-modern3.json)，均已在以上顺序、逆序复验中修正。

## 复跑

从有本地依赖的隔离项目根目录运行。桌面组先使用相同来源构建。全部单项命令、产物摘要与退出码见 [run.json](run.json)。双页脚本要求全新的输出目录，Chrome 路径可由 `EG_CHROME` 指定。

```powershell
node node_modules/electron-vite/bin/electron-vite.js build
npm.cmd run test:session-restart:required
npm.cmd run test:permission-restart:required
npm.cmd run test:task-execution-authority:required
node test-results/agent-core-repair-20261228/sesfix/dual-modern.cjs fresh-ordered
node test-results/agent-core-repair-20261228/sesfix/dual-modern.cjs fresh-reverse --out-of-order
```
