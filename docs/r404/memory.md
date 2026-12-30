# R404 跨会话记忆复验

2026 年 12 月 30 日，Windows x64，Node 24.21.0。依据[记忆范围与同意约定](../EastGenesis-桌面版全布局改版计划-20261224.md)，在独立目录中用四个先后退出的 Node 进程读写同一份合成档案。生产代码负责文件持久化、项目归属、审批、撤销、检索和提示组装。测试只替换 Electron 的应用路径，停用技能自动学习，不启动桌面、不调用模型。用户批准由隔离的可信测试身份模拟。

## 同脚本对照

[新增测试](../../scripts/verify-r404-memory.cjs)在 `git archive` 导出的交接提交 `35bf3d6` 和本轮代码上分别运行，脚本 SHA-256 均为 `c6cea199b850324be61b445bf95f53599603587f2141404f3e6f2abd780737d0`。两份输出的检查名及顺序一致。交接版本退出 1，修复后退出 0。

| 独立进程 | 交接版 | 本轮 | 核对内容 |
| --- | ---: | ---: | --- |
| 首次写入 | 2/5 | 5/5 | 任务私有、项目共享、用户共享，自动建议、草稿和审批权限 |
| 第一次重载 | 10/24 | 24/24 | 显式续接、同目录跨项目、旧格式、检索中切换归属及排队中的草稿 |
| 第二次重载 | 2/2 | 2/2 | 已批准的修订、陈旧写入、撤销与未批准的后续修订 |
| 第三次重载 | 5/5 | 5/5 | 已撤销内容不再注入、保留审计与其他项目、临时档案、默认保留策略 |
| 合计 | **19/36** | **36/36** | 只证明上述存储与调用边界 |

初次开发探针为 14/23，补反例后为 16/31。此后加入异步写入归属、保留策略及中英文表达对照。最终 36 项在交接代码上重新运行。中间版仍漏掉两条拒绝保存的表达和两项排队写入检查，合计 31/36。旧结果均保留在本机 `tmp/r404/memory-*.json`，该目录不随 Git 提交。

## 复现的问题与处理

- 旧目录下，同 ID 旧 JSON 让被替换、已删除、待批准、已拒绝、已过期五种内容重新出现在项目提示中，草稿列表也多出五条。[项目记忆读取](../../src/main/memoryStore.ts)现在先核对正式记录的所有状态，再读尚未被正式记录占用的旧文件。保留独立旧条目，跳过的旧副本不升级、不改写。文件名与内部 ID 不符的草稿读取和批准都拒绝，原件保留。已确认项目仍默认按项目 ID 隔离。
- 11 条明确要求不要保存或仅限当前对话的合成消息原先产生 11 份草稿和 5 次建议命中，本轮均为 0。[中英文意图检查](../../src/main/memory/memory-intent.ts)只影响自动建议与自动抽取。四条“记住以后不要执行某动作”的正例仍可生成待批草稿。混合内容一旦命中拒绝保留的表达，整条消息跳过自动提取。此规则是启发式，未覆盖所有语言和歧义，不会追溯删除旧数据，也不会自动批准任何草稿。
- 在持有本地数据锁期间变更会话锚点、会话 ID、目标、工作项或关闭会话，旧提示都可能携带先前任务的私有信息。排队中的自动提取在项目或锚点改变后也会继续写入。[会话归属检查](../../src/main/memory/memory-session-lifecycle.ts)在[发送前组装](../../src/main/native-layered-prompt.ts)和[自动写入](../../src/main/memory/memory-writer.ts)时复核当前对象。保留原有的权限关闭、锁后复查和临时档案限制。
- 标签上限仍为 20。第 21 个未保存的标签曾进入向量，重载后可触发召回。[分层索引](../../src/main/memory/memory-manager.ts)现在只基于保留字段生成向量。旧索引中达到上限并命中的条目会按可见字段重新评分，不批量迁移档案。

## 可重复检查

在具有原锁依赖的仓库根目录运行。对照使用新建的专用目录，原始工作区和 Git 索引不变。

```powershell
node scripts/verify-r404-memory.cjs
$folder = Join-Path (Get-Location) ('tmp/memory-baseline-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path (Join-Path $folder 'scripts') -Force | Out-Null
$zip = Join-Path $folder 'source.zip'
git archive --format=zip --output=$zip 35bf3d6 -- src/main src/shared tsconfig.node.json package.json
[System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $folder)
Copy-Item -LiteralPath scripts/verify-r404-memory.cjs -Destination (Join-Path $folder 'scripts')
node (Join-Path $folder 'scripts/verify-r404-memory.cjs')
```

主进程类型检查和既有 7 个纯 Node 入口通过，覆盖 `memory-management`、`memory-management-bridge`、`memory-preferences`、`legacy-memory-import`、`memory-retention`、`layered-memory-portability` 及 `session-memory-purge`。复验使用隔离的临时目录和 Electron 覆盖路径，桥接测试仅使用 IPC 替身。原 `context-source-projection-required.mjs` 首次编译因偏好替身缺少新导出而失败，归属检查归入会话生命周期模块后，未改原脚本即通过 142 项，网络访问计数为 0。

本次只重启 Node 进程，测试自行提供会话身份。十年保留检查使用模拟的清理时间，未经历实际十年运行。未验证真实应用从注册表恢复会话、真实模型理解、完整桌面冷启动、跨设备同步或真人审批。原 PACK-01、PACK-02 和正式发布结论保持不变。
