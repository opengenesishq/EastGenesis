# 项目资料在预览和请求中占了多少

2026 年 12 月 30 日，Windows x64，Node 24.21.0。核对范围是项目提示词、三种原生请求、接收方策略和输入框面板。使用临时文件、带版本的临时连接器缓存、隔离渲染页与本地截获的请求。没有调用在线模型、访问已登录的用户应用或提交真人验收记录。

## 复现记录

| 观察位置 | 原结果 | 修改后 |
| --- | --- | --- |
| [资料读取和请求](../../scripts/verify-r404-resource-budget.cjs) | 8/32 | 32/32。Chat、Responses 和 Messages 各 1 个实际组装的请求，网络 0 |
| [输入框中英文面板](../../scripts/verify-r404-resource-panel.mjs) | 14/42 | 两轮各 42/42。每轮网络 0、页面错误 0、正常关闭 |
| [截断边界](../../scripts/verify-r404-resource-limits.cjs) | 旧版无独立组装器 | 1,214 组剩余空间、12,150 个前缀位置，另含 2 个整串和默认限额对照 |

旧版资料复跑使用 `4ab46377b6a21b1189d08753b9d450dde9c20374` 的 4,565 个归档文件，逐个核对 Git 对象。归档摘要 `e8ad2a05d6e5ba3b80898bf8e6e15d4a9f5371d876b2da3c720877d17741859d`。核对后加入新用例和仅导出原测试入口的适配器。首轮及归档复跑均为 8/32。旧面板对照单独从相同提交读取组件和词条，使用同一个新测试夹具。

单独的回归还包括原资料版本 39/39（截获 12 个请求）、外发策略 21 项、侧聊 8 项、来源投影 142 项、知识库 14 项、同名与引用 44 项及无匹配和派发 4 项、原输入框交互 26 项。原归档知识库 24 题的两条路径仍各覆盖 20/20 字段及 6/6 无答案。题目与判分沿用原规则。

## 失败与修复

- 此前按文件截取正文，再把所有段落拼接到一起截一次。第 4 个文件已读不全，清单仍会标为完整。下一条引用可能仅剩几位标题字符。两个位置都能切断一个表情字符。只有元数据的链接在正文用完后仍可能被计入响应类别。
- [项目资料组装](../../src/main/project-workspace/resource-context.ts)与[长度控制](../../src/main/project-workspace/resource-prompt.ts)沿用单来源 12,000、全段 48,000 个 UTF-16 码元及原优先顺序。标题和来源证据须放得下，非空正文还须至少能放一个完整码点。总额度不足就停止，单来源超限仍允许后续资料进入。字符边界保证完整码点，多码点字素簇仍可能被切开。
- [资料预览](../../src/main/project-workspace/project-knowledge-preview.ts)原来重开项目再读两遍文件，遇到同一文件同时改写，可把不同版本归到同次预览。现在对同次读取分别生成知识库和外发视图。提交时仍按[原流程](project-preview.md)重读，变更则要求重新核对。
- `bytes` 与来源摘要继续对应原文件或缓存。`promptContentBytes` 只算纳入项目提示词的 UTF-8 正文，排除标题、路径、时间和引用等。`promptCoverage` 分为 `full`、`partial`、`metadata`、`omitted`。原 `truncated` 仍描述文件自身的读取限额。旧记录没有新字段时，界面保留原计数且不推算缺失字节。
- [外发面板](../../src/renderer/src/components/OutboundContextPreview.tsx)和[响应来源](../../src/main/agent/outbound-response.ts)排除因长度未纳入的项目。与策略拒绝分开显示。`decision`、原数据等级和接收方限制沿用全部候选。仅限本地的第 5 份资料即使因长度省略，仍阻止远端外发和跨厂商切换。改掉该资料后，三条路径的旧草稿都在发出请求前停止。

可见正文的长度无法证明模型读懂内容。此处也不涵盖所有历史、附件和工具结果，未测真实多模态收发、跨机环境或在线接收方计费。

## 复跑

在已安装依赖的交接分支根目录执行。界面对照的 `EG_CHROME` 须指向本机独立 `chrome-headless-shell`。`--before` 只用于复现失败，预期退出码为 1，须有相应 Git 对象。

```powershell
node --import tsx scripts/verify-r404-resource-budget.cjs
node --import tsx scripts/verify-r404-resource-limits.cjs
node --import tsx scripts/verify-r404-project-preview.cjs
node scripts/verify-r404-resource-panel.mjs --before
node scripts/verify-r404-resource-panel.mjs
node scripts/composer-outbound-preview-required.mjs
```
