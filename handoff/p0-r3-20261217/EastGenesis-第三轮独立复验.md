# EastGenesis 0.1.9 第三轮独立复验

2026 年 12 月 17 日 · Windows x64 · **建议暂缓正式发布**

本轮发现两个独立的会话阻断。健康线路下，重启后点最近任务也可能停留在首页。绕过该问题进入原会话后，429 场景的跨厂商追问又选中了冷却中的主线路，备用线路没有收到请求。主线路密钥可读，迁移标记在采样中始终为 false。建议保留现有迁移与租约校验。

## 1. 修复交接逐项核验

| 项目 | 判定 | 复验结果与证据 |
|---|---|---|
| 编译与预览包 | ✅ | 独立构建 Windows 免安装预览，ASAR 中 168 个编译文件逐个 SHA-256 比对一致，多余 0 个。版本沿用 0.1.9。主程序 NotSigned。[校验](verification.json) · [构建配置](package-preview.cjs) |
| 基础界面 | ✅ | 桌面脚本 11 项通过，含空配置 global、无模型转设置及返回保留草稿。[记录](packaged-ui-click/latest.json) |
| 故障切换脚本 | ✅ | 6 项通过。主服务 429，备用服务完成同一句请求，界面显示切换。主备各 1 次 POST。[原断言](packaged-failover-loopback/latest.json) |
| 任务脚本 | ❌ | 首家厂商连接成功，脚本硬要求 global，实际为 provider。只发出 GET /v1/models。只将预期值改为 provider 后 5 项通过，2 次 POST，生成并打开 8,671 字节 DOCX。[原断言](packaged-task-loopback/latest.json) · [对照](task-provider/latest.json) · [预览截图](single-followup/preview.png) |
| 同版重启 | ❌ | 原进程退出，主进程有同 ID 的 idle 会话，点历史卡片后无输入框，追问新增 POST 为 0。[原始记录](single-followup/latest.json) · [截图](single-followup/opened.png) |
| 旧构建数据迁入 | ❌ | 旧 dist 生成文件和知识索引，新构建读取同一份临时数据。原文档哈希一致，知识检索命中 1 条、追加后 2 条。卡片打开与追问仍失败。[记录](migration/latest.json) |
| 429 后重启续聊 | ❌ | 第一次请求切换成功，恢复后点击无输入框。刷新渲染页再发追问，原会话从备用 idle 转到主线路 error，主备 POST 均未增加。[追问记录](reload429/latest.json) · [追问画面](reload429/reload-followup.png) |
| P0-04 构建唯一性 | ⚠️ | 跨版共存、损坏 JSON、同名换包阻断均达到预期。缺字段记录仍被放行，改名换包在登记前漏检。[隔离记录](../p0-review-20261217/ledger-next/results.json) |
| P0-06 签名 | ❌ | 两份均缺失能阻断。单份缺失、验错版本仍有误放行。现有 dist 的安装器与主程序实测均 NotSigned。[实物验签](../p0-review-20261217/ledger-next/authenticode.json) |

## 2. 运行时定位

**历史卡片与会话状态不同步。** 上一轮包在本轮同样条件下重现“会话已在运行”。新包改为点卡片后停在首页。捕获点击的目标是 history-card，且 ID 同时匹配主进程与历史。鼠标与回车均未打开，刷新后出现 active 卡片和输入框。HTTP 200 对照同样受影响，刷新后带追问标识的请求到达主服务，脚本未确认回复呈现。[旧包对照](baseline429/latest.json) · [点击与回车](card/latest.json) · [健康线路](ask200/latest.json)

- 已有活动会话时，Sidebar 第 256–269 行取回主进程列表后直接 selectSession。store 第 1736 行设置 activeId，App 第 34 行还要求本地 sessions 中已有对象。已有 syncSession 能补齐本地会话。建议同步会话并回放聊天记录后再切换视图。[Sidebar](../../src/renderer/src/components/Sidebar.tsx) · [store](../../src/renderer/src/store.ts) · [App](../../src/renderer/src/App.tsx)
- 仅有历史时，Sidebar 第 262 行的 `liveById.get(entry.id)?.status !== 'closed'` 在查不到条目时也成立。实测关闭临时会话再重启，点击后会话数仍为 0。用相同历史参数调用应用恢复接口，原 ID 在备用线路恢复 idle，刷新后有输入框。建议先确认查到对象，精确 ID 和唯一 SDK ID 都未命中时执行 resumeFromHistory。[对照](closed429/latest.json) · [恢复参数](../../src/renderer/src/store/session-experience.ts)

**429 冷却被误报为缺 Key。** 主线路从首选变为“失败冷却中”，可读性、hasToken 和 ready 仍为 true，hasActiveKey 转为 false。重启后 lastFailureAt 保留。自然等待 301.221 秒后恢复可选，再重启点击仍无输入框。单独创建固定主线路对照，会话状态 error，红色提示位于 1440×1000 截图约 x466–1202、y132–174。独立复测中，原会话元数据包含“缺少 API Key”，页面采样捕获了同一提示。[复测记录](retry429/latest.json) [五分钟实测](resume429/latest.json) · [固定线路状态](pinned/latest.json) · [报错截图](pinned/primary-fixed.png)

- providers.ts 第 238–246 行的 keyIsAvailable 只检查凭据存储状态。第 541、557、564、584 行的视图计算已考虑迁移标记。第 359–379 行还要求路由选出有效凭据。[凭据逻辑](../../src/main/providers.ts)
- 第 506–531 行在没有下一把密钥时也持久化失败时间。providerKeyRouting.ts 第 13、146–147 行默认冷却 5 分钟。OpenAI 引擎第 252、551、1689 行将多种不可用状态合并为缺密钥提示。[冷却判断](../../src/main/providerKeyRouting.ts) · [鉴权选择](../../src/main/provider/openAiAuthorizationRouting.ts) · [错误提示](../../src/main/openaiEngine.ts)
- 本轮已复现冷却时的误报。上一轮采样缺少迁移和冷却字段，无法追溯当时每个内部状态。跨厂商追问重新选中主线路的具体决策点仍需跟踪。

**发布守卫扩展复验共 24 个步骤，18 个符合预期，6 个误放行。** 签名成功的测试分支采用模拟结果。真实 EXE 状态另由 Windows 验签。

| 场景 | 实际结果 | 修复要求 |
|---|---|---|
| 合法 JSON 数组含空对象 | 校验、追加均返回 0，共 2 步 | 读写共享逐项结构检查，损坏时保留原文件并阻断。[共享读取](../../scripts/lib/update-manifest-common.mjs) |
| 同版改名并换内容 | 登记前返回 0，共 1 步 | 按渠道、平台、架构、版本校验历史摘要，覆盖更名情况。[唯一性校验](../../scripts/validate-build-uniqueness.mjs) |
| 只提供安装器或只提供主程序 | 模拟现有文件签名有效，两种情形都返回 0，共 2 步 | 两份文件分别存在且分别验签通过。[签名脚本](../../scripts/validate-windows-signing.mjs) |
| 0.1.9 和 0.1.10 共存 | 目标 0.1.9 模拟验签失败，误选 0.1.10 返回 0，共 1 步 | 传入当前构建的精确路径并校验目标版本。[复现脚本](../p0-review-20261217/ledger-next/recheck.cjs) |

## 3. 建议修复顺序

| 级别 | 事项 | 完成标准 |
|---|---|---|
| P0 | 最近任务恢复 | 活动、仅历史、旧数据三种路径，无需刷新即可显示原消息。鼠标与回车可打开，同一会话追问收到新回复。 |
| P0 | 故障切换后续聊 | 跨厂商模式在主线路冷却期选择可用备用线路，追问带原上下文，前端可见新回复。固定模式保留用户选择，提示具体原因与重试时间。 |
| P0 | 构建登记与验签 | 6 个误放行全部阻断，正常跨版本共存仍通过。按目标版本完成双实物可信验签后再做实际升级回归。 |
| P1 | 任务验收脚本 | 单厂商验证 provider，多厂商显式选择 global 并等待选中。配置保存前验证可点击。一次对照出现回执超时，稳定性需重复验证。[断言第 242 行](../../scripts/packaged-task-loopback-required.mjs) · [超时样本](control200/latest.json) |
| P1 | 凭据错误提示 | 分别覆盖缺失、需迁移、禁用、预算和冷却。展示可采取的操作，保留迁移与租约检查。 |
| P2 | 固定回归证据 | 保存脱敏的路由阻断原因、当前会话状态、请求增量与回复标识。按会话 ID 和追问标识验收。 |

**验证范围**　两套 TypeScript 检查退出 0，发布契约 265 项、增强套件 285 项通过。升级保留静态检查、原 dist 的更新清单检查通过。使用独立目录、临时用户数据、本地合成服务，桌面脚本副本仅重定向编译输入和输出位置，额外诊断脚本另列。此次只新增验收证据与测试构建。正式签名、NSIS 覆盖升级、防回退、真实云端和完整 npm test 待验。
