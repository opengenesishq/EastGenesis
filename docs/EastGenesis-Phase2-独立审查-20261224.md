# EastGenesis 0.1.9｜Phase 2 独立审查

2026 年 12 月 24 日 · Windows · Node.js 24.21.0 · 项目内发布

**审查结论为部分通过，建议暂缓正式发版。** 保留启动时的审批对账和拒绝分类函数。重新打开会话仍可能出现旧审批、遗漏有效待办。用户点了同意而临时授权创建失败时，两个入口都会留下“用户拒绝”的记录。这两项需要继续处理。

[下一阶段完整需求与实施计划](EastGenesis-Phase3-完整目标需求与实施计划-20261224.md) · [逐例结果](../test-results/phase2-review-20261224/results.json) · [回归摘要](../test-results/phase2-review-20261224/baseline.json) · [发布校验结果](../test-results/phase2-review-20261224/release.json)

## 一、对交接结论的裁决

本次按用户提供的交接文本、[12 月 20 日报告](../test-results/p1-denial-reason-20261220/ledger/P1拒绝原因分类修复与复验-20261220.md)和当前源码进行复核。目录没有 Git 历史，不能将问题归因于某次提交。修复前 5/11 来自此前留档，本轮在当前源码上直接测得 11/11。用例有意集中在边界条件，不能从通过比例推算用户故障率。

| 交接项 | 本次证据 | 判定 |
|---|---|---|
| P0-04 审批恢复 | 启动 11/11。新增恢复与事件顺序测试 2/10 | 启动样本通过，整体仍开放 |
| P1-04 拒绝分类 | 纯函数 20/20。模拟主进程回应和结算 4/6 | 四种原因已有实现，错误归因与审计字段待修 |
| 两套类型检查均通过 | 主进程、渲染端均退出 0。对新测试独立检查退出 2 | 应用编译通过，测试脚本有 TS2459 |
| 已有回归均无新失败 | 恢复守卫 5/5、恢复运行时 3/3、原生路由 6/6、准备权限 9/9、准备权限生命周期 7/7、外部效果恢复 7/7、任务执行授权 10/11 | 部分通过。原生路由当前为 6 项。未达到授权套件全通过 |
| 下一步排查 API Key | 密钥选择规则 11/11，凭据视图与选择器状态 6/6 | 已复现冷却与迁移的差别。跨厂商恢复及真实租约仍待集成验证 |
| 近期任务与发布条件 | 历史入口模拟 0/4，发布校验 18/24 | 属于另两组遗留问题，单独跟踪 |

## 二、按影响排序的发现

### 1. P0 · 恢复后可能多出、少掉或重复显示审批

[store.ts](../src/renderer/src/store.ts) 第 1290–1302、1372–1418 行仅在启动预加载阶段收集实时变更，先取主进程列表，再合并加载期间的新请求和结算事件，最后剔除转录已结算的 ID。这个改动通过了原有 11 例。

[预加载器](../src/renderer/src/store/session-transcript-hydrator.ts) 第 37–61 行只处理初始活动、运行中、启动中的会话，查询异常回退为空数组。其余入口直接调用回放函数。store 第 155–172、476–482 行按事件去重，遇到请求就追加，没有对相同请求的新事件再次去重。

| 新增场景 | 预期 | 本次实测 |
|---|---|---|
| 非活动会话仅有历史请求，首次选中 | 0 个待办 | 1 个，未查询主进程 |
| 非活动会话仅有主进程待办，首次选中 | 1 个待办 | 0 个，未查询主进程 |
| 查询失败后恢复连接，再次选择 | 再查询并显示 1 个 | 转录读了 2 次，待办仅查 1 次，仍为 0 个 |
| init 补拉、历史恢复、任务快照、检查点回放，分别注入未结算的旧请求 | 各 0 个 | 4 条路径各显示 1 个 |
| 同一请求换事件 ID 和更高序号 | 1 个 | 2 个 |
| 先收到结算再收到低序号旧请求、结算清除重复副本 | 各 0 个 | 两项均通过 |

对应入口为 store 第 1459、1556、1615、1788、1906 行。测试直接驱动真实 store 并模拟 IPC 响应。主进程能否在每个入口产生同一转录仍需实际桌面流程验证，尤其是检查点截断和分叉过滤。主进程 [respondPermission](../src/main/native-tool-runtime.ts) 第 104–106 行会忽略已不存在的请求。**本轮证实了界面状态偏差，未证实工具重复执行。**

### 2. P0 · 历史卡片可能指向不存在的会话

[Sidebar.tsx](../src/renderer/src/components/Sidebar.tsx) 第 250–281 行在查不到对象时，`liveById.get(entry.id)?.status !== 'closed'` 仍成立。它会过早选择旧 ID。即便主进程命中，渲染端缺少对象时也未先同步。[App.tsx](../src/renderer/src/App.tsx) 第 34 行读取本地对象才能显示会话。

本次抽取原处理函数，模拟空本地缓存。仅历史、精确命中、唯一 SDK 命中、多个 SDK 命中，四例均选择了本地不存在的旧 ID。此处验证的是分支和调用顺序。12 月 17 日的[桌面复验](../test-results/p0-r3-20261217/EastGenesis-第三轮独立复验.md)另有点击后无输入框的记录。本次没有重跑打包界面。

### 3. P1 · 用户同意被记录成拒绝，拒绝原因未完整传递

- [原生工具运行时](../src/main/native-tool-runtime.ts) 第 104–147 行。模拟用户点击临时授权，分别让普通工具和 GUI 的授权创建抛错。两次均安全停止，均写入 `source=user, action=deny`，结算输出“用户拒绝了此操作”。重复回应同一 ID 只产生一次结算事件。
- [分类模块](../src/main/native-tool-denial-reason.ts) 定义四个值。`waiting_reconciliation` 表示拒绝结果未能写入效果账本时的待核对状态，本次注入取消写入异常后确认该状态与原拒绝原因并存。`authorization-lost` 的固定环境变化文案也会用于策略切换。
- 预检第 447–449 行直接返回字符串。第 544–563 行以文案拼接结果。第 651–658 行将复核异常统一标为策略拦截。当前[共享事件](../src/shared/types.ts) 第 1910 行仅传请求 ID 和决定，独立[审计事件](../src/main/permission/audit-log.ts) 第 25–39 行缺少原因及关联 ID。六个仿真场景的结算事件和结果均未携带结构化原因，4/6 只代表表中控制行为。
- [新测试](../scripts/native-tool-denial-reason.spec.ts) 第 7 行引用了运行时未导出的 `NativeToolDenialKind`。运行时擦除类型，两个项目配置也未覆盖该脚本。应从声明模块导入并加入测试类型检查。

### 4. P0/P1 · 429 后的续聊失败与“缺少 API Key”需要分开定位

本轮直接调用 [toView 与 selectProviderCredential](../src/main/providers.ts) 和 [selectProviderKey](../src/main/providerKeyRouting.ts)。模拟存储可读，使用合成对象，未访问用户配置，也未签发真实租约。

| 状态 | hasToken | ready | 有活动 Key | 可选择 | 需迁移 |
|---|---|---|---|---|---|
| 正常 | 是 | 是 | 是 | 是 | 否 |
| 正在冷却 | 是 | 是 | 否 | 否 | 否 |
| 需迁移 | 否 | 否 | 否 | 否 | 是 |
| 禁用 / 缺失，分两例 | 否 | 否 | 否 | 否 | 否 |
| 免鉴权 | 否 | 是 | 否 | 是 | 否 |

默认策略下，距失败 299999 毫秒仍在冷却，300000 和 300001 毫秒可选。另测了同一厂商的手动、自动、首选、不可读、禁用、缺失、预算及余额。视图与选择器本来就回答不同问题。冷却样本中迁移标记为假，不能据此建议重录密钥或取消迁移校验。

[授权配置](../src/main/provider/openAiAuthorizationRouting.ts) 第 47–66 行采用可用性布尔值。[引擎](../src/main/openaiEngine.ts) 第 252、551、1689–1692 行在多个不可用场景共用缺密钥提示。12 月 17 日桌面复验中，主线路 429 后首问切到备用，重启追问时两侧新增 POST 都为 0。需记录恢复时的调度范围、候选过滤、最终目标及发请求前的选择结果，才能判定在哪一步重新选中了主线路。

### 5. P0 · 发布校验仍有六步误放行

使用项目原有 24 步用例，在全新临时目录放入当前脚本和文本样本。两次运行的退出码明细与四份脚本摘要一致。下列六步期望退出 1，实际退出 0。

| 场景 | 误放行数 | 核查入口 |
|---|---:|---|
| 构建记录为含空对象的数组，校验和追加均放行 | 2 | [共享读取](../scripts/lib/update-manifest-common.mjs)、[写入](../scripts/write-build-log.mjs) |
| 同版本更名并更换内容，登记前放行 | 1 | [构建唯一性](../scripts/validate-build-uniqueness.mjs) 第 88–122 行 |
| 只有主程序、只有安装器、多个版本共存时验错目标 | 3 | [Windows 签名校验](../scripts/validate-windows-signing.mjs) 第 75–125 行 |

签名子进程使用测试替身。该结果只能判断校验逻辑，不能证明当前安装包的签名、发布者或升级行为。

## 三、验证边界与复跑

在装有项目依赖的根目录运行。前两个脚本输出 JSON，存在不符合预期的用例时退出 1，测试装置异常退出 2。首个脚本故意模拟一次待办 IPC 失败。发布脚本依赖仓库中 12 月 17 日的隔离测试，产物留在系统临时目录。两者均不修改业务源码和历史报告。

```powershell
node test-results/phase2-review-20261224/review.cjs
node test-results/phase2-review-20261224/release-replay.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json
node --import tsx scripts/native-tool-denial-reason.spec.ts
node node_modules/typescript/bin/tsc --noEmit --skipLibCheck --strict --module ESNext --moduleResolution bundler --target ES2022 --lib ES2023 --types node --esModuleInterop --resolveJsonModule scripts/native-tool-denial-reason.spec.ts
```

[任务执行授权测试](../scripts/task-execution-authority-required.ts) 当前报告中第 2 组在第 93 行创建符号链接时报 `EPERM`，第 94 行断言尚未执行。该组没有通过，也无法从这个结果判断实际拦截是否生效。此次没有修改系统权限。

未跑完整 npm test、打包双窗口、真实厂商、真实签名与 NSIS 升级。上述结论覆盖当前源码、局部模拟和标明日期的历史桌面证据。评审本身未修改业务实现、版本号或发布流水线。
