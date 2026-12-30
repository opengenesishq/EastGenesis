# EastGenesis vs Cherry Studio 2.2.5 — 完整提升计划

> 目标：把 EastGenesis 做成**核心智能领先、体验维度追平乃至超越** Cherry Studio 2.2.5 的桌面 AI 客户端。
> 基线来自 `CherryStudio_2.2.5_逆向分析.md` 与 EastGenesis 源码依赖盘点。

---

## 0. 差异化战略（一句话）

**不要追 Cherry Studio 的本地 ML 原生管线**（ASR/TTS/OCR/embedding，多后端、一次做不完、需 native build）。
放大 EastGenesis 已建立的深度优势——**智能模型路由 + 多智能体编排**，用**自包含、零依赖、可单测**的模块补齐 Cherry 的体验维度缺口（知识库、持久化 RAG），把每一块都做扎实。

---

## 1. 基线对比（逆向分析结论）

| 能力维度 | Cherry Studio 2.2.5 | EastGenesis | 判定 |
|---|---|---|---|
| 30+ provider 聚合 | ✓ 直接连用户配置的公开 API | ✓ 同 | **持平** |
| 多 agent 运行时 | Claude Code / Cursor / pi / MCP | ✓ 同，且更深 | **持平/东胜** |
| **智能模型路由** | 手动选模型 | ✓ `inferTaskProfile` + 六维打分 | **东胜** |
| **多智能体编排** | — | ✓ DAG + council + effect ledger | **东胜** |
| 文档生成 | @firecrawl/anydoc | ✓ docx/exceljs/pptx/pdfkit | **东胜** |
| 更新机制 | electron-updater + GitHub 代理 | ✓ electron-updater | **持平** |
| **本地 ML 管线** | ✓ MLX/sherpa/onnxruntime/paddle-ocr/tesseract，多冗余 | ✗ 无任何本地 ML 依赖 | **樱桃胜（最大缺口）** |
| **向量库持久化 RAG** | ✓ @vectorstores + sqlite-vec | ✗ sql.js 内存 + 内存 BM25 | **樱桃胜** |
| 飞书/Lark 集成 | ✓ 4.2MB 适配器 | ✗ | **樱桃胜（中国区特性）** |

---

## 2. 完整路线图（分阶段 + 状态）

### P0 · 知识库带引用问答 — ✅ 已完成并端到端接线
Cherry 对用户感知最强的差异化能力，EastGenesis 此前只有项目工作区绑定的 `project-knowledge-search`。本轮补齐为自由知识库。

| 层 | 文件 | 校验 |
|---|---|---|
| 检索内核 | `src/shared/knowledge-corpus.ts`（chunk/tokenize/BM25/引用） | 29 测 / 隔离 tsc exit 0 |
| 问答 handler | `src/main/knowledge/knowledge-qa.ts`（依赖注入 chat 客户端） | 17 测 / 隔离 tsc exit 0 |
| IPC 接线 | `src/main/ip/knowledge-handlers.ts` + `ipc.ts` 注册 | 隔离 tsc exit 0 |
| 类型契约 | `src/shared/knowledge-types.ts` + `types.ts` 叠加 `AgentDeskApi` | 隔离 tsc exit 0 |
| preload 桥 | `src/preload/knowledge.ts` + `index.ts` 混入 `...knowledgeApi` | 隔离 tsc exit 0 |
| UI | `KnowledgePanel.tsx` + `.css`，工作台「知识库」标签 + i18n | 隔离 tsc exit 0（真实 react 类型） |

端到端：`window.agentDesk.knowledgeAsk(sessionId, query)` → 主进程 → `chunkDocument`+`buildCorpusStats`+`retrieve`+`buildAnswerSkeleton` → 已选模型 → 带 `[1][2]` 引用。

**待收尾**：`npm ci` 全量门禁确认 + 面板视觉目视确认。

### P0.1 · 知识库增强 — ⏭️ 下一站（纯函数、可独立校验）
- **引用重排（reranker）**：纯函数交叉编码-free 的 lexical rerank，按查询-片段语义相关度重排 BM25 结果，提升精度。零依赖、可单测、零回归。
- **语义召回**：embedding 向量检索作为 BM25 的补充通道（需本地 embedding 运行时，属独立增量）。
- **入口合并**：与 `project-knowledge-search` 统一入口，用户在「项目知识 / 自由知识库」间切换。

### P1 · 本地 ML 管线 — 最大缺口（原生大管线，分期）
Cherry 的 ASR/TTS/OCR/embedding 多冗余管线。EastGenesis 完全缺失。
- 现实策略：不追求全冗余，先做**接入层抽象 + 一个后端原型**（如 ASR via sherpa-onnx / whisper），跑通一条端到端。
- 每层独立后端，后续按需加冗余（镜像 Cherry 架构）。
- 前置条件：`npm ci` 原生构建可用。

### P2 · 其他差异化项（按需）
- **持久化向量库**：`better-sqlite3` + `sqlite-vec` 替代 `sql.js` 内存库，使 RAG 结果与索引持久化。
- **飞书/Lark 集成**：中国区特性，低优先，除非用户明确要求。
- **文档智能**：EastGenesis 已强（docx/exceljs/pptx/pdfkit），维持领先。

---

## 3. 交付纪律（贯穿全程的执行约束）

1. **纯函数 + 零依赖 + 可单测 + 零回归**：每个模块独立可跑测试，不引入新运行时依赖（ML 层除外）。
2. **隔离 tsc 校验**：本机无 `node_modules`，用 Node 24 原生类型剥离 + 扩展名解析钩子单跑测试；关键模块用项目 strict 配置做靶向类型检查。
3. **不碰核心**：不修改 `sessionManager`（147KB）/ `model-router`；只做新增、纯函数、可独立测试的模块。
4. **增量接线**：IPC 按现有 `registerXxxIpc()` / `AgentDeskApi` 叠加模式，一行 import + 一行调用，机械性、低回归。
5. **不追原生 ML**：除非用户明确要求，聚焦自包含、可校验、高价值模块。

---

## 4. 下一步（确定的）

执行 **P0.1 引用重排（reranker）**：作为 `knowledge-corpus.ts` 的纯函数增量，按查询-片段相关度重排 `retrieve` 结果，附带独立测试与隔离 tsc 校验——把已上线的知识库精度再提一档，且零回归、可独立验证。
