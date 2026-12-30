# 过期编辑和双窗并发确认

2026-12-28 · Windows x64 · [两份构建、八轮实测与 SHA-256](run.json) · [复跑脚本](checkpoint-competition.cjs)

**修正后，四次过期编辑都被拒绝，会话保持空闲，原有两轮对话保留，模型请求数仍为 2。** 两窗随后提交的新操作仅生效一次，均未留下要求重新预览的全局错误。

同一脚本在两份隔离构建上分别跑四组。每组新建临时配置、无凭据的本机回环服务及两个隐藏的 Electron 窗口。独立任务窗预览第一轮，主窗追加第二轮并回到空闲。独立窗通过真实 preload 和 IPC 提交过期编辑，比较提交前后用户消息和助手消息的序列化结果。两窗接着预览最后一轮，通过并发 IPC 竞争。程序检查模型请求次数、消息标记、恢复记录数和两窗实际可见文本。

| 版本 | 过期编辑后 | 竞争结束后 |
| --- | --- | --- |
| 修正前 `2b1ace85…` | 4 次均由 idle 变为 error | 3 次恢复后仍为 error。双编辑后回到 idle，仍保留旧错误提示字段 |
| 修正后 `d2f66a23…` | 4 次均保持 idle | 4 次均为 idle，未残留要求重新预览的全局错误 |

| 修正后场景 | 本轮实际生效操作 | 恢复记录 | 新增模型请求 | 两窗结果 |
| --- | --- | --- | --- | --- |
| 共享一份预览，两窗确认恢复 | 主窗恢复 | 1 | 0 | 均仅保留第一轮 |
| 各自预览，两窗确认恢复 | 独立窗恢复 | 1 | 0 | 均仅保留第一轮 |
| 主窗编辑，独立窗恢复 | 独立窗恢复 | 1 | 0 | 均仅保留第一轮 |
| 各自预览，两窗编辑 | 独立窗编辑 | 1 | 1 | 均保留第一轮和替换后的第二轮 |

并发到达次序由系统决定。本次混合竞争中恢复先到，未观察到同一场景下编辑先到。双编辑使用相同的合成替换文本。发送给回环服务的替换请求包含第一轮和替换内容，没有旧的第二轮消息。未验证真实线上模型、安装包、真实工程文件回退或编辑框内局部错误的显示。

## 复跑与字段说明

将本目录的脚本复制到已隔离构建的 `scripts/`，与 `session-restart-loopback-required.cjs` 同级，在副本根目录运行。

```powershell
node scripts/checkpoint-competition.cjs shared
node scripts/checkpoint-competition.cjs distinct
node scripts/checkpoint-competition.cjs mixed
node scripts/checkpoint-competition.cjs edit
```

`passed` 记录单次执行、请求计数和界面一致性断言。状态修正另行核对 `stale.status`、`stale.retryPrompt`、`after.status` 和 `after.retryPrompt`，修正后分别应为 `idle`、`false`、`idle`、`false`。`stale.preserved` 表示单独提交旧编辑时原消息未变。竞争阶段两窗共享同一转录，任一操作成功都会改变该转录。`decisions` 按主窗、独立窗排列。所有六项布尔向量依次对应第一轮问题和回复、旧第二轮问题和回复、替换后的问题和回复。
