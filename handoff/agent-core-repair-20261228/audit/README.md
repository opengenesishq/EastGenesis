# 审批决定、执行结果和会话恢复复核 · 2026-12-28

**结论**　双引擎审批与效果专项 48/48，侧栏历史导航 11/11，独立复核的 Phase 2 适配版 48/48。三组有交集，不能相加。原 Phase 2 脚本因查找旧函数片段退出 2。本次使用 Windows 临时目录、模拟模型响应和本地数据。未连接外部厂商、操作真实用户文件、签名、安装或发布。

## 用户会看到的变化

- 同意某次操作后，如果输入、目标、任务、授权或策略发生变化，执行前重新核对。失效时停止，保留用户曾同意的事实。只有明确拒绝才归因给用户。无来源的历史决定保持未知。
- 两个窗口重复回应只结算一次。批量停止、撤权会分别记录每个待审批请求。规划时的审计进应用私有目录。切换到规划或查看后，不在项目中补写日志。
- 工具已写文件、效果账本结算失败时，保留文件和待核对状态，拒绝普通重试。拒绝后的账本写失败同样要求核对，并保留拒绝原因。审计文件无法写入时，工作台和导出清单标出缺失，诊断不含输入、凭据或路径。
- 原生引擎、事件、快照、转录及回执使用同一审批结果。过期回执不能把已确认效果降级。改动涉及的文件与摘要见[清单](results.json)和[后续复验](recheck.json)。

## 结果与证据

| 检查 | 修复前 | 当前复核 |
| --- | --- | --- |
| 历史 `audit.cjs` | [退出 1](audit-before.json)，中断和撤权无记录，写失败无信号 | [退出 0](audit-after.json)，14 场景均匹配请求、脱敏、各一条决定。直接调用的样本未建立真实运行、工具执行和效果标识，未产生的字段留空 |
| 拒绝分类 | 旧 20 项有一项错误要求把无来源拒绝归因给用户 | 修订该项并新增 3 项，23/23。原运行时 6 项[改前](legacy-denials-before.json)和[改后](legacy-denials-after.json)均通过 |
| `test:native-tool-audit:required` | 新增覆盖 | [48/48](native-tool-audit.json)。OpenAI 与 Anthropic 原生执行路径各 22 例，共享运行时两种存储各 2 例批量停止和撤权 |
| `test:studio-delivery-audit:required` | 增加失去授权和审计缺失场景 | 5/5。使用实际保存处理程序、临时工作流存储和 ZIP。对应命令与逐项结果在 [confirm2](results.json) |
| 现有回归 | 覆盖互有交集 | [待审批同步](pending.json) 7、原生搜索 10、效果恢复 7、[工作流身份](workflow-audit-identity.json) 8、准备区[权限](preparation-permission.json) 9 和[生命周期](preparation-permission-lifecycle.json) 7、议事 7 和 3，全部通过 |
| `test:sidebar-history:required` | 历史脚本寻找已移除的 `openHistoryEntry` | [11/11](sidebar-history.json)，在隐藏 Electron 窗口挂载真实侧栏和状态存储，模拟 IPC。覆盖不存在、唯一匹配、多匹配、关闭、双击、后一次选择优先、查询失败和缺标识 |
| 原 Phase 2 入口 | 改前和改后均退出 2 | [适配器](phase2-adapter.cjs) 保留前 44 项，后 4 项沿用旧期望并读取已挂载侧栏的动作。[结果](phase2-adapted.json)按原分组为 11、10、6、11、6、4 |
| 首次进入工作区 | 仅合并批次一复核 | [10/10](simple-workspace-ui.json)，缺模型转设置再返回保留输入。[首屏](simple-workspace.png)和[输入后](simple-workspace-typed.png)供核对。[导航静态契约](work-os-navigation.json) 3/3 |

审批专项从 Electron 主进程调用两种原生工具路径，模型回复为合成数据，文件和存储实际落盘。每例核对工具调用、审批请求和结算的关联标识，分别从完整转录和精简回执重建审批后的快照。故障注入覆盖两个存储的审计写失败，以及用户拒绝后和物理写入后的效果账本替换失败。临时 GUI 授权失败使用模拟授权器，未执行真实桌面自动化。ZIP 检查未覆盖用户手动操作完整安装版。

## 批次与复跑

[命令清单](results.json)中 `code` 为子进程退出码，`excerpt` 为脱敏摘录。SHA-256 对比按采集时的副本记录。冻结源码不包含历史结果目录，所以旧复验脚本在 `before` 栏为空，实际测试读取原历史样本的副本。

1. `combined1` 为首次合并副本。双工程类型检查和构建退出 0，[专项严格检查](tsconfig.audit.json)退出 0。构建仍提示静态与动态导入重叠、部分分块超过 500 kB。[构建摘要](recheck.json)仅属于这一批。原生审批和侧栏的该批记录分别在[审批明细](native-tool-audit-combined1.json)和[侧栏明细](sidebar-history-combined1.json)。
2. `confirm2` 在更新后的 OpenAI 引擎、状态存储和 npm 入口下复验审批、拒绝分类、回执、导出及侧栏。开始于 2026-12-28 10:10 UTC。
3. `confirm3` 与 `confirm4` 在新的状态存储下再次通过侧栏 11 项、Phase 2 适配版 48 项和待审批同步 7 项。[后续复验](recheck.json)含结果和摘要。最后一次侧栏复验在 10:14 UTC。额外 9 个脚本的严格类型检查和 Office 测试修订见[Windows 专项](../portability/README.md)。

在隔离副本根目录执行以下命令，保留对应历史目录。适配器和旧拒绝检查只读取原脚本，侧栏命令会写副本内的测试结果。

```powershell
npm run test:native-tool-audit:required
npm run test:sidebar-history:required
npm run test:studio-delivery-audit:required
node --import tsx scripts/native-tool-denial-reason.spec.ts
node test-results/phase3-independent-20261224/repro/project/audit.cjs
node test-results/phase3-independent-20261224/repro/project/pending.cjs
node test-results/agent-core-repair-20261228/audit/legacy-denials.cjs
node test-results/agent-core-repair-20261228/audit/phase2-adapter.cjs
```

原 `review.cjs` 的失败单独保留。独立复跑严格检查时，先把本目录归档的 `tsconfig.audit.json` 复制到副本根目录，再运行 `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.audit.json`。
