# Windows 工作树交接复验

**R403 的 38 个补充场景全部通过，原生文件符号链接仍待验证。** [同版记录](git403/summary.json)核对 2,238 个输入、184 个输出和 75 个支持文件，输入摘要为 `1c8653fdea586ce13f5bc81b899b49756a1b185e6373d50205c551ea75142a42`。原始入口两次都在第 42 行创建文件链接时返回 EPERM，均退出 1。Node、Python、PowerShell 和 Git 均未能创建原生文件链接。没有更改系统或全局 Git 设置。

| R403 证据 | 结果 |
| --- | --- |
| [普通文件、目录联接和外部索引锁](git403/regular.json) | 8 项普通文件和 4 项联接与索引锁均通过 |
| [文件链接](git403/file-link.json) | 6 项 120000 模式链接文本通过。原生文件链接 0 项通过 |
| [Git 状态](git403/git-states.json) | 20 项通过 |
| [证据识别](git403/controls.json) | 26 项离线变异均正确拒绝，单独统计 |

复核命令的只读审核已通过。运行入口保留退出码 2，表示文件链接待验证。若已有允许创建原生文件链接的 Windows 测试环境，可按下方命令将输入版本替换为 r403 并使用新的结果目录。

## R402 历史对照

**R402 原生文件链接仍待验证。** 两次运行原始入口都在第 42 行创建 `a.txt → link` 时返回 EPERM，退出码为 1。普通权限下 Node、Python、PowerShell 和 Git 均未能创建原生文件链接。未更改系统权限或全局 Git 配置。

[候选与退出码](git402/summary.json)记录了同版 2,232 个输入、184 个输出、75 个支持文件，冻结输入摘要为 `c9b732bbb7e6e6e7c8c931bb6dcdc29f83722b10f0833b74f9f566208250fe7b`。三路脚本同时运行，共用只读的隔离源码副本，各用独立的临时档案和 Git 仓库。运行前后均核对清单及脚本摘要。未在真实仓库执行 Git 命令。Electron 和外部服务沿用原测试的桩。Git 命令及交接模块均实际执行。

| 补充场景 | 结果 | 核对内容 |
| --- | ---: | --- |
| [普通文件](git402/regular.json) | 8/8 | 原脚本中把链接夹具换成普通文件。核对同一任务的往返交接、暂存与工作副本、故障恢复和操作记录 |
| [目录联接与索引锁](git402/regular.json) | 4/4 | 三个目录联接场景和一次外部索引锁占用。受保护的外部文件内容不变 |
| [Git 链接文本](git402/file-link.json) | 6/6 | 局部仓库配置 `core.symlinks=false`，索引保留 120000 模式。工作树只保存指向仓库外临时文件的普通文本，验证双向交接和改动拒绝 |
| [Git 状态](git402/git-states.json) | 20/20 | 7 个模拟进行中标志、160000 索引项、三阶段冲突索引、双方改名和 HEAD 及索引变动、不同仓库、异操作锁、断点恢复、重复执行、事后核对 |

38 个补充场景均通过。进行中标志是受控夹具，没有执行七种完整 Git 操作。160000 检查只用 Git 索引条目，未下载子模块。[26 个离线反例](git402/controls.json)只修改内存中的结果副本，确认漏项、错误退出码、错误链接类型及版本混用等情况均被拒绝。反例单列，不计入交接场景。

## 可复用命令

从仓库根目录执行，要求本机已有完整的 `%TEMP%\eg4-<origin>-build` 冻结构建、依赖、Node、Git 和 Python。首个参数同时命名新的结果子目录以及临时副本 `%TEMP%\eg4-<tag>-addon`。若目录已存在，使用新的名称。示例使用 R402 作为输入。

```powershell
$tree = 'test-results/eastgenesis-r4-20261230/worktree'
python.exe -B -S -X utf8 "$tree/run.py" git402-repeat --origin r402
$observedExit = $LASTEXITCODE
python.exe -B -S -X utf8 "$tree/run.py" git402-repeat --origin r402 --audit
if ($LASTEXITCODE -ne 0) { throw '审核记录或候选身份不一致' }
if ($observedExit -eq 2) {
  python.exe -B -S -X utf8 "$tree/controls.py" git402-repeat controls
  if ($LASTEXITCODE -ne 0) { throw '离线反例未通过' }
}
Write-Output "工作树复验退出码 $observedExit"
```

运行模式退出 0 需要两次原始入口通过、原生文件链接的补充场景通过并且其余场景全部通过。退出 2 表示当前权限下没有完成原生文件链接验证，其余补验通过。其他失败退出 1。只读 `--audit` 退出 0 表示现有证据与冻结清单、脚本及结果分类相符，原始结论保持不变。该命令需要保留临时构建与副本。离线反例脚本只适用于已观测到文件链接权限限制的一组记录。

后续需在已有文件链接权限的 Windows 隔离环境重跑以上命令，检查两次原始入口都通过 8 项，再检查真实链接类型、相对目标以及链接指向的仓库外临时文件未被导入或改写。无需在当前机器增权。早期记录保留在 [A03 说明](file-link-notes.md)、[R401 普通文件与联接](regular-r401.json)及 [R401 链接文本](file-link-r401.json)。
