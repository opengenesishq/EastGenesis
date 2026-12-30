# 知识库检索核心 (knowledge-corpus)

## 为什么要加它

EastGenesis 在两个最难的技术维度上已经**超过 Cherry Studio**:

1. **智能模型路由** —— `model/model-router.ts` 的 `inferTaskProfile` + `scoreProfileForTask` 已经做任务识别与能力/质量/速度/成本/健康六维综合打分,比 Cherry Studio 的手动选模型更先进。
2. **多智能体编排** —— DAG 调度 + council + effect ledger。

Cherry Studio 对用户感知最强的差异化能力是**「知识库带引用问答」**(上传任意文档 → 检索 → 带 `[1][2]` 引用回答)。EastGenesis 现有的 `project-knowledge-search` 是**项目工作区绑定**的(只搜 worktree/连接器里注册的资源),不是自由知识库。本模块补上这个缺口。

## 这个模块是什么

一个**纯函数、零依赖、可独立测试**的 RAG 检索内核,放在 `src/shared/`(不碰 `sessionManager` / `model-router`,不引入新运行时依赖):

- `chunkDocument()` —— 文档切片(标题/段落断行,头尾重叠)。
- `tokenize()` —— 分词;英文按词,中文无词典时退化为字元 bigram。
- `buildCorpusStats()` —— 一次性统计 IDF / 词频。
- `bm25Score()` / `retrieve()` —— Okapi BM25 检索,返回带 snippet 的排名结果。
- `buildCitation()` / `buildAnswerSkeleton()` —— 生成 `[1]「标题 · 来源」` 引用与答案骨架。

关键质量点(已通过测试):
- 中文查询能命中中文文档(字元 bigram + IDF)。
- **词项覆盖率门槛**过滤常见字误召回(如「量子力学纠缠」不再误命中只含「量」「力」的文档)。

## 运行测试

项目完整类型检查与 91 道门禁需要 `npm ci`(本机无 `node_modules`)。当前用 Node 24 原生类型剥离 + 扩展名解析钩子即可单跑:

```bash
node --import ./scripts/run-spec.mjs scripts/knowledge-corpus.spec.ts
# == RESULT: 29 passed, 0 failed ==
```

## 如何接线(已落地,低回归风险)

接线**不碰核心路由**,新增一个独立 handler 并按现有 `registerXxxIpc()` 模式注册:

- **新增文件** `src/main/ip/knowledge-handlers.ts` —— `registerKnowledgeIpc()`,按窗口角色授权(`desktopWindowRole` / `taskSessionForWindow`),校验会话存在且未关闭,用法与 `ipc/task-source-handlers.ts` 一致。
- **注册**:`src/main/ipc.ts` 的 `registerIpc()` 里加一行 `import { registerKnowledgeIpc } from './ipc/knowledge-handlers'` + 一行 `registerKnowledgeIpc()`(紧跟 `registerTaskSourceIpc()`)。仅增量两行。
- **三个 IPC 通道**:
  - `knowledge:store(sessionId, docs)` —— 校验并持久化会话的知识库文档到 `userData/knowledge-index/<id>.json`(上限 200 份)。
  - `knowledge:ask(sessionId, query, opts)` —— 把文档 `chunkDocument` 切片后 `buildCorpusStats` 建索引,`retrieve` 取 top-k,`buildAnswerSkeleton` 生成带 `[1][2]` 引用与 snippet 的上下文,拼成增强 prompt。
  - `knowledge:clear(sessionId)` —— 删除该会话索引。

**关键设计:合成走已验证入口。** 增强 prompt 通过 **已有的 `sessionManager.send(sessionId, { text })`** 发回 —— 这是把消息送到会话**已选模型**的唯一公开路径,由现有路由器正常路由,新模块绝不 import engine。因此检索结果自然喂给了已选 chat 模型。

合成逻辑(位于 `knowledge:ask`):

```ts
const chunks = stored.flatMap((doc) => chunkDocument(doc))
const corpus = { chunks, stats: buildCorpusStats(chunks) }
const hits = retrieve(query, corpus.chunks, corpus.stats, { limit })
const skeleton = buildAnswerSkeleton(query, corpus, { limit })
const augmentedPrompt = `${KNOWLEDGE_SYSTEM_PROMPT}\n\n【参考资料】\n${skeleton.answer}\n\n用户问题:${query}`
const accepted = await sessionManager.send(sessionId, { text: augmentedPrompt })
```

## 验证状态

- `scripts/knowledge-corpus.spec.ts` —— **29 passed, 0 failed**。
- `scripts/knowledge-qa.spec.ts` —— **17 passed, 0 failed**。
- `src/main/ip/knowledge-handlers.ts` —— 隔离 tsc 校验 **exit 0**(用项目 strict 配置 + 重依赖 shim;electron/sessionManager 表面按 `task-source-handlers` 模式对齐,需随 `npm ci` 跑真实门禁做端到端确认)。
- 未落地前的占位 sketch(`buildKnowledgeIndex`/`askKnowledge`)已按实际实现删除,本处为最终接线。

需要完整 91 道门禁端到端确认时跑 `npm ci`(本机无 `node_modules`),再验证 `ipc.ts` 的注册调用与 renderer 侧 `knowledge` 调用方。

## 后续可完善

- 嵌入向量检索(替代 BM25)做语义召回 —— 需本地 embedding 运行时,属独立增量。
- 切片级别的重排(Reranker)与引用溯源到具体行。
- 与 `project-knowledge-search` 合并入口,让用户在「项目知识」与「自由知识库」间统一。
