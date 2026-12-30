# R404 Windows 更新清单

2026 年 12 月 30 日，在 Windows x64 和 Node 24.21.0 上完成离线合成回归。没有打包、签名、安装、上传、网络访问或运行更新。**原始 R403 检查仍失败，正式发布仍受阻。**

## R403 证据

[实物身份记录](../../handoff/eastgenesis-r4-20261230/packaging/r403-identity.md)表明本地 QA 安装器和解包应用未签名。[命名对照](../../handoff/eastgenesis-r4-20261230/packaging/r403-update-names.json)记录了清单引用不存在的文件，原校验器退出 1。文件大小及 SHA-512 本身相符。该 QA 目录也缺少正式构建日志。

| 环节 | 安装器名 |
| --- | --- |
| 磁盘、[正式文件清单](../../scripts/lib/release-platform-matrix.mjs)、[签名校验](../../scripts/validate-windows-signing.mjs) | `EastGenesis Setup 0.1.9.exe` |
| app-builder-lib 26.15.3 的 GitHub 输出，`latest.yml` 的 `path` 和 `files[0].url` | `EastGenesis-Setup-0.1.9.exe` |
| electron-updater 6.8.9 的 GitHubProvider 离线路径解析，两种输入结果相同 | `EastGenesis-Setup-0.1.9.exe` |

对应的差分索引名均追加 `.blockmap`。只改磁盘上的安装器名会与注册及签名要求冲突。

## 改动范围

[Windows x64 正式构建命令](../../package.json)在 `--publish never` 和 `write-build-log --bind-app` 完成后运行[清单生成步骤](../../scripts/finalize-windows-update-manifest.mjs)。预览命令、原有测试顺序、[原始清单校验器](../../scripts/validate-windows-update-manifest.mjs)、注册及签名要求均保持原样。

1. 只接受当前项目的单一 GitHub 配置、唯一的当前版本正式安装器及同名索引。检查构建日志中唯一绑定的安装器与解包应用，复算两者大小和 SHA-512。调用锁定版本的 NSIS 差分索引函数，在独立临时路径重算 gzip 索引并逐字节比对。
2. 确认清单只含本版的单一完整安装器且两个字段同名。仅将构建器生成的两处连字符名还原为磁盘名。再次解析验证其余字段，保留发行说明和换行。已有本地名称时仍校验输入，不重复改写。
3. 原始清单按字节备份到 `test-results/windows-update-manifest/originals/<SHA-256>.yaml`，位于 `dist` 之外，不进入签名或发布列表。已存在的备份必须内容相同。复查输入状态后用同目录临时文件替换清单。发生冲突时中止，保留构建历史。该步骤不负责补登记旧包或重签名。

## 离线复验

```powershell
node scripts/verify-r404-update-manifest.mjs
node scripts/release-workflow-contract-required.mjs
node scripts/release-workflow-contract-required.mjs --windows-release
node scripts/release-workflow-contract-required.mjs --windows-preview
```

[合成测试](../../scripts/verify-r404-update-manifest.mjs)仅使用独立临时目录内的文本字节，以真实依赖生成更新元数据，用无网络执行器的虚拟域名解析下载路径。原校验器在生成步骤前退出 **1**、之后退出 **0**。核对了脚本顺序、安装器和索引路径、保留原件、重复执行、CRLF、多行说明及共存的预览文件。**27 组异常**均被拒绝，包括并发变更、错误版本、重复字段、路径越界、未绑定应用、同长度索引损坏、硬链接及备份冲突。三种原有静态发布契约各通过 **404 项**。

仍需在获准的正式签名候选上核对实物、远端资产及差分索引，再独立验收安装、升级、回滚与用户数据保留。上述本地结果不能证明在线更新可用，也未改变 R403 记录。
