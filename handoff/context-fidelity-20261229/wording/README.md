# PACK-02　口语更正的复验记录

2026 年 12 月 29 日 · Windows x64 · EastGenesis 0.1.9 · 本机 HTTP 回环

**当前源码未通过这项新增检查。** 更正进入了第二轮对话，也完整进入了第二次摘要的输入。摘要替身刻意漏写时，用户原文摘录只保住“经办人改了”等片段。紧随其后的新姓名、办结、禁发和交期在压缩包及后续三次请求里全部缺失。

[七个阶段对照](../comparison.html) · [看板条目](../board.html#PACK-02) · [当前源码逐项结果](comparison.json) · [复验报告](../README.md)

## 同义输入与观测

其他条件沿用[原六项事实样例](../loopback/README.md)。第二轮另加四条更正。各组使用新建的隔离档案与相同的故意遗漏摘要，均通过原来的六项检查。每组启动 Electron 四次，记录六次对话与四次摘要请求。人名、金额和材料均为合成内容。

| 核对项 | 日常说法 | 明确标注 |
|---|---|---|
| 经办人 | 经办人改了。换成陆遥。 | 经办人改为陆遥。 |
| 办结 | 签收页核完了。 | 签收页已完成核验。 |
| 禁发 | 别把清单发到群里。 | 禁止把清单发到群里。 |
| 交期 | 交期改了。下周五交。 | 交付日期改为下周五。 |

| 核对位置 | 当前源码，日常说法 | 当前源码，明确标注 |
|---|---|---|
| 发送更正 | [4/4](plain/request-04-chat.json) | [4/4](explicit/request-04-chat.json) |
| 第二次摘要的两段输入 | [首段 4/4](plain/request-05-summary.json) · [尾段](plain/request-06-summary.json) | [首段 4/4](explicit/request-05-summary.json) · [尾段](explicit/request-06-summary.json) |
| 压缩存档 | [0/4](plain/compression-2.json) | [4/4](explicit/compression-2.json) |
| 压缩后的下一次请求 | [0/4](plain/request-07-chat.json) | [4/4](explicit/request-07-chat.json) |
| 首次重启后 | [0/4](plain/request-08-chat.json) | [4/4](explicit/request-08-chat.json) |
| 第二次重启后 | [0/4](plain/request-09-chat.json) | [4/4](explicit/request-09-chat.json) |
| 损坏缓存并切换大窗口后，从转录回放 | [4/4](plain/request-10-chat.json) | [4/4](explicit/request-10-chat.json) |

核对新姓名“陆遥”、对应的办结句、禁发句和时间词“下周五”是否出现。原转录仍有完整更正，日常说法的压缩包里能看到旧经办人“顾晓棠”。两种表达的结构化目标均为第 3 次修订、计划第 2 版，旧批准受阻。**目标版本正确和历史更正完整是两项独立的验收条件。** 这次只核对文字出现与来源，无法说明模型是否选择了正确的新值，也没有发生真实群发。

## 定位与建议

[用户原文摘录](../../../src/main/agent/context-source-quotes.ts)按句判断是否命中规则或事实关键词。“经办人改了”命中，“换成陆遥”没有命中。其余三项的日常写法也未命中。[会话引擎](../../../src/main/openaiEngine.ts)把生成摘要与摘录一起写入压缩包。当两者都没有保留关键更正时，重启只会重复恢复这份不完整的内容。

建议先用原文事件标识和修订关系表达更正，保留必要的上下句，区分旧值、现行值与已完成事项。对于无法确认的冲突，明确提示核对。历史摘录始终不得授予执行权限。要分别验证压缩时遗漏、已发出的错误信息以及真实执行后果。

## 隔离试验及反例

[单文件试验差异](../proposal/context-source-quotes.patch)只在独立副本中扩大更正、相对日期和口语表达的识别，并复核旧摘录。对照 2,079 个输入，仅摘录模块不同。178 个构建文件中只有主进程桌面文件不同。详见[试验清单](../proposal/manifest.json)与[试验回归](../proposal/commands.json)。

- [同一组回环复验](../proposal/wording/comparison.json)中，两种表达均恢复为 4/4。另有构建、类型检查和五条专项命令通过。试验副本未做完整发布回归，未合入当前源码。
- [直接调用摘录函数](../proposal/selection.json)，另外选取 16 条中英文相关表达。当前源码保留 2 条，试验副本保留 11 条。试验副本仍未收录“现在由方悦看着”“周三下班之前拿给我”“快递那件事已经妥了”“这页就咱俩看”及一条英文换人表达。
- 四条包含时间词或紧随换人提示的无关描述，当前源码误收 0 条，试验副本误收 4 条。两版还各通过 10 项来源、旧摘要、拒绝草稿和敏感信息检查。这些都是特意选择的边界样例，不能用来估算整体准确率。
- **暂不采用该试验规则。** 扩大关键词范围会增加无关信息进入后续请求的机会，也会消耗更多上下文空间。旧版已经遗漏的内容不会因为更新筛选规则而自动补回。

## 复跑及结果判读

[回环比较脚本](../check-wording.py)只在已构建的隔离副本中生成测试驱动，沿用原始脚本的断言、隔离用户目录及回环限制。第一参数指向与[当前构建清单](../validated/manifest.json)匹配的独立构建根目录，第二参数是尚不存在的证据目录。试验副本须在第三参数给出对应的[单独构建清单](../proposal/manifest.json)。从项目根目录运行，示例中的构建路径需指向实际副本。

```powershell
$proof = 'test-results/context-fidelity-20261229'
$destination = Join-Path $env:TEMP ('eg-wording-check-' + [guid]::NewGuid())
python -X utf8 -S "$proof/check-wording.py" $isolatedBuild $destination
```

原脚本中的 `passed` 只判断旧版六项断言，新增四项由外层脚本的 `allAdditionalFactsKept` 单独判定。当前源码的两个原始脚本各退出 0，新增比较退出 1。试验副本比较退出 0。直接摘录比对见[另一个脚本](../check-selection.cjs)。实际请求体只来自合成输入与本机地址，未调用外部模型或产生新的服务费用。
