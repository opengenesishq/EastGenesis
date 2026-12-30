# 第二批桌面修复复验

2026 年 12 月 28 日，Windows x64，EastGenesis 0.1.9。代码和测试记录用于内部验收。应用运行使用隔离副本、临时用户目录和模拟数据。没有安装、发布、签名或对真实任务作出授权。

[实屏对照](review.html)　·　[静态预览](compare.png)　·　[变更说明与下批范围](../../docs/EastGenesis-桌面简化与组件统一第二批修复-20261228.md)　·　[逐处控件清单](source/remaining.csv)　·　[完整补丁与分包](desktop-patches.zip)　·　[应用和回退](source/patches.md)

## 看这几处

| 关注点 | 复验结论 | 记录 |
|---|---|---|
| 界面与流程 | 36 项组合判据，含隔离生产桌面和下列专项。深浅主题各 21 个设置入口、65 个视图，三层外壳横向溢出最大 0 px。默认与展开页每色采集 140 个下拉实例，均有可访问名称。 | [逐项结果](desktop-checks.json) · [深色设置](desktop/settings-dark/electron.json) · [浅色设置](desktop/settings-light/electron.json) |
| 表单与菜单 | 50 个文件的 615 处事件绑定与上批一致，其中 46 个设置子页 367 处。40 组字段测量，另测 8 组局部布局。表单模拟中取消无提交，按 Enter 提交一次，随后点击一次又增加一次。 | [静态对照](checks/fields/ast.json) · [局部布局](checks/fields/render.json) · [表单](scripts-checks/form.json) · [字段](scripts-checks/fields.json) · [菜单](checks/menus/check.log) |
| 成果 | 正式构建在两主题 1440、1320、1024、800、600、360 px 复核工具打开和折叠、页签名称与返回。真实组件另测 135 项。 | [生产窗口](desktop/panels-light/electron.json) · [演示失败与证据](checks/panels/README.md) |
| 侧栏与恢复 | 同一 41 项时序测试在上批、本批初版、定稿分别有 27、25、0 项不符。另两轮 43 项流式和历史重建使用相同输入，结果一致。 | [上批](checks/history/prior.json) · [初版](initial/history.json) · [定稿](checks/history/current.json) · [流式](checks/stream/README.md) |
| 审批 | 两个 Chrome 页面模拟传输，有序 46/46、乱序 47/47、窄窗 51/51。两轮离屏 Electron 使用真实 IPC 传输和测试桥，各 33/33。 | [有序](checks/approval/verify-08/result.json) · [乱序](checks/approval/verify-09/result.json) · [360 × 520](checks/approval/narrow-01/result.json) · [离屏双窗](checks/hidden/README.md) |
| 公共组件 | 基础 36/36、补测 24/24、边界 9/9。核查 15 种组件、20 个视口与主题密度组合。样板结算回焦到结果标签，两次热更新均无重复挂载警告。 | [复核](results.json) · [旧算法](raw-results.json) · [弹窗与焦点](dialogs.json) · [热更新一](layers.json) · [热更新二](layers-front.json) |
| 构建与回退 | typecheck、build、品牌、工作台、通知、审批、字段、表单共 8 条命令。1,933 个构建输入在工作区及两份副本保持一致。完整补丁与 6 组补丁分别检查正反应用。 | [命令](scripts-checks/runs.json) · [构建摘要](build.json) · [文件清单](source/manifest.json) · [逐字节比对](source/verification.json) · [最终核对](verification.json) |
| 辅助预览 | 对照页在 1240 和 360 px 下共检查 44 组，逐张解码截图、检查原图链接与横向溢出。 | [本地页面检查](visual.json) |

表格中的专项有交叉，不相加为独立用例总数。对照页的上批截图来自 [12 月 27 日首批记录](../desktop-repair-20261227/README.md)。本批定稿从此目录根部读取。**initial 是本批中途快照，已被替代，请勿使用里面的补丁。** 早期复验中的原始路径和截图名称是采集时的引用，归档仅选入代表性截图。

## 对测量方法的修正

1. [旧时序脚本结果](initial/old-store-races.json)的 26 项有 14 项不符。它从旧侧栏源码抽取函数，遗漏新依赖。保留其状态检查，将侧栏改为挂载实际 React 组件，原 3 个场景均保留，增加 15 个交互。三版使用同一套 [41 项脚本](checks/history/store-races-adapted.cjs)。侧栏使用模拟 store，状态测试使用实际 store 和模拟 IPC。未覆盖已交给主进程的历史恢复在内部改变当前会话的所有情形。
2. 操作栏重排后，原 600 px 测试在“核对待办”消失处[落到空白区域](checks/approval/prior-coordinate-600.json)，未实际覆盖第二次点击。改在 360 px 复现同一坐标从核对切换到拒绝的条件，先断言真实命中拒绝，再验证 500 ms 内没有多提交。另测宽栏、长说明和窄栏滚动。两窗各快速触发 5 次拒绝，各实际发出 1 次，内存队列仅结算 1 次。真实授权、执行器、产品 IPC 注册及持久化审计不在此验证中。
3. 字段初测使用固定延时，偶尔采到颜色过渡中间值。改为等实际过渡完成再测。旧控件脚本第 33 项把 TypeScript 类型参数 EGApprovalStatus 误算为第 16 种组件。复核使用语法树和实际渲染名称，保留四通知、菜单命中、路径、溢出与只读入口断言。[类型计数](source/summary.json) · [样板测量](controls.json)
4. 检查按 CSS 内容视口计量。保存补充、取消设置、切换语言重启使用本机合成数据。停止任务仅测按钮能否命中，未实际中断。可访问名称来自 Chromium 可访问性树。输入合成、读屏、系统缩放和真实设备仍有差别。构建仍提示部分分块偏大以及静态和动态导入混用。

## 离线复算

在本目录运行。第一条会读取项目源码、补丁和现场记录，核对本批交付时的内容。继续开发后源码摘要会变化，其余三条仅依赖归档的测量数据。最后一条保留旧算法，第 33 项会导致退出码为 1。无需启动客户端。

```powershell
node ./repro/verify-delivery.cjs
node ./repro/score-desktop.cjs .
node ./repro/score-controls.cjs .
node ./repro/check-results.cjs .
```

按 [补丁说明](source/patches.md) 使用解压目录内的 verify.py 校验完整包和源码。当前源码直接使用 candidate 模式。校验脚本依赖解压目录中的 SHA256SUMS.txt 和全部补丁，source 下的脚本副本供审阅。源码包校验只含 src 和 scripts 共 1,913 项，构建摘要另计资源和配置。完整包 SHA-256 为 `bba653edbd7dcdf4b50c2ba81f07e7450d4f38311e67f5c17986a62976a117c6`。

## 隔离复跑

准备只含项目文件和已装依赖的两个独立目录 prod、dev，不带真实配置、用户数据或凭据。把 repro 内的 cjs、tsx 和 record-build.ps1 放到两个副本根目录。将 [sequence.ps1](repro/sequence.ps1) 放在它们的共同父目录。本轮在 Windows 上串行运行前台 Electron，避免抢焦点。每轮使用全新的输出目录。开发测试会触碰副本样板文件的修改时间。

```powershell
# 从 prod 副本运行
pwsh -NoProfile -File ./record-build.ps1 ../gate
node ./component-audit.cjs ../source
node ./verify-components.cjs ../suite
node ./edges.cjs ../bounds
pwsh -NoProfile -File ../sequence.ps1
```

[25 组采集记录](scripts-checks/sequence.json)逐组列出退出代码，本轮全部为 0。复算使用各生产组的 electron.json 和开发组的 result.json。production 放在 production-current.json，keys 对应 desktop/keyboard-current，suite 和 bounds 分别对应 component.json 和 edges.json。请在独立目录整理新数据，保留本批证据。专项脚本从项目副本根目录运行，输出放入新的临时路径。字段对照脚本需要在其目录上两级放入名为 baseline 的上批项目副本。

```powershell
# $checks 指向 checks 的临时副本，$capture 指向新建的空证据目录
node "$checks/history/store-races-adapted.cjs"
node "$checks/stream/store-stream.cjs"
node "$checks/approval/dual-verify.cjs" "$capture/ordered"
node "$checks/approval/dual-verify.cjs" "$capture/reordered" --out-of-order
node "$checks/approval/narrow-verify.cjs" "$capture/narrow"
node "$checks/hidden/run-hidden.cjs"
```
