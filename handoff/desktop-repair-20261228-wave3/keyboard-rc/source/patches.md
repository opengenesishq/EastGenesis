# EastGenesis 桌面源码补丁

本包从修前快照与候选快照的 `src/`、`scripts/` 提取。共 148 个差异文件，其中修改 143 个、新增 5 个、移除 0 个。保留两版原始换行。补丁不包含安装包、构建目录或用户配置。

## 核验与使用

在项目根目录运行，以下 PowerShell 示例假定解压后的 `patches` 目录位于项目旁边。按实际位置调整第一行。逐条执行，上一条成功后再执行下一条。若当前已经是候选版本，仅需运行 `candidate` 检查。哈希不符时先检查本地改动、额外文件、项目路径和换行方式。

```powershell
$bundle = (Resolve-Path -LiteralPath '..\patches').Path
$check = Join-Path $bundle 'verify.py'
$patch = Join-Path $bundle 'desktop.patch'
python -S $check before
git -c core.autocrlf=false apply --binary --whitespace=nowarn --check $patch
git -c core.autocrlf=false apply --binary --whitespace=nowarn $patch
python -S $check candidate
```

需要回退时先核实候选输入和待保留的本地变动。逆向将恢复修前内容，含移除补丁新增的 5 个文件。

```powershell
python -S $check candidate
git -c core.autocrlf=false apply --binary --whitespace=nowarn --reverse --check $patch
git -c core.autocrlf=false apply --binary --whitespace=nowarn --reverse $patch
python -S $check before
```

完整补丁和分组补丁任选一种。分组按表中顺序应用，逆序回退。组间有代码、样式和交互依赖，单组审阅无需预期独立编译。

| 文件 | 路径数 | 范围 |
| --- | ---: | --- |
| `groups/01-controls-focus.patch` | 5 | 公共控件、焦点与样板入口 |
| `groups/02-menus-composer.patch` | 11 | 会话菜单、命令面板、恢复与输入工具栏 |
| `groups/03-settings.patch` | 12 | 设置、偏好与个性化样式 |
| `groups/04-workbench.patch` | 55 | 工作台与结果面板 |
| `groups/05-checks.patch` | 1 | 回归脚本 |
| `groups/06-other-source.patch` | 64 | 其余源码文件 |

## 已验证范围

- `manifest.json` 记录逐文件 SHA-256、换行类型和补丁归组。`verify.py` 在项目根目录只读核对补丁包与全部 `src/`、`scripts/` 内容。
- `verification.json` 记录完整补丁和各组在分离的目录副本上正反检查。随后在临时 Git 索引中实际应用完整补丁并回退，再按组顺序应用和逆序回退。每个方向均导出全新的差异文件集合，验证原始字节、文件存在性及总哈希。
- 修前 1913 项，候选 1918 项。汇总时仅导出差异路径，未变路径沿用经复核的修前哈希。此处只验证源码可移交与可回退，应用运行、构建和发布结论另见复验报告。
