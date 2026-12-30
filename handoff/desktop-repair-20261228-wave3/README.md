# EastGenesis 桌面第三批整改与复验

2026 年 12 月 28 日 · Windows x64 · EastGenesis 0.1.9

**当前源码可供内部试用，建议暂缓外发。** 本轮把插件筛选、文件差异和任务分配的次要动作收起，统一了基础控件调用，补了快捷键、弹窗焦点和设置下拉尺寸。复合组件、按钮旧样式、真机输入法及发布环境验证仍有工作。

先打开 [11 个界面的离线实屏对照](review.html)，点截图可看原图。另有 [整改记录和下一批任务书](../../docs/EastGenesis-桌面简化与组件统一第三批修复-20261228.md)、[设置下拉框实屏](final/styles/settings.png)、[最终源码补丁](desktop-patches.zip)、[变更清单](final/source/manifest.json) 和 [交付检查](verification.json)。当前项目已包含改动，无需再次应用补丁。只需这套源码时不要使用其他阶段的压缩包。

## 从哪里查证

| 问题 | 复验入口 |
| --- | --- |
| 实际界面变得简单了吗 | [插件原始测量](checks/compare/comparison.json)、[差异页两版对照](checks/files/README.md)、[子任务与侧聊](checks/workbench/report.json)、[输入菜单与缩放](checks/scale/README.md)、[对话与密度](checks/chat/README.md) |
| 哪些控件已统一 | [最终接入统计](final/adoption/README.md)、[保留的 7 处系统控件](final/source/remaining.csv)、[旧按钮类名按文件计数](final/styles/button-files.csv)、[复合组件与样式候选](final/adoption/残余复合组件与样式候选.csv) |
| 键盘是否会误触 | [离线配对复验](keyboard-rc/keyboard/README.md)、[正式构建 18 个焦点检查](final/routine/electron.json)、[360 像素计划编辑器](final/routine/360-escape-open.png)、[快速关闭](checks/menus/rapid.json) |
| 设置尺寸是否真的统一 | [修正前](checks/styles/settings.png)、[修正后](final/styles/settings.png)、[逐个样本](final/styles/settings.json)、[设置交互与无障碍树](final/settings-checks.json) |
| 数据和审批范围 | [历史重建](checks/history/current.json)、[消息流](checks/stream/first.json)、[乱序送达](checks/approval/reverse/result.json)、[双窗离屏拒绝](checks/hidden/run-1CpssC/evidence.json) |
| 补丁能否还原 | [补丁说明](final/source/patches.md)、[正向和反向还原校验](final/source/verification.json)、[最终版本与差量](final/versions.json)、[最终构建](final/build.json) |

## 三次取样的边界

1. 根目录的 [25 组运行记录](scripts-checks/sequence.json)、[桌面 36 项](desktop-checks.json) 和 [组件检查](results.json) 对应首次完整回归。页面截图和专项测试的具体输入见各自报告。修正前的 25 组均正常退出。机械复算 [原始结果](raw-results.json) 第 33 项将类型名 EGApprovalStatus 识别为组件，程序退出 1。以 TypeScript 语法树确认样板中实际有 15 种组件，再核对 20 个宽度、主题和密度组合，三组分别为 36/36、24/24、9/9，存在交叉。
2. [键盘修正版](keyboard-rc/versions.json) 只新增计划编辑器焦点管理和两个快捷键文件的修正。[8 组回归](keyboard-rc/scripts-checks/sequence.json) 包括正式首页、键盘、工作台、对话，以及开发构建的弹窗、叠层和两个宽度的审批样例。离线 Chrome 最终配对用 editor-final、sidebar-final、ime-after、boundary-after，共 203 项。[原始入口尝试](initial/routine/electron.json) 查不到助手模式已隐藏的命令。[第二次尝试](initial/routine/temporary-session.json) 错把命令不存在等同于搜索结果必须为空，临时会话本身也会匹配。最终脚本只核对命令缺席，并在临时会话发送应用已有的界面事件打开编辑器。未开放新入口。
3. [最终快照](final/versions.json) 在键盘版上仅调整 settings-layout.css 的下拉选择器。重新执行 [8 条命令](final/scripts-checks/runs.json)、[4 组设置实屏](final/scripts-checks/sequence.json)、[计划编辑器专项](final/routine/electron.json)、[组件样例](final/component.json) 和 [边界样例](final/edges.json)。全部 25 组没有在这个最后快照上重复执行。最终构建报告中的 ipcUnchanged 对整个 shared 目录做摘要比较，快捷键文件变更使它为 false。主进程、预加载、IPC 协议及审批策略均未调整。

## 复算

从项目根使用已有依赖运行以下只读命令。离线复算会比对当前工作区和本次快照，日后修改源码时会报告版本差异。

```powershell
$d = 'test-results/desktop-repair-20261228-wave3'
node "$d/final/adoption/adoption.cjs" --check
node "$d/final/adoption/adoption.cjs" --self-test
node "$d/keyboard-rc/keyboard/proof.cjs" --verify
node "$d/repro/score-controls.cjs" $d
node "$d/repro/score-desktop.cjs" $d
node "$d/repro/score-settings.cjs" "$d/final"
node "$d/repro/verify-delivery.cjs"
```

[对照页检查](visual.json) 使用 Chrome 离线打开本地 HTML，检查四种窗口宽度共 44 个视图、24 张原图。重新采集界面时请另建隔离副本，保留原证据。repro 下的 sequence、delta 和 appearance 为三个阶段的启动脚本，运行前将相应测试脚本放入临时 prod、dev 项目根，安装依赖并在 prod 构建。正式计划编辑器专项使用 routine-final.cjs 并指定新的输出目录。旧采集器汇总保留在 legacy-summary.json，其中把自定义按钮等计入了无键盘处理项。当前 [语法树汇总](final/source/summary.json) 和接入核对均指向 4 个需人工审阅的容器。
