# IDEA-02　知识库检索与引用

## r403 复验

新增[24 道有标准出处的中英合成题](evidence-lab/README.md)，含同名、同文多段、已作废版本和无答案问题。未改动 r403 的情况下，前三条结果中会话命中目标段落 17/20，项目 15/20。隔离实验分别为 20/20 与 19/20。两种实现对无答案题都仍有 2/6 返回干扰段落。实验结果单列，不能据此判断真实模型回答质量。

[同版汇总](r403/board.json)、[独立探针](r403/review.json)和[产品入口记录](r403/runtime.json)对应同一份构建清单。四组 97 项通过。三组会话和一组旧答复按预期显示，两个项目在新进程中仍可核对原证据。范围限于本地资料与模拟传输，整机退出重开、跨库切换、向量召回和真实回答质量仍待验证。

[同名文档的补充对照](dev/titles/README.md)发现，若两份文档都叫“交付手册”且都未提供来源，两个编号后显示的文字完全相同。中英文、新旧格式共四种情形均能复现。该问题仍存在于 r403，后续补丁只用于隔离验证，不纳入该版通过项。

## 历史开发对照

用户看到引用 [1]，应能在第一份资料里核对回答。开发样本中，发给会话的第一段是 Exact，界面却把编号 [1] 放在 Scattered 前。另一个样本从同一份资料取了两段，界面只保留一个编号。项目库则在首个命中写证据时抛出异常。

| 对照 | 旧实现 | 修复后 |
|---|---|---|
| 项目本地搜索 | [命中即中断](dev/integration/old-project.json) | 两个项目在同一临时根目录内分别检索，另一项目特征词均零命中。另起进程核对版本和证据编号 |
| 连接器文本缓存 | [缓存拒绝写入](dev/integration/old-cache.json) | 字符串按缓存实际写入的 UTF-8 原文计算摘要，覆盖引号、中文和换行。结构化对象继续按稳定 JSON 计算 |
| 连接器搜索、刷新 | [写入证据失败](dev/integration/old-search.json)和[刷新失败](dev/integration/old-refresh.json) | 引文和缓存保留 `sha256:` 前缀，只有写入证据前才严格核对并取 64 位十六进制值。首次读取和手动刷新各调用一次模拟传输，重复查询与进程重开均用缓存 |
| 会话检索 | [来源顺序错误](dev/integration/old-order.json)和[旧面板丢失第二段](dev/integration/old-panel.json) | 同一轮重排的结果生成上下文、引文和来源。原 `sources` 仍按文档去重，可选字段 `citationSources` 按段保留重复文档，旧答复仍能显示 |
| 引用截图 | [旧顺序](min4/panel/north.png)和[旧的同文多段](min4/panel/multi.png) | [新顺序](dev/integration/browser/north.png)、[同文两段](dev/integration/browser/multi.png)、[兼容旧答复](dev/integration/browser/legacy.png) |

## 可复查的结果

- [原始 min4](min4/review.json)和[首轮开发修复](dev/min4/review.json)的四组旧测试都通过 97 项，包含分段与检索 36、合并 29、问答 17、重排 15。原验收脚本没有发现上面的故障。另加独立探针将项目库命中、会话实际派发的内容与界面显示串联，三组新答复的编号从 1 组相符变为 3 组相符。
- 六个负例各保存了当次输入文件摘要及失败位置。加入连接器修复后的[集成结果](dev/integration/green.json)退出 0，[面板 9 个检查](dev/integration/browser/results.json)覆盖上述三组及旧格式兼容。另有[主进程类型检查](dev/integration/typescript-node.json)与[界面类型检查](dev/integration/typescript-web.json)。这些记录属于开发对照，不进入冻结版证据计数。
- 合法旧缓存按原始内容字节校验，读取路径和格式保持不变。已被旧版拒绝写入或刷新失败后清理的缓存需重新读取。没有读取或改写用户实际的项目、会话和缓存。

## 复跑

在项目根目录运行。首行是新增的产品检查，使用独立临时文件和本机无头 Chrome。第二行仅用于重做开发对照，需要保留 min4 构建并给出未占用的临时目录名。脚本校验三份补丁和每项输入，补丁仅应用于新建的隔离副本。

```powershell
npm run test:knowledge-evidence:required
python -B -S -X utf8 test-results/eastgenesis-r4-20261230/ui-probes/knowledge/replay_dev.py kbtrial01
```

已有同名隔离构建时，可用新候选名执行下列三步。首步将[独立探针](probe.py)和[产品入口](../../../../scripts/knowledge-evidence-required.mjs)放在两个全新副本并行执行。第二步需等待该版本的 UI 清单归档。最后一步只读校验证据，不启动产品。三个阶段均不改写总看板。

```powershell
$kb = 'test-results/eastgenesis-r4-20261230/ui-probes/knowledge'
python -B -S -X utf8 "$kb/frozen.py" $candidate run
python -B -S -X utf8 "$kb/frozen.py" $candidate index
python -B -S -X utf8 "$kb/frozen.py" $candidate verify
```

## 下一步验收

本轮为本地词项检索、真实文件与真实 IPC 处理函数的定向复验。桌面窗口、连接器传输和模型派发均为模拟。浏览器回放同一组实际处理函数答复。重开验证使用新的 Node 进程。旧答复若没有逐段来源，界面只能展示原来保存的去重列表。

后续先标注资料集和每题应引用的具体段落，覆盖同名文件、同文多段、版本替换、无匹配与权限变更。对项目库和会话库实际切换，按相同题集比对词项与向量召回。完整退出并重新打开应用后复查。分别报告召回率、引用准确率、答非所问、无依据回答和跨库误引。没有真实模型回答或完整桌面重启证据前，保留原提案范围与部分验证结论。
