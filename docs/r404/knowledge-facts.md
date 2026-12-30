# 知识检索 D 组与单项事实引用

D 组在 `ec4d4b3d` 冻结[语料、题面、答案和评分协议](../../scripts/fixtures/r404-knowledge-absence/protocol.md)，沿用 B 组的同一份原评分器。首次运行基于 `3ca90548` 的检索模块，结果在 `tmp/r404/knowledge-absence-pC0XHo`。用 `--absence --before` 只读加载原模块，`knowledge-absence-jKvyvK` 的 48 道题两路引文与首轮完全一致。此后这些题均为已知回归。

## 结果

会话和项目各跑一遍，表中各路径成绩相同。[逐题记录](knowledge-facts-results.json)保留两路各自的顺序、来源文档与引文，含 D 组原始失败。B、C 组本轮修改前的成绩在[上一轮记录](knowledge-focus.md)。

| 题组 | 严格通过 / 48 | 字段 / 36 | 首条 / 32 | 误拒 / 32 | 正确留空 / 16 | 相关引文 / 全部引文 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| D 首次 | 16 | 32 | 28 | 3 | 0 | 32 / 81 |
| D 本轮 | 29 | 33 | 29 | 2 | 7 | 33 / 62 |
| B 本轮 | 46 | 34 | 30 | 2 | 16 | 34 / 34 |
| C 本轮 | 36 | 35 | 31 | 1 | 6 | 35 / 60 |

B 组原先严格通过 43 题，C 组 34 题。三个题组各有 32 道可答和 16 道不可答。逐题比对后未发现原通过变为失败或新的错误留空。D25、D26 同名且结论矛盾的两份原文一直同时保留，D27、D28 的并列对象一直齐全。每段引文均能在指向的原文唯一定位，项目侧版本、路径和账本一致，无禁止读取、跨库输出或网络连接。会话仅测到发送入口，未验证任何生成答案。

- D 初版修正虽然达到 27/48，却新增 D15、D24 两次误拒。量词前有承接短句，英文分机号码在下一句，首版错误地将它们从主体分离。此版记录保存在 `knowledge-absence-NVs6Zz`。修正后 D15、D24 均恢复，原先误拒的 D10 也可取到咨询热线。D37–D39 不再把同一机构其他分区、其他班级或另一家公司号码当成答案。
- 独立字段反例原先 20/69。首版 69/69 仍漏掉上述问题。加入同段多个对象、分行标签、空行、带千分位金额与日期误认号码后，首次 82/89，再测 89/89。扩展到实际引文不得附带另一对象的号码或金额后，首次 93/94。完整姓名再出现时不再继承前一对象，旧版 31/94，当前 94/94。
- 当前 B 组仍误拒 B24、B25。C 组错误留空 C24，C25 多引无关资料。D 组错误留空 D06、D20，D07 只返回错误对象。其他额外引用和应留空题详见记录。C、D 组的未知主体、近义改述和其他缺字段问题仍未解决。无权主题也可能误召其他授权资料，计入失败。

## 证据限定

[公共检索入口](../../src/shared/knowledge-query.ts)为会话切块和项目资料使用同一套查询解释。[事实匹配](../../src/shared/knowledge-facts.ts)识别单项、单一对象的电话、金额和日期问法。匹配需满足剩余主体词项全部覆盖、原编号条件、实际引文内有完整字段值或明确未公布说明。仅命中相关主题、任意数字或另一条记录的号码均不足以作答。比较、纠错、显式文件名检索及原有权限仍走既有规则。

不同句子和表格行默认分开，字段标签和承接句可在限定条件下引用前文，不跨空白段。按原文截取连续片段，保留每条路径原先的片段长度和引用条数。金额和日期等格式识别不完备，缩写、复杂列表、多主体长句和指代关系仍可能误判。

## 运行

```powershell
node scripts/verify-r404-knowledge-blind.cjs --absence --before
node scripts/verify-r404-knowledge-blind.cjs --absence
node scripts/verify-r404-knowledge-blind.cjs --focus
node scripts/verify-r404-knowledge-blind.cjs
node scripts/verify-r404-knowledge-facts.cjs --before
node scripts/verify-r404-knowledge-facts.cjs
```

只有 `--before` 需要本地 Git 已有对象。独立 94 项对照的旧版预期退出码 1。测量的 `status=measured` 仅表示记录完整，失败题号和错误留空分别输出。最终 D、C、B 原始结果在 `tmp/r404` 下的 `knowledge-absence-jdmTTH`、`knowledge-focus-qZICh7`、`knowledge-blind-a8nAVk`。

原 [24 题与范围检查](knowledge.md)重跑通过。原两次 Node 进程与原 Python 评分保存在 `test-results/r404-knowledge/evidence-wPRRGW`，两条路径各 20/20 字段、18/18 首条与整题、6/6 正确留空。旧范围 14、语料与问答等 97、问句 56、有序限定 37 均通过，Node 类型检查退出码 0。
