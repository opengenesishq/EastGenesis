# EastGenesis 请求预算、压缩和模型切换复验

2026 年 12 月 28 日。隔离源码、临时用户目录、模拟模型与合成回执。覆盖主进程费用准入、重启恢复、模型切换及上下文回归。

## 结论

同一组 41 项检查在本轮改动前通过 11 项，集成后通过 41 项，外部请求尝试均为 0。差额包含新增能力和反例，不能等同于 30 个独立缺陷。完整集成验证共 15 条命令，包含两套类型检查与 Electron 构建。重启账本另以三个独立进程复验。

| 用户遇到的情况 | 修正后的行为 | 核心实现 |
| --- | --- | --- |
| 上一笔费用只有预估，或输出中断 | 有限预算暂停新请求，保留预估和已观测金额中的较大值，单独标记待对账。没有费用上限时可以继续，实际金额仍保留未知 | `request-budget-accounting.ts`、`request-budget-store.ts` |
| 模型与媒体并发、重启时有未结束预留 | 启动后由单实例所有者把遗留预留转为待对账。重试不会重复转换，已确认的金额不能被重放改低或释放 | `index.ts`、`request-budget-store.ts` |
| 费用相加存在二进制舍入误差 | 1 美元扣除 0.10、0.20 和 0.40 后仍能预留 0.30 美元。余额为 0 或超过浮点误差范围的请求继续拒绝 | `request-budget-accounting.ts` |
| 排队时额度耗尽、截止时间提前、价格或窗口变化 | 落盘后及实际发送前重新核对归属、余额、截止时间和请求体。确认未发出的请求取消并释放预留。OpenAI 和 Anthropic 的异步凭据、协作等待之后再次检查 | `model-attempt-runtime.ts`、`model-attempt-budget.ts`、`native-request-budget.ts` 及两个原生引擎 |
| 切模型、压缩或发起模型规划 | 新模型按自己的请求体、输出上限和配置价格计算预留，已有费用继续占用原额度。压缩与普通请求共用预算。模型规划的预检、预留、发送共享同一输出上限，拒绝原因可见，用户可明确选用本地规划 | `model-dag-decomposer.ts`、`task-decomposer.ts`、`native-output-limit.ts`、`sessionManager.ts` |
| 请求返回错误或回执写入失败 | 直接 HTTP 401、403、429 拒绝且没有冲突用量时按零费用记录。仅有相似报错文字、输出中断或完成回执写入失败，保留待对账状态 | `model-attempt-budget.ts`、`model-attempt-runtime.ts` |

## 可核验记录

- [原始源码 11/41](./baseline-41.json) 与 [集成源码 41/41](./integrated-41/reconciliation.json) 按检查名逐条对应。永久脚本位于 [scripts/request-budget-reconciliation-required.mjs](../../../scripts/request-budget-reconciliation-required.mjs)，已纳入 `test:task-billing:required`。
- [集成命令、耗时和 24 文件 SHA-256](./integrated-41/validation.json) 与 [最终交叉核对](./final-check.json)。每个命令有同名日志。旧批次 `checked-41` 在构建时观察到终态 Run 的额度展示和截止时间断言两个文件更新，已重新复制并执行 `integrated-41`。其余小目录保留迭代过程。
- [三进程验证](./restart-integrated.json) 通过真实文件读写和三个独立 Node 进程测试。进程一记录 0.10 美元和模型、媒体两笔预留，按预期以 86 退出。进程二恢复两笔待对账，补一笔后仍不能追加消费。进程三补齐另一笔，1 美元额度中已计 0.70 美元，可再预留 0.20 美元，其后 0.25 美元被拒绝。最后一份快照是追加预留前的状态，后续断言见 [restart.cjs](./restart.cjs)。
- [额度聚合 11 项](./integrated-41/canonical.log)、[截止时间 16 项](./integrated-41/deadline.json)、[预算展示 7 项](./integrated-41/view.log)、[只读 IPC 3 项](./integrated-41/ipc.log)、[执行回执 6 项](./integrated-41/receipt.log)、[模型用量 134 项，24 次尝试和 48 个事件](./integrated-41/usage.json)、[流终止 65 项](./integrated-41/stream.log)、[协作 7 项](./integrated-41/council.log)、[上下文出站规则 21 项](./integrated-41/outbound.json)。
- [独立 Electron 进程压缩、持久化、重启读回和 19 项请求检查](./integrated-41/context-pack.json)，[上下文组装与投递 94 项](./integrated-41/projection/results.json)。
- 两套 TypeScript 检查无诊断，退出码保存在 `validation.json`。[构建日志](./integrated-41/build.log) 有分块大小提示。出站检查读取 Git 版本时报告当前副本没有 Git 仓库，相关断言完成。

## 复验方式

以已安装依赖的独立副本为当前目录，保持原工作区不动。将下列 `$evidence` 指向原工作区本报告所在目录。验证脚本会新建临时用户目录，完整命令见 [validate.cjs](./validate.cjs)。每次选用新结果目录，保留旧批次。

```powershell
$run = "recheck-" + (Get-Date -Format "yyyyMMdd-HHmmss")
node "$evidence/validate.cjs" "$evidence/$run"
node "$evidence/restart.cjs" "$evidence/$run-restart.json"
```

仅执行费用专项可在独立副本运行 `node scripts/request-budget-reconciliation-required.mjs`。

## 验证边界

费用来自本地配置单价、模拟计量和合成回执。三进程验证使用主进程账本接口，未模拟 Electron 崩溃。Electron 独立重启覆盖的是上下文包。此次没有接真实模型、供应商账单或客户资料，未验证供应商自动对账、用户手工对账入口、全部跨月组合及签名安装包。遇到待对账时，有限额度可能持续暂停，直至有有效回执。上述结果用于本地代码验收，正式发布和账单核对需另行验证。
