# 权限、附件、窄窗与查找复验

## r403 专项入口

[四项界面结果](r403/ui-only.json)对应[候选清单](r403/manifest.json)，含 8 份子报告和 192 张截图。旧版断言以 [QA-01 逐条对照](qa01/README.md)为准。另见[控件登记与桌面协作焦点](controls-dev/README.md)、[同版键盘轨迹](keyboard/r403/review.json)和[知识引用](knowledge/README.md)。开发对照与同一候选的实测分开，多个入口引用的同一测试只记一次。

## 原条件如何复跑

四项都使用隔离数据和自动化输入。窗口策略和聊天组件在无界面 Chromium 中运行，360 像素分类使用不可见且不可聚焦的 Electron 窗口，加载构建后的 preload 与 renderer。审批、模型和本地文件场景由脚本限定。未接入真实厂商，未签名、安装或发布。测试不能代替实体触摸、系统缩放、无障碍、输入法或真人验收。

| 编号 | 原验证入口 | 判断依据 |
|---|---|---|
| MODE-01 | [桌面策略](../../../scripts/welcome-task-strategy-required.mjs) 和 [任务运行](../../../scripts/welcome-personal-task-runtime-required.cjs) | 主窗和独立窗各三档、两种提交方式。逐项核对显示、设置、提交参数、策略解析。附加检查更严格的业务限制、待审计划、重试、离线计划和恢复 |
| UI-01 | [旧附件脚本](../../agent-core-repair-20261228/preview/run.cjs) | 源码样式与构建样式分别运行 23 个场景。原脚本之外再逐行核对追问初始可见 9 次、聚焦 15 次、阻止原因 12 次、首条审批 12 次、停止可用 15 次。相同场景不重复算产品通过数 |
| UI-02 | [旧窄窗脚本](../../agent-core-repair-20261228/ui/electron/run-electron.cjs) | 360 × 540 内容区，中文和英文分别测深色紧凑与浅色舒适。五类筛选逐一点击、键盘选择，返回及重载仍有草稿，发送为零 |
| UI-03 | [公开消息](../../agent-core-repair-20261228/ui/long/verify-public.cjs)、[长消息](../../agent-core-repair-20261228/ui/long/verify-header.cjs)、[超高消息](../../agent-core-repair-20261228/ui/long/verify-header-tall.cjs) | 320、360、720、1320 像素。折叠命中展开、纯源码行号、Esc 回原焦点、精确复制、阅读位置、私有推理不可查。长文经过 100、101、244 条消息边界 |

## 证据与反例

[开发预检](candidate/summary.json)四项通过，汇总保留 8 份子报告、192 张截图、进程记录和日志的 SHA-256。该目录来自开发隔离副本，不能直接用于冻结候选判定。预检中公开消息的旧模拟接收方与所选模型不同，截图底部可见外发核对失败。查找断言未读取该提示。后续复验时同步了空白草稿的会话、摘要和模型字段。

- [首次试跑](trial1/runs.json)保留浏览器临时目录与资源文件名适配问题。本地用户路径已脱敏。
- [第二次试跑](trial2/layout/results.json)的源码样式只有 289/318，通过进程退出码单独判断会漏掉 29 个失败。旧附件模拟预览缺新会话标识、摘要和来源信息。运行器按[现行预览样例](../../../scripts/fixtures/composer-outbound-preview.jsx)在临时副本补字段，并按 Vite 语义加载音频工作线程资源。原脚本和原断言保持不变。
- [核验器](verify.cjs)复核每项实际计数、源码、样式、加载文件及截图。开发预检的临时副本上，篡改退出码、策略、追问可见性、布局断言、发送次数、查找数量、源码摘要、警告、总判定、截图索引和图片内容的 11 个反例均未通过。恢复后通过。

## 命令

从项目目录运行。首个参数为已构建的隔离目录，第二个参数为从未使用的新目录。运行器会在试验前后重新计算存在的候选清单。核验器单独复核时保留已有汇总。

```powershell
node test-results/eastgenesis-r4-20261230/ui-probes/run.cjs $build $newFolder
node test-results/eastgenesis-r4-20261230/ui-probes/verify.cjs $build $newFolder
```

[回归入口检查](subcommands.py)只读解析两份同一候选的归档。先比对启动记录、父进程退出、原始日志摘要和候选清单，再逐行校验 npm 正文与嵌套顺序。默认 67 组、核心 21 组，含父入口和内部 npm 分别有 70、23 次启动。展开得到 144 条命令，去重 137 种。连续的 `&&` 与总退出码用于判断子组结果，无法据此得到每一条底层命令的独立退出码。

```powershell
python -S -X utf8 test-results/eastgenesis-r4-20261230/ui-probes/subcommands.py --self-test
python -S -X utf8 test-results/eastgenesis-r4-20261230/ui-probes/subcommands.py --full $full --core $core
```

自检读取 R3 归档并拒绝 12 个日志及进程反例。用临时副本模拟本轮归档格式后，额外 8 个摘要被修改的反例均被拒绝。自检不更改本轮看板。

## 预检和冻结候选的证据合并

[A02 预检](a02/ui-only.json)核验 8 份报告、192 张截图及进程记录和日志，共 209 份证据。四项界面观察保留在 `previewRows`，正式验收列表 `checks` 为空。A02 的默认回归返回 1，禁止用该构建的界面结果替代正式候选。

[合并脚本](merge.py)只读取已存在的原始证据，不会启动应用、浏览器或重跑 npm。以下命令从项目根目录执行。`$uiBuild` 指向本轮 UI 隔离目录，`$uiResults` 指向本目录下该轮报告文件夹，`$frozenManifest` 指向独立构建环节确认的清单。未指定候选和清单时只能做预检。每轮使用新目录，已存在的文件必须内容一致。

```powershell
$probes = 'test-results/eastgenesis-r4-20261230/ui-probes'
python -B -S -X utf8 "$probes/test_merge.py"
python -B -S -X utf8 "$probes/merge.py" --ui-build "$env:TEMP/eg4-a02-ui" --ui "$probes/a02"
python -B -S -X utf8 "$probes/merge.py" --ui-build $uiBuild --ui $uiResults --candidate $candidate --frozen-manifest $frozenManifest
python -B -S -X utf8 "$probes/merge.py" --ui-build $uiBuild --ui $uiResults --candidate $candidate --frozen-manifest $frozenManifest --full $full --core $core
```

正式 UI 证据包含清单原件和 `ui-only.json`。默认和核心入口均成功并与该清单匹配后，才生成 88 行 `subcommands.csv`、带原始日志摘要的 `regression.json` 和中间结果 `partial.json`。后者汇总四项 UI 专项及 QA-01 入口结果。合并脚本不会改写总看板或签名发布结论。

完成[旧用例逐项核对](qa01/README.md)后，以相同候选目录 `qa01/<候选>/board.json` 的五项为准，避免将三份阶段结果重复统计。r401 的两条原始回归入口都通过，但[旧清单](qa01/r401/comparison.csv)仍有 12 项流式用例不符。[隔离修复对照](qa01/repair-control.json)独立保留，未改写 r401 结论。

[离线测试](test_merge.py)使用 R3 归档和临时测试数据核对 88 行的入口、顺序、命令、日志标记及判定。覆盖两条入口各四种文件改动和八种进程或清单异常，另检验预检隔离、重复核对以及拒绝覆盖已变化的证据。
