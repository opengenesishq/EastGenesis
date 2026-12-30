# 相邻记录、同一主语和后续限制

在 [E 组检索](knowledge-relations.md) 后，另查同一文档中相邻的人、分区和权限条款。可复核[逐题改变的引文](knowledge-clauses-results.json)。四套原题与 24 题归档测试均未改动。

## 先复现的失败

原来的检索会将前句的排版员与下一分句编辑获准借用相机拼成排版员的政策依据。逗号、单换行、英文小写开头的新句都能复现。反过来，句号后继续沿用同一主语的限制可能被丢弃。证据对象必须与动作对应，不能只凭两种词都出现在同一段落就返回引文。

每道样例分别执行真实会话内核的切块、索引、召回与重排，以及项目使用的单资料片段选择。每条返回都需在原文连续存在，只允许折叠空白和首尾省略号。数量、片段中必须出现和不能出现的内容均参与判分。分母是两条代码路径的断言数量，两条路径共用部分产品代码。未调用模型、浏览器、真实用户资料或外部服务。

| 样本范围 | 原模块 | 首次新实现 | 修正后 |
| --- | ---: | ---: | ---: |
| [相邻条款与角色](../../scripts/fixtures/r404-knowledge-clauses/cases.json) 63 题 | 80/126 | 126/126 | 126/126 |
| 增加 [Windows 换行、缩写和无关续句](../../scripts/fixtures/r404-knowledge-clauses/continuations.json) 18 题 | 104/162 | 144/162 | 162/162 |
| 增加 [重复动作但许可方向改变](../../scripts/fixtures/r404-knowledge-clauses/conflicts.json) 12 题 | 116/186 | 168/186 | 186/186 |
| 增加 [时间、数量和其他条件](../../scripts/fixtures/r404-knowledge-clauses/conditions.json) 16 题 | 140/218 | 198/218 | 218/218 |

后三行的首次新实现指上一阶段修正版本首次遇到新增样本。每批核对文件 SHA-256。第一批冻结提交 `9d8bd82d`。最后两批还核对单条引用上限与 40 字符预算。独立执行的原模块读取 `7763e34e`，旧例中的 7 个错误留空和相邻角色误引均保留。

## 修复与边界

[角色片段选择](../../src/shared/knowledge-relations.ts)先区分独立记录。带明确标题、句首承接词、换行断开的情态动词或同一主语的续句可以连引相邻原文。单一 CRLF 只算一次换行。跨空段或者不同角色、不同分区不能沿用前文。不会因后一条无关规则再次返回同一命中。相同动作后紧跟相反许可时，尽可能把相邻原文放在一条引文中，不改动原文、条数上限或长度预算。

首次 186/186 时，四组严格分数未变。逐条对比却发现 D05 漏引“最迟到傍晚”。对受限条款只看测试答案字段不够，完整引用还需保留限制。现在同一分句后能明确识别且能在原预算内展示的限制会随主句引用。扩充到 218 项后，D05 已恢复完整时间条件。B23 去除了与预约撤销无关的闭馆日，来源、必要字段和题目判分未变。逐条对照文件的 `priorChanges` 保留时间条件丢失时的引文。

同一句内没有明显语法界线的角色转换、跨多个段落的省略、无法放入同一片段的长条件仍不保证正确。此处没有把许可条款转换成程序授权。

## 复核入口

```powershell
node scripts/verify-r404-knowledge-clauses.cjs --before
node scripts/verify-r404-knowledge-clauses.cjs
```

`--before` 需要本地 Git 对象，预期退出码 1。当前版不依赖 Git，终态为 `before=false` 且 `checks=passed=218`。完整对照输出在 `tmp/r404/knowledge-clauses-W1klhT` 和 `knowledge-clauses-0vcxH4`。各阶段初次失败输出依次在 `knowledge-clauses-biMat0`、`knowledge-clauses-0QVDQY`、`knowledge-clauses-DrLwtu` 和 `knowledge-clauses-draUEC`。每份记录都在各自的 `results.json`。

按 [四组入口](knowledge-relations.md) 重跑会话 IPC 与项目资料库。B 组 46/48、C 组 41/48、D 组 37/48、E 组 46/48，两路均为 170/192，原 22 道失败仍保留。实际引文与版次回执分组在 `tmp/r404` 下的 `knowledge-blind-OTrRZY`、`knowledge-focus-50Ocur`、`knowledge-absence-pg7rnS` 和 `knowledge-relations-FeKhY8`。未运行真实模型、联网供应商、浏览器或用户档案。

原 [24 题回归](knowledge.md) 在 `test-results/r404-knowledge/evidence-JWXYga` 完整重跑通过，两次 Node 进程读回一致，两路均命中 20/20 字段、6/6 留空。范围 14、语料与问答等 97、字段 94、问法 56、有序限定 37、角色 88 全部通过。Node 类型检查退出码 0。
