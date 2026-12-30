# 本机无头评审与 CI 接入

`review:headless` 用已保存的项目测试报告复核本地 Git 工作树。适用于桌面端完成测试后，由同机受控任务复查当前版本。评审只读取 Git、项目清单、变更文件和指定的证据文件。它不会执行目标项目的测试、暂存、提交、推送或发布。所有输出都保留人工发布审批，状态为 `pending`。

## 准备可信输入

1. 从受信的 EastGenesis 工具目录启动评审。该目录需要可用的 Node、Git、项目依赖和 `tsx`。将目标工作树、证据镜像与工具目录分开，使用隔离的本地运行账号，按需将目标和镜像挂为只读。保持工具目录和可执行路径由受信方维护。
2. 在目标项目的桌面会话中显式运行项目测试。核对工作流账本中的目标任务、执行记录、测试产物、证据和通过状态。取对应 `test_report` 的 `digest`，格式为 `sha256:<64 位小写十六进制>`。本地运行记录、终端输出、截图与模型陈述均不能作为输入。
3. 由可信任务把相应的原始报告文件按下列相对路径复制到独立证据镜像。文件名使用去掉 `sha256:` 前缀的摘要，不加扩展名。保留原始 UTF-8 字节、缩进及末尾换行。仅需该文件，无需复制用户档案。镜像与工作树不能互为父子目录。
4. 受保护的调用方独立固定测试报告摘要、预期完整 HEAD 和验收命令。摘要须来自已核对的账本或既有可信任务。禁用目标分支对这些输入的覆盖，避免把待检文件及其自行计算的摘要一起当作可信证据。

```text
<镜像根目录>/artifact-blobs/sha256/<64 位摘要>
```

报告格式沿用 [项目测试报告序列化函数](../src/main/projectTestReport.ts) 生成的 `caogen-project-test-report` v1。评审核验受信摘要与实际文件内容是否一致。它依赖调用方对原始产物来源的核验，不提供独立数字签名验证。拥有修改可信输入权限的人仍然能够替换摘要。

## 运行

| 输入 | 含义 |
| --- | --- |
| `EASTGENESIS_REVIEW_EVIDENCE_SHA256` | 必填受保护环境变量。允许包含 `sha256:` 前缀 |
| `--workspace` | 测试时使用的本机 Git 工作树根目录，须为实际绝对路径 |
| `--head` | 期望的完整 HEAD，40 或 64 位小写十六进制 |
| `--evidence-root` | 独立证据镜像根目录的实际绝对路径 |
| `--command-id` | 可选。指定受信的 24 位小写十六进制命令 ID。省略时要求匹配当前默认项目测试 |
| `--max-age-seconds` | 可选正整数。默认 86400 秒，从测试结束计时。未来时间也会被拒绝 |

以下 PowerShell 片段在可信工具目录内运行。示例从调用方读取上表中的摘要及 `EG_CHECKOUT`、`EG_EXPECTED_HEAD`、`EG_EVIDENCE_ROOT`，直接保留评审退出码。静默模式使标准输出仅含一条 JSON，禁用 npm 的前置和后置脚本。

```powershell
npm.cmd --silent --ignore-scripts run review:headless -- --workspace "$env:EG_CHECKOUT" --head "$env:EG_EXPECTED_HEAD" --evidence-root "$env:EG_EVIDENCE_ROOT"
exit $LASTEXITCODE
```

也可直接在同一受信工具目录调用 Node。

```powershell
node --import tsx scripts/headless-review.cjs --workspace "$env:EG_CHECKOUT" --head "$env:EG_EXPECTED_HEAD" --evidence-root "$env:EG_EVIDENCE_ROOT"
exit $LASTEXITCODE
```

## 结果判定

| 退出码 | `status` | 调用方处理 |
| --- | --- | --- |
| 0 | `passed` | 核对 JSON 格式、目标和证据后交人工评审 |
| 1 | `blocked` | 核查测试、目标版本、暂存范围或证据时效，处理问题后重新评审 |
| 2 | `invalid` | 核查参数、可信输入、文件可读性、报告结构和工具安装 |

调用方仅在进程正常退出、输出恰有一个 JSON 对象且满足下列全部条件时才可进入人工审批环节。无输出、解析错误、版本未知、进程终止、状态与退出码矛盾时停止。

- `schemaVersion` 为 `1`，`kind` 为 `eastgenesis-headless-review`，`exitCode` 和进程退出码均为 `0`，`status` 为 `passed`，`reason` 为 `VERIFIED`。
- `target.head` 等于指定 HEAD，`target.digest` 等于 `evidence.testedDigest`，`evidence.digest` 与固定的可信摘要一致。若指定命令，核对 `evidence.commandId`。记录 `target.indexDigest`、`evidence.testRunId`、`checkedAt` 和 `maxAgeSeconds` 便于审计。
- `approvals` 包含 `{"action":"release","status":"pending","required":"human"}`。后续审批和发布由已有流程负责，命令不接受 `--approve` 参数。

| 常见原因 | 处理 |
| --- | --- |
| `EVIDENCE_DIGEST_MISMATCH`、`EVIDENCE_UNAVAILABLE`、`TRUSTED_DIGEST_REQUIRED` | 从受信账本重新核对摘要和镜像文件。检查镜像目录、普通文件及 32 KiB 上限 |
| `INVALID_EVIDENCE_FORMAT`、`UNSUPPORTED_EVIDENCE_VERSION` | 使用原始 v1 项目测试产物。缺少版本摘要、额外审批字段或重复键都会被拒绝 |
| `EVIDENCE_EXPIRED`、`EVIDENCE_FROM_FUTURE` | 核对系统时间和时效要求，必要时重新测试 |
| `TEST_NOT_PASSED`、`TEST_DISCOVERY_FAILED`、`COMMAND_MISMATCH` | 检查失败、截断、信号中断、清单或测试命令变化，再运行选定测试 |
| `STAGING_SCOPE_MISMATCH` | 检查所需文件、局部暂存及未跟踪项。若排除部分内容，在预期工作树重新测试，勿自动全量暂存 |
| `HEAD_MISMATCH`、`TESTED_REVISION_MISMATCH`、`WORKTREE_CHANGED`、`RECHECK_FAILED` | 核对目标提交和工作树，在稳定版本重新生成证据 |
| `WORKTREE_UNVERIFIABLE` | 检查冲突、受限索引项、可执行 Git 过滤器和读取上限。不要为通过检查而关闭保护 |

## 复核范围

- 复用 [项目测试评审逻辑](../src/main/projectTestReviewGate.ts)。摘要包含工作树目录和文件系统身份、分支、HEAD、变更及非忽略未跟踪文件的内容。评审前后复核索引和工作树。支持干净 HEAD，或全部已测试改动均已暂存的同一工作树。提交产生新 HEAD 后应重新生成测试证据。
- 目录迁移、另一份检出、跨主机复制或切换分支即使内容一样，也不能直接沿用此报告。需要在目标工作树重新测试。没有可识别测试或没有可核对的报告时，无头评审不会给出通过结论。
- 工作树变更清单上限为 4096 项，单文件上限 128 MiB，合计 512 MiB。Git 索引列举上限为 16 MiB。遇到稀疏或隐藏索引项、冲突、子模块、索引符号链接、不可核对的路径和可执行 Git 过滤器时停止。工作区运行日志、临时备份与索引库在未暂存时排除，误入暂存区需先人工清理。
- 评审结果仅覆盖被检查的命令、版本和取样时点。被忽略的文件、外部依赖、其他测试和后续工作树变化仍需另行核对。作业应避免与编辑、切换分支或暂存操作并行修改同一目标。正式 CI 接线、人工授权、签名和发布保持独立。

## 独立回归

下列命令仅针对自动生成的临时仓库。它们会在准备样例时运行自带测试，并由独立评审进程验证结果。指定新文件名可留存结构化回归记录。

```powershell
npm.cmd --silent --ignore-scripts run test:project-git-review:required -- "$env:TEMP\project-git-$([guid]::NewGuid()).json"
npm.cmd --silent --ignore-scripts run test:headless-review:required -- "$env:TEMP\headless-review-$([guid]::NewGuid()).json"
```
