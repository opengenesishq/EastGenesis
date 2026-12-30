# Windows 工作树交接补验

A03 冻结输入组为 `680d311bee49b0007433f1a181bd8dc2ed77434bbdf9967e7dd8fdc1333a3149`。原始 `scripts/workspace-handoff-required.mjs` 未改动。此次只使用新建的本机临时目录、测试仓库、独立档案和虚构文本，没有改动系统权限、全局 Git 配置或生产源码。

| 对象 | 实测结果 | 边界 |
| --- | --- | --- |
| [原始工作树入口](checks-a03-git.json) | 创建文件链接时出现 EPERM，进程退出 1 | 原生文件链接交接仍待验证 |
| [普通文件补验](checks-a03-git.json) | 8/8 通过 | 环境中的普通文件、会话归属、恢复与交接 |
| [目录联接与索引锁](checks-a03-git.json) | 4/4 通过 | 单独检查锁和父路径重定向 |
| [普通权限文件链接探测](file-link-a03.json) | Node 为 EPERM，Python 为 WinError 1314，PowerShell 为 HRESULT -2147024891，Git 原生检出被拒绝 | 四条当前工具链均未生成原生文件链接 |
| [Git 链接文本交接](file-link-a03.json) | 6/6 通过 | 索引模式 120000，工作树为普通文本，不能替代原生文件链接 |

链接文本样例使用局部仓库配置 `core.symlinks=false`。Git 索引记录指向 `../outside.txt` 的链接，工作树中的普通文件只保存这段路径。外部目标专为本次测试创建，位于两个仓库之外、同一临时样例内。双向交接后比对 Git 索引、文件类型和内容，核对外部文件内容不变、其摘要未进入备份，并测试源端或目标端变动后交接是否拒绝覆盖。若后续运行环境本身允许原生文件链接，额外用原生链接执行同一外部目标检查。

## 重跑

`$copy` 指向本机临时目录内新建的完整隔离源码副本，需要项目依赖、脚本、源码和 Git 命令。副本根目录不应是 Git 仓库。给每次运行使用新的输出名。

```powershell
$folder = 'test-results/eastgenesis-r4-20261230/worktree'
node.exe "$folder/verify.cjs" $copy "$folder/regular-recheck.json"
$regularExit = $LASTEXITCODE
node.exe "$folder/file-link-check.cjs" $copy "$folder/file-link-recheck.json"
$fileExit = $LASTEXITCODE
Write-Output "regular=$regularExit file=$fileExit"
```

退出 0 表示原入口和补充检查全部通过，退出 2 表示补充检查通过但原始文件链接受当前权限限制，退出 1 表示其他失败。初版 A02 留样为 [file-link-1.json](file-link-1.json)，A03 以本页表格中的两份复跑记录为准。
