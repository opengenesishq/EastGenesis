# 知识检索 B 组与有序限定

交接时 [IDEA-02](../../handoff/eastgenesis-r4-20261230/current.csv) 仍属待定，未列入 next.csv 的本轮复验项目。本次在原来的 [24 道回归](knowledge.md) 之外，新编并冻结 [48 道合成题](../../scripts/fixtures/r404-knowledge-blind/protocol.md)，冻结提交为 `63092bfe`。首跑之前完成题面、语料、答案和评分器的 SHA-256 固定。首次检索后已见答案，后续结果均记作已知题复测。

## 首次结果与第一轮修正

| 版本与路径 | 字段 / 36 | 首条 / 32 | 整题覆盖 / 32 | 严格正题 / 32 | 正确留空 / 16 | 相关引文 / 所有引文 | 严格通过 / 48 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 首次会话 | 34 | 27 | 30 | 16 | 3 | 34 / 79 | 19 |
| 首次项目 | 33 | 26 | 29 | 17 | 3 | 33 / 75 | 20 |
| 有序限定，会话 | 34 | 29 | 30 | 25 | 13 | 34 / 44 | 38 |
| 有序限定，项目 | 34 | 29 | 30 | 25 | 13 | 34 / 44 | 38 |

[逐题引文、文档身份、修正前后代码及输入摘要](knowledge-blind-results.json)可用原评分器独立复核。两份原始输出来自 `tmp/r404/knowledge-blind-zgzll5` 和 `tmp/r404/knowledge-blind-oZ1gzK`。用 `--before` 在 `knowledge-blind-BUboSu` 加载 `77e9d92c` 的三个检索模块，所有引文、顺序和评分与首跑一致。仓库中的逐题摘要不含临时目录绝对路径。完整回执留在每次运行目录下的 `raw.json`，先生成原始记录，之后才载入评分器和答案并生成 `scores.json`。

会话侧从实际交给发送入口的文本提取 [n] 行，逐行校验标题、文档身份及来源。项目侧在本地建立真实工作区，逐条检查来源路径、文件内容摘要、查询摘要及证据账本。两侧同用 20 份公开合成文档。禁止读取和其他任务的两份阴性对照均未被打开或引用。会话发送由内存替身接收，首次有 43 次，修正后 33 次。相应项目证据条目从 74 降到 43，同一来源版本可以支撑多段引文。每条返回的引文都能在指定原文中唯一定位。命中错误资料、额外引文和不存在的字段依然按失败计。

原先按无序词项判断覆盖。日期颠倒、重复数字、同名版本、互换页段顺序都可能拿到同样的分数。切块还可能把更长的编号截成一个真实存在的短编号。新增[限定识别](../../src/shared/knowledge-selectors.ts)在查询中只有一个明确的结构编号、ISO 日期、小数金额或页段地址时，要求[实际窗口](../../src/shared/knowledge-passages.ts)完整包含该限定。只要求原先的词项覆盖率，保持原切块、项目截断、返回条数和权限。比较、多目标、计数或核实用户所提数值的问法可保留相反证据。页码指文本写明的标记，无法推断 PDF 版式坐标。

独立限定测试原版 19/37，第一版 37/37。覆盖独立词汇的多版本与重复编号、同文档前后干扰、代码由重叠切块截断、范围和反问。两个库均还剩 B04、B21–B25、B32、B41–B43 共 10 项，涉及身份和现行状态、否定、同义改述、数值核实以及资料缺字段。

## 复核

```powershell
node scripts/verify-r404-knowledge-blind.cjs --before
node scripts/verify-r404-knowledge-blind.cjs
node scripts/verify-r404-knowledge-selectors.cjs
node scripts/verify-r404-knowledge.cjs
node scripts/verify-r404-knowledge-evidence.cjs
foreach ($suite in 'corpus','merge','qa','rerank') {
  node --require ./scripts/verify-r404-knowledge-offline.cjs --import ./scripts/run-spec.mjs "scripts/knowledge-$suite.spec.ts"
}
```

测量脚本默认只读工作区产品模块，`--before` 额外依赖 Git 原对象。终态 `measured` 只代表测量完整，分数和未通过题号独立输出。新题流程禁止一切网络连接，使用新建的仓库内临时目录，不启动 Electron 和浏览器。旧 24 题脚本仍使用自己的 127.0.0.1 回环回执和原 Python 评分器。

第一轮原 24 题两次 Node 进程输出均与旧样本完全一致，另在 `test-results/r404-knowledge/evidence-BpKzzj` 完整重跑原 Python 评分，项目和会话均为字段 20/20、首条及整题 18/18、留空 6/6。范围 14/14、语料与合并等四组 97/97，Node 类型检查通过。以上结果不代表模型生成答案通过、真实用户体验通过或向量召回已验证。
