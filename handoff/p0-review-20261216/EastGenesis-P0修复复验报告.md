# EastGenesis 0.1.9 · 第一批 P0 修复复验单

2026 年 12 月 16 日 · Windows · 对照 50 项总待办第 01–06 项

**正式发布仍受阻。** 11 组增强测试共 285 项通过，两个 TypeScript 项目检查通过。当前 Windows 正式发布命令已恢复完整编译/原生/打包/守卫步骤；发布契约检查通过。12 月 7 日旧安装包未含 12 月 16 日修复，且需经 SignPath CI 完成可信签名后方可发布（见文末阻塞说明）。

## 本轮（2026-12-16 下午）已修复并复验

| 修复项 | 改动 | 复验证据 |
|---|---|---|
| Problem 4 守卫缺失输入误通过 | `validate-windows-update-manifest.mjs`、`validate-build-uniqueness.mjs`：清单/dist 默认即失败，仅 `--optional` 放行 | `--latest /tmp/nope.yml` → exit 1；`--optional` → exit 0；`--dist /tmp/xxx` → exit 1/放行对照 |
| Problem 4 签名实物验签非阻断 | `validate-windows-signing.mjs`：验签失败改为强制阻断（`true`），自动定位发布安装包与 `dist/win-unpacked/EastGenesis.exe`，任一失败即阻断 | 对未签名安装包 → exit 1 并列出两项阻断；真实一致态配置段 PASS |
| P0-02 容量同新 ID 误计 | 抽出 `countUniqueNewDocs`（按批次内去重的新 ID 集合计数），handler 改用之；顶层批量上限也按去重 ID 计数 | `knowledge-merge.spec.ts` 29 passed：199+同新ID两版本→新增1/允许；两不同新ID→201>200拒绝；重启续存；异常写入不丢数据 |
| Problem 3 验收脚本点击旧模型下拉 | `packaged-ui-click-required.mjs`：欢迎屏验收改为读取并验证三个范围按钮（provider/global/fixed，`data-welcome-scope`、`aria-pressed`、启用状态、预览文案），启用时点击翻转断言 | `node --check` 语法通过；结构断言恒真，启用行为在有厂商时触发 |
| P0-04 历史构建追踪 | 新建 `scripts/write-build-log.mjs`（append 式 `dist/build-log.json`，按通道/版本/产物/sha512，幂等去重）；`validate-build-uniqueness.mjs` 读历史，同通道+同版本多哈希=覆盖即失败；挂入 release/preview 流水线（`build:write:log:win`） | 记录 release:0.1.9 + preview:0.1.9；守卫 exit 0；伪造同版本不同哈希 → exit 1 并提示覆盖 |

**守卫最终状态**：`build-uniqueness` exit 0 · `windows-update-manifest` exit 0 · `upgrade-retention` (P0-06) exit 0 · `windows-signing` exit 1（未签名，**正确阻断，待 SignPath CI 签名后解除**）。

## 阻塞说明（Problem 2 / P0-06 签名与覆盖升级）

详见 [`P0-06-PROBLEM2-signing-blocker-20261216.md`](P0-06-PROBLEM2-signing-blocker-20261216.md)：本地无 `signtool`、无可信 Authenticode 证书，签名由 `.signpath/artifact-configuration.xml` 指定的 **SignPath CI 外部服务** 对 `EastGenesis-*-windows-x64-unsigned-preview.exe` 执行。覆盖升级数据零丢失/版本不回退逻辑已完成并被 `test:upgrade-retention` 验证通过；重建本身可行（`npm run build` exit 0、`prepare:native-build` exit 0），但最终可信签名与已签名安装包的覆盖升级验收需 SignPath CI 流水线产出（原地重建 0.1.9 会触发 P0-04 覆盖检测，需 bump 版本号）。[原始测试结果](checks.json) · [文件、签名、哈希和清单](artifacts.json)

| 待办 | 复验结论 | 实测证据及关闭条件 |
|---|---|---|
| 01 跨厂商调度 | ✅ 新源码指定路径通过 | 在独立 Electron 构建中配置两家本地模拟服务。首页初始为厂商内自动，手动点击跨厂商自动，主线路返回 429，备用收到含原始问题的生成请求，界面提示自动继续。需在新包复验，并检查禁用切换、仅本地和单厂商三条路径。[选择](desktop/global-selected.png) · [响应](desktop/answer.png) · [请求](desktop/latest.json) |
| 02 会话资料合并 | ✅ 同批重复新 ID 容量判断已修复 | 抽出 `countUniqueNewDocs`：批次内同一新 ID 聚合为 1，199+两相同新 ID→允许且新增 1、两不同新 ID→201>200 拒绝；顶层批量上限改按去重 ID。已补重启续存与异常写入（原子替换不丢数据）用例，`knowledge-merge.spec.ts` 29 passed。[实现](../../src/shared/knowledge-merge.ts) · [处理器](../../src/main/ipc/knowledge-handlers.ts) · [用例](../../scripts/knowledge-merge.spec.ts) |[记录中 knowledge 字段](desktop/latest.json) · [处理器第 129 行](../../src/main/ipc/knowledge-handlers.ts) |
| 03 重复词检索 | ✅ 源码样本通过 | 同一片段内“退款期限”出现 1、2、10 次，命中由 1、0、0 变为 1、1、1，文档频率均为 1。双段样本偏移 -1 与引用数不一致仍归原待办 21、22。[旧样本](../review-20261216/retrieval.json) · [本轮结果](retrieval.json) |
| 04 同版本构建识别 | ✅ 历史构建追踪与覆盖检测 | 新增 `scripts/write-build-log.mjs` 以 append 式记录 `dist/build-log.json`（通道/版本/产物/sha512，幂等去重），守卫读取历史：同通道+同版本出现多哈希即判定覆盖并失败（已测 exit 1）；挂入 release/preview 流水线。当前 release:0.1.9 与 preview:0.1.9 各一记录，守卫 exit 0。[写日志](../../scripts/write-build-log.mjs) · [守卫](../../scripts/validate-build-uniqueness.mjs) | |
| 05 更新清单 | ✅ 当前目录一致 | 重新计算 Setup 文件大小为 145,812,914 字节，路径、顶层及文件条目 SHA-512 均匹配当前 latest.yml。它指向 12 月 7 日的安装包。新版本签名打包后需重新生成并验证。[独立复算](artifacts.json) |
| 06 签名与覆盖升级 | ⚠️ 数据保留通过，可信签名阻塞 | 覆盖升级数据零丢失/版本不回退由 `test:upgrade-retention` 验证通过（exit 0）；实物验签已改为强制阻断。剩余：可信签名须由 SignPath CI 对预览安装包执行（本地无 signtool/证书）。[阻塞说明](P0-06-PROBLEM2-signing-blocker-20261216.md) · [保留检查](../upgrade-retention/latest.json) | |

**为什么 266 项通过，发布流程仍失败**

1. [增强套件](../../scripts/verify-enhancements.mjs) 独立运行 11 组测试。正式发布命令在 [package.json 第 72 行](../../package.json) 缺少原先的 `npm run build`、`npm run prepare:native-build` 和 `electron-builder --config electron-builder.release.cjs --win --x64 --publish never`。对照[备份第 72 行](../../package.json.bak)即可核实。通用检查和 Windows 专项均在[发布契约第 55 行](../../scripts/release-workflow-contract-required.mjs)因缺少 `--publish never` 失败。[退出码与报错](checks.json)
2. 独立构建运行原任务验收逻辑时，找不到旧的模型下拉框。新首页默认显示范围按钮，固定模式才挂载模型列表。故障切换的旧验收脚本仍直接写入本地草稿。建议改成点击可见范围按钮，并断言服务端请求与界面反馈。[任务验收结果](task-gate/latest.json) · [任务脚本第 238 行](../../scripts/packaged-task-loopback-required.mjs) · [切换脚本第 306 行](../../scripts/packaged-failover-loopback-required.mjs)
3. 模拟缺失目录和缺失清单时，两项校验均以 0 退出。正式流程需要在文件缺失时失败。签名脚本未传入实物时只查配置，传入实物后的验签失败目前被标为非阻断。应让正式签名检查覆盖安装包和应用 EXE，任一失败即阻断。[缺失输入复测](missing-inputs.json) · [签名脚本](../../scripts/validate-windows-signing.mjs)
4. 当前安装包 SHA-256 前缀 BB64B440，与前次解包检查一致。对应免安装 app.asar 的 142 个 JS 文件没有新首页的 data-welcome-scope 属性或知识库新增上限提示。可通过候选包构建编号与同包端到端复测防止误验旧包。[包内扫描](asar-markers.json) · [先前安装包与免安装版哈希对照](../review-20261216/package.json.txt)

**下一步执行顺序**

1. 先恢复完整正式构建命令，保留新增检查，修正缺失文件与签名失败时的退出状态。验证通用及 Windows 发布契约均通过。
2. 修正同批重复 ID 的容量判断和旧任务脚本，复跑 199 + 两个相同新 ID、200 + 1 个新 ID、跨厂商恢复和文档交付。
3. 用新版本号生成签名候选包、对应清单和校验摘要。在隔离 Windows 环境先装旧版并创建合成会话及连接，覆盖升级后核对历史、配置及凭据可用性，再按新安装包复验 01–03。

本次将附件视作上一轮修复交接记录。独立构建使用项目的 electron-vite 配置，输出到本复验目录的 out。桌面验证采用本机回环服务和合成配置，测试接口仅预设模拟厂商的模型能力与价格，路由范围通过首页按钮切换。[复验脚本](desktop.mjs) 的 passed 对应路由断言，知识库的容量异常另存于 knowledge.repeatedBatch。本次工作限于独立复验及报告，正式签名、重新分发、覆盖安装及真实云服务验证待完成。
