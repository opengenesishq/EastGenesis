# EastGenesis 桌面修复补丁

本包对应 EastGenesis 0.1.9 的 2026 年 12 月 27 日候选源码。共修改 43 个文件、新增 13 个文件，未删除原有文件。范围限于渲染进程和 5 个回归脚本。未打包安装程序、构建目录、用户配置和会话数据。

当前工作区已经包含这批修复。复核时可直接运行下文的 `candidate` 检查。仅在修前副本应用补丁，避免重复操作。使用完整补丁或分组补丁任选一种。

## 如何核验、应用和回退

在项目根目录打开 PowerShell。下例假定补丁目录与项目目录同级，目录名为 `patches`，请按实际位置调整第一行。建议使用版本一致的独立副本，保留现有本地改动。每条命令成功之后再执行下一条。若哈希不符，先检查路径、换行和本地变动。

```powershell
$bundle = (Resolve-Path -LiteralPath '..\patches').Path
$verify = Join-Path $bundle 'verify.cjs'
$patch = Join-Path $bundle 'desktop.patch'
node $verify before
git -c core.autocrlf=false apply --check $patch
git -c core.autocrlf=false apply $patch
node $verify candidate
```

需要回退到修前快照时，先保证源码仍匹配候选版本。逆向应用将移除这批补丁新建的 13 个文件，并恢复 43 个既有文件。若候选版之后已有改动，先另存这些改动。

```powershell
node $verify candidate
git -c core.autocrlf=false apply --reverse --check $patch
git -c core.autocrlf=false apply --reverse $patch
node $verify before
```

`verify.cjs` 只读取文件。它核对 10 个补丁、56 个变动路径和完整输入目录的 SHA-256。核验范围见 `manifest.json` 的 `inputScope`。建议把补丁放在核验目录以外。上述流程已在无 Git 元数据的临时项目副本上验证，使用 Node.js 24 与 Git for Windows 2.56.1。

## 分组审阅

分组正向按 01 至 09 应用，回退按 09 至 01。各组文件互不重叠，可以分别审阅。只应用部分分组时，整套输入的哈希自然与两个快照都不同。每组单独完成了正反应用与内容校验，各组间仍有编译、样式与交互依赖。

| 补丁 | 文件数 | 范围 |
| --- | ---: | --- |
| `01-keyboard-focus.patch` | 4 | 顶层键盘与焦点、命令面板、快捷键提示、首启焦点 |
| `02-controls.patch` | 11 | 公共控件、审批组件、设计令牌、主题密度、开发样板 |
| `03-navigation.patch` | 6 | 主窗、侧栏、抽屉、会话菜单与搜索 |
| `04-composer.patch` | 7 | 输入区、发送、附加菜单、自适应文本框与文案 |
| `05-conversation.patch` | 6 | 首页、对话、消息与过程摘要 |
| `06-settings.patch` | 5 | 设置、偏好与迁移控件 |
| `07-workbench.patch` | 10 | 工具面板、终端、结果与首个任务的结果显示 |
| `08-shared-styles.patch` | 2 | 全局与桌面样式，含命令面板层级、抽屉、首页和输入区 |
| `09-checks.patch` | 5 | 组件、审批、通知导航与打包交互回归脚本 |

01 提供共享焦点行为。弹窗、侧栏、输入区和面板等组件各自的键盘接入跟随组件所在组。02 提供其余界面复用的控件。04 与 05 共享输入能力和文案。08 同时影响面板层级与多处页面，须与相关组件一并审阅。09 依据完整候选版的组件和交互执行。

## 验证记录

- `desktop.patch` 在独立副本从 1,915 个输入恢复到 1,928 个候选输入，逆向后回到 1,915 个输入。两个方向均逐文件核对，汇总哈希与快照相同。
- `groups/` 的 9 个补丁顺序应用、逆序回退，得到相同结果。各组也分别在修前副本完成正反向检查和应用。
- `manifest.json` 保存每个补丁的哈希、文件归组和逐文件修前及候选哈希。`verification.json` 保存检查结果。`SHA256SUMS.txt` 覆盖本目录中除它自身外的全部文件。
- `git diff --check` 提示 `modern-workbench.css` 第 256 行末尾多一空行。为保持与已构建输入逐字节相同，补丁保留该空行。完整补丁的 `git apply --check --whitespace=error` 在两个方向均通过。
- 这里验证的是源码交付与回退。界面运行、业务流程和安装包验收另见项目复验记录。
