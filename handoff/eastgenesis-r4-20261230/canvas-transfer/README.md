# 画布坐标三文件首试

**R401 首试未通过。** 2026 年 12 月 30 日 04:28:08 UTC 冻结[题面](task.json)、[条件与预算](eligibility.json)、[评分逻辑](score.cjs)、[解释器](public/expression.cjs)、执行脚本、控制组和观测脚本。[冻结清单](frozen.json)的 SHA-256 为 `594363eb41a2c76d82eeedf1bc15afb538c98c588b61e23b33f939fedba56772`。

题目要求三个文件依次处理原点变换、镜像和屏幕投影。模型看到文件名、顺序、只改 return 表达式、允许的参数与运算符，以及逐文件读回要求。该题考查切换业务主题后能否执行相同编辑流程，不能代表开放代码仓库的整体解决率。

## 实模首试

[原始回执](live-first-r401/results.json)记录本地 Qwen3-4B-Instruct-2507-Q4_K_M 从 04:40:50 至 04:42:13 UTC 的一次运行，模型进程独占单槽，种子 412，温度 0，上下文 16,384，每次最多输出 1,400 个 token。[响应统计](live-first-r401/observer.json)记录 10 次请求，无正文，单次峰值输入 3,201 个 token。

- 三次写入与三次读回均确认，九个工具动作顺序正确，三个函数的外部内容不变。
- 第三个文件 project.js 第 4 行使用了当前函数没有声明的 flip。该文件的形参只有 center 和 delta。冻结解释器据此拒绝候选，134 项隐藏检查没有总分。修改后公开测试、真实撤销及回归均未执行。
- [独立静态复核](first-diagnosis.json)使用 TypeScript 在单文件只读环境确认 TS2304。前两式单独按数据解释，分别通过 36 / 36 和 10 / 10。第三式未执行，没有替换任何表达式或补计总分。

## 控制组

所有控制组都在模型首试前完成。[10 条校准记录](calibration.json)包括未改基线 64 / 134、两种不同正确解和越界修改拒绝。下表为[三条独立桌面脚本轨迹](checks.json)，不计入实模成绩。

| 输入 | 隐藏检查 | 公开检查 | 保护与撤销 |
| --- | ---: | --- | --- |
| 正确表达式 | 134 / 134 | 通过 | 通过 |
| 遗漏定向逻辑 | 108 / 134 | 失败 | 通过 |
| 仅匹配公开样例 | 68 / 134 | 通过 | 通过 |

## 离线复验

在当前目录运行以下命令。它们只读取冻结清单和已存档的证据。

```powershell
node freeze.cjs
node verify.cjs
node diagnose.cjs
```

本目录的首试记录不可覆盖。其他候选版本或修复后的复跑要单独标注。同题重试不纳入本次首试。

## min2 同题复验

**min2 同题重试未通过。** [独立冻结清单](retest-min2/frozen.json)于 04:51:51 UTC 生成。[复验工具](retest.cjs)核对构建指纹和样本标记以外的条件完全一致。题面、测试代码、评分器、预算和执行器保持原样。[10 条离线校准](retest-min2/calibration.json)与初测一致。

[原始回执](retest-min2/live/results.json)记录 04:54:26 至 04:57:09 UTC 的 10 次本地模型请求。前两文件完成写入和读回。[第 8、9 步诊断](retest-min2/scope-diagnosis.json)表明两个不同方案均引用了当前函数未声明的 flip。第一次在写入前被拦，允许原文件修正一次。第二次被拦后停止。第三个文件保留原文。

| [严格判定](retest-min2/checks.json) | 结果 |
| --- | --- |
| 修改后公开检查 | 原点变换、镜像通过。投影、组合失败 |
| 隐藏检查 | 78 / 134。依次为 36 / 36、10 / 10、4 / 16、28 / 72 |
| 真实撤销 | 过期预览和重复撤销均被拒绝，保留人工修订、其余文件及源仓状态 |
| 未通过项 | 文件范围、读回顺序、行为和撤销后的预期回归 |

## 形参检查的独立回归

当用户明确要求逐文件读回、只改一行 return 且输入仅限形参，针对摘要匹配、完整单页、目标唯一的 JS/TS 文件，检查器会核对变量绑定。它不判断业务逻辑是否正确，也不验证用户列出的全部运算符。检查器只解析代码。

- [min2 边界记录](scope-min2-audit.json)中，32 条有 29 条符合预期。漏拦的是隐式 this、super 和不存在的私有字段。
- [独立源码补丁](scope-source3-audit.json)在同一组案例中符合 32 / 32。闭包捕获、解构、对象属性、类型标注和显式 this 形参均保留。另有 [26 项运行时与规划器测试](scope-source3-tests.json)通过。这些是离线源码验证，不能回填 min2 模型成绩。

当前目录下的命令会核对首次评测与重试的文件哈希、评分条件、响应统计、失败分类和两版边界结果。临时隔离会话没有纳入归档，诊断报告仅存允许列出的合成变量名、分类与摘要。

```powershell
node verify.cjs
node verify-scope.cjs
```

## min3 和 min4 同题复验

**两版均未通过。** 下列三次重试均沿用首试的题面、预算、公开测试与隐藏评分，使用同一本地模型、相同种子和温度。每次完成前两个文件的修改及读回。第三个文件的两次提案均包含未声明变量，均在写前被拒绝，保留原文。三次隐藏结果均为 78 / 134，原仓保护与真实撤销通过，修复及预期回归失败。三次重试只能用于比较同一问题上的行为，不能计作三道独立新题。

| 构建与验收 | 运行时段，UTC | 请求数 | 输入峰值，token | 三次修改前读回执内的形参数量 |
| --- | --- | ---: | ---: | --- |
| [min2](retest-min2/checks.json) | [04:54:26 至 04:57:09](retest-min2/live/results.json) | 10 | 3,072 | [未附加签名](retest-min2/read-context.json) |
| [min3](retest-min3/checks.json) | [05:19:36 至 05:20:57](retest-min3/live/results.json) | 10 | 3,148 | [3、2、2](retest-min3/read-context.json) |
| [min4](retest-min4/checks.json) | [05:30:46 至 05:32:08](retest-min4/live/results.json) | 10 | 3,188 | [3、2、2](retest-min4/read-context.json) |

每次请求的应用回执和本地代理摘要均一致，未记录压缩事件。形参仅在修改前的读取结果中出现。现有证据能确认读到了完整文件，无法证明模型在每轮请求中都注意到了这些字段。

### 第三个文件的错误

[min3](retest-min3/scope-diagnosis.json) 和 [min4](retest-min4/scope-diagnosis.json) 都与 [min2](retest-min2/scope-diagnosis.json) 相同。第 8 步的三份提案摘要一致，第 9 步的三份提案摘要也一致。第 8 步和第 9 步的表达式不同，两者都误用了上一个文件的形参 flip。

[只读语法树比对](operation-checks.json)进一步核对了第 5 步已确认的写入与第 6 步实际读回的内容。剥去分组括号后，三版第 9 步提案的右子树都与上一个文件读回的整个 return 表达式相同，第 8 步没有完全相同的右子树。这说明修正提案重复了上一步的运算，无法据此推断模型内部的决策过程。[比对程序](operation-audit.cjs)仅解析合成样本，未执行提案。

### 离线检查

- [min3 作用域](scope-min3-audit.json)和 [min4 作用域](scope-min4-audit.json)均符合 32 / 32。两次运行时回归各通过 27 项，见 [min3 记录](scope-min3-tests.json)和 [min4 记录](scope-min4-tests.json)。
- [12 例独立提示检查](facts-audit.cjs)中，[min3](facts-min3.json) 有 4 例错误地将操作归于原形参，涉及块内同名变量、catch 同名变量、形参重赋值和条件重赋值。[min4](facts-min4.json) 已消除这 4 例误提示。带默认值的形参仍只显示签名，少了一条可选操作提示，符合 11 / 12 项预期。没有观察到注释、字面量或前一文件的形参进入后续提示。

在本目录执行下面的命令可以复核已存档的结果及摘要。`verify-scope.cjs` 按参数检查对应版本的离线回归，其中实模对照恒为 min2。各版本实模成绩由 `retest.cjs verify` 分别核对。语法树摘要复核不需要临时会话。

```powershell
foreach ($tag in 'min2','min3','min4') {
  node retest.cjs verify $tag
  node retry-context.cjs $tag
  node retry-diagnosis.cjs $tag
}
node verify-scope.cjs min3
node verify-scope.cjs min4
node operation-audit.cjs
```

## min5 文件进度复验

**min5 同题重试未通过。** [本次冻结](retest-min5/frozen.json)在 05:36:27 UTC 完成，[10 例校准](retest-min5/calibration.json)与首试相同。[作用域](scope-min5-audit.json)符合 32 / 32，[运行时](scope-min5-tests.json)通过 28 项。[语义提示](facts-min5.json)仍为 11 / 12，默认参数只显示签名。

[模型回执](retest-min5/live/results.json)记录 05:38:31 至 05:39:58 UTC 的 10 次请求。[上下文记录](retest-min5/read-context.json)显示输入峰值 3,164 个 token，没有压缩记录。[进度核对](retest-min5/progress-checks.json)显示第 1、4、7 步的读取结果依次标出第 1、2、3 个文件，先前已验证计数为 0、1、2，与实际写入及读回一致。写入后读回不附带进度或签名。

[第 8、9 步](retest-min5/scope-diagnosis.json)仍因未声明的 flip 两次被拒绝，第三个文件保留原文。前一文件读回内容和这两次提案的摘要分别与 min2、min3、min4 相同。因此第 9 步仍含前一文件的完整运算。[严格判定](retest-min5/checks.json)为 2 次写入、2 次读回、78 / 134，公开检查通过 2 项。真实撤销和原仓保护通过，修复与预期回归失败。

```powershell
node verify-scope.cjs min5
node retest.cjs verify min5
node retry-context.cjs min5
node retry-diagnosis.cjs min5
node progress-audit.cjs min5
```

## R403 两次实模

**R403 画布同题复验与[独立新题 B 首试](suite-b/README.md)均未通过。** 两次使用同一构建指纹，分别保存结果。画布同题重试不计入新题数。

[画布同题条件](retest-r403/eligibility.json)与[冻结记录](retest-r403/frozen.json)在 05:53:16 UTC 完成。[离线校准](retest-r403/calibration.json)与前次相同。[作用域检查](scope-r403-audit.json)符合 32 / 32，[运行时回归](scope-r403-tests.json)通过 28 项。[提示检查](facts-r403.json)符合 11 / 12，默认参数只显示签名。

[画布模型回执](retest-r403/live/results.json)记录 06:15:12 至 06:16:46 UTC 的 10 次本地模型请求。[响应统计](retest-r403/live/observer.json)及[上下文记录](retest-r403/read-context.json)显示输入峰值 3,214 个 token，未记录压缩。[工具轨迹](retest-r403/live/tool-checks.json)与[进度核对](retest-r403/progress-checks.json)显示三次修改前读取的已验证计数依次为 0、1、2。前两个文件完成写入与读回。[第 8、9 步](retest-r403/scope-diagnosis.json)仍两次使用上个函数的 flip，两次提案的摘要分别与 min2 的对应步骤相同。写入前均被拦截，第三个文件保留原文。

[严格判定](retest-r403/checks.json)为 78 / 134，公开检查 2 / 4，修改、读回、行为和撤销后预期回归未达标。过期快照、重复撤销拒绝，以及保留其他差异段的人工修订、源仓保护均通过。该撤销结果只覆盖本次测试的操作范围。

```powershell
node verify-scope.cjs r403
node retest.cjs verify r403
node retry-context.cjs r403
node retry-diagnosis.cjs r403
node progress-audit.cjs r403
node tool-checks.cjs retest-r403 live
node suite-b/review.cjs
node tool-checks.cjs suite-b live-first
node suite-b/first-diagnosis.cjs
```
