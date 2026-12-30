# EastGenesis Windows 便携副本验收

[R403 功能与启动报告](r403-report.md)记录双并发 25/25、12 次新档案启动与 8 个独立任务窗。[临时档案复验](r403-functional.md)单列持锁对照和历史故障。[导出复核](r403-cross-check.json)已复算启动数据和功能明细。

[R403 安装包身份与更新检查](r403-identity.md)核对了安装器、解包程序、应用身份和平台目标。原始更新清单与磁盘名称不同，项目校验器退出 1。[两组临时对照](r403-update-names.json)没有改动原始目录。该失败单列，桌面功能验证不能代替发布检查。

[R402 启动与功能报告](r402-report.md)记录同版双并发 25/25、12 次新档案启动及 8 个独立任务窗。[文件占用对照](r402-functional.md)单列历史故障和本轮清理次数。[导出复核](r402-cross-check.json)已核对功能、计时、静态清单与脚本摘要。

[R401 启动与功能报告](r401-report.md)和[双并发与串行复验](r401-functional.md)单列首次文件占用故障、同版复跑与 12 次启动观察。隔离清理对照与应用运行数据分别记录。

`verify.py` 只核对已经构建的未签名 Windows x64 候选。安装器按数据读取，桌面测试从静态提取的载荷另建副本启动。可选的 `package-only.py` 单独负责打包。没有任何脚本执行安装器、安装应用或发布。R3 留样仅用于验证脚本，不能计入 R4 成绩。

## 运行条件

同一批次的自动复核入口为 [pipeline.py](pipeline.py)。入口使用 `%TEMP%\eg4-<版本批次>-build` 与 `%TEMP%\eg4-<版本批次>qa-package` 两个短路径，分别存放构建和本地 QA 副本。要求独立保存的清单 SHA-256，打包之后还要求安装器 SHA-256。每一步都核对本批次的摘要。安装包回环清理脚本如有变化，需要复核新版本的清理逻辑和摘要。已有失败、部分记录和同名产物不会被覆盖。

| 阶段 | 作用 |
| --- | --- |
| `preflight` | 只读核对构建、类型检查、清单和文件 |
| `prepare` | 新建隔离副本和本地未签名安装器，随后并发执行静态提取、文件锁和记录校验。只适用于已授权打包时 |
| `static` | 核对已保存的构建、三件实物与控制组身份，不启动应用 |
| `desktop` | 使用全新证据名执行功能和启动组。默认两进程功能复验，计时单独串行。需要独占桌面时段 |
| `resume` | 只从同版已通过的完整 25 个功能记录重新聚合，有需要时继续启动计时和报告。失败或缺失的功能记录不能续跑 |
| `audit` | 只读复算已有汇总、启动样本、报告和导出摘要 |

R403 的功能和计时实际使用下文分步命令运行。新入口以 R403 的静态记录和 R402 的已完成报告做了离线对照，交换两批次的清单摘要或安装器摘要均被拒绝。新入口的打包和桌面调度分支尚未单独实跑。下面仅给出只读 R403 静态复核示例。

```powershell
$qa = 'test-results/eastgenesis-r4-20261230/packaging'
python.exe -B -S -X utf8 "$qa/pipeline.py" r403 static --manifest-sha256 d527432623cf9256c04fa61ca100dbc7ffb95fc5017f0888ecd3607532bfcc59 --installer-sha256 47e1ceff18b1cdf59da0f8ccb0a32f121e869060d9798db36d5c75b3736508fd
```

从仓库根目录打开 PowerShell，使用本机 Python 3.12、Node.js、PowerShell 和现有的 electron-builder 7za.exe 缓存。整个测试不安装依赖。冻结目录、清单、依赖和安装器摘要应来自同一批可信本地构建。脚本不会为来源不明的包建立信任。

- `$frozen` 指向物理构建的冻结目录，包含完整输入、支持文件、`out` 和现有 `node_modules`。归档清单格式沿用 `release/manifest.json` 的 `files`、`outputs`、可选 `support` 与各组摘要。
- `$manifest` 指向已封存的清单。三个源码目录及 `out` 检查缺项和额外文件。支持文件按清单逐项校验。依赖目录本身未逐文件纳入清单。
- `$dist` 同时包含 `EastGenesis Setup <版本>.exe` 和未启动的 `win-unpacked`。若原目录启动后多出文件，检查会失败，请保留现场。
- `$sha` 填入独立留存的安装器 SHA-256 小写值。也可传入同一批次的 `--package-result <package-result.json>` 核对构建身份、平台、打包退出码和三件产物。两项同时传入会逐项检查。
- `--name` 只接受新的小写英文、数字、连字符名称。结果留在本目录下的同名子目录。失败记录也会保留。若 7-Zip 不在缓存中，用 `--seven-zip <已信任的本机7za.exe>` 指定。

## 可选的本地打包

若已持有同版安装器和原始解包目录，可直接进入下节。打包脚本只用于新的隔离副本，要求物理依赖、已构建的 `out`、缓存完整，且没有 `dist`、`runtime-copy`、`package-result.json`。先执行只读预检。显式附加 `--pack` 后才调用本地 electron-builder，禁用发布、自动签名和依赖重建。它使用现有 Electron 副本、复制的构建缓存、离线 npm 配置和本机无服务代理，未提供操作系统级网络封锁。

```powershell
$qa = 'test-results/eastgenesis-r4-20261230/packaging'
python.exe -B -X utf8 -S "$qa/package-only.py" --frozen $frozen --manifest $manifest
```

以下命令仅适用于本次允许创建未签名本地安装器时。程序首次启动留给验收脚本。

```powershell
python.exe -B -X utf8 -S "$qa/package-only.py" --frozen $frozen --manifest $manifest --pack
if ($LASTEXITCODE -eq 0) {
  $dist = Join-Path $frozen 'dist'
  $report = Join-Path $frozen 'package-result.json'
  $sha = (Get-Content -Raw -Encoding UTF8 -LiteralPath $report | ConvertFrom-Json).installer
}
```

## 打包后先做静态复查

若前台还有其他测试占用，先提取安装器并逐项核验，无需启动应用。此命令使用冻结目录中的 `manifest.json` 与 `package-result.json`，并再次匹配显式指定的安装器摘要。通过只记 `static-passed`。

```powershell
python.exe -B -X utf8 -S "$qa/static-check.py" --frozen $frozen --installer-sha256 $sha --name candidate-static
```

## 复现 R403 的更新清单故障

以下诊断仅适用于 R403 的原始 QA 文件及同版的 `r403-static.json`、`r403-identity.json`。两条命令都要求新的证据名，使用冻结文件和隔离目录，不启动应用或安装器。第一条读原始目录，再为安装器临时副本使用清单名。第二条保留带空格的安装器文件名，只调整临时清单并离线计算 GitHub 下载路径。第二条核对的是保留的首份身份记录。

```powershell
$qa = 'test-results/eastgenesis-r4-20261230/packaging'
$frozen = Join-Path $env:TEMP 'eg4-r403qa-package'
$sha = '47e1ceff18b1cdf59da0f8ccb0a32f121e869060d9798db36d5c75b3736508fd'
python.exe -B -X utf8 -S "$qa/identity.py" --frozen $frozen --installer-sha256 $sha --tag r403 --name r403-identity-repeat
if ($LASTEXITCODE -eq 2) {
  python.exe -B -X utf8 -S "$qa/update-names.py" --frozen $frozen --installer-sha256 $sha --tag r403 --name r403-names-repeat
}
```

复现原始故障且对照符合预期时，两条诊断命令保存证据并返回 **2**。这两条脚本专门复现失败，不适合作为后续已修复版本的校验入口。后续候选应重新执行[原始更新清单校验器](../../../scripts/validate-windows-update-manifest.mjs)，以原始目录退出 0 为本地清单验收条件。

## 推荐命令

一次跑完 12 轮。每轮各测一次首问和主备切换，另在首轮运行一次欢迎页点击，共 25 次独立进程。默认两个并发进程，允许 1 至 3 个。窗口焦点和机器负载可能影响耗时。正式候选建议串行测试桌面窗口，其余独立检查可继续并发。若同时给出构建记录，在 `$common` 后追加 `$common += @('--package-result', $report)`。

```powershell
$qa = 'test-results/eastgenesis-r4-20261230/packaging'
$common = @('--frozen', $frozen, '--manifest', $manifest, '--dist', $dist, '--installer-sha256', $sha)
python.exe -B -X utf8 -S "$qa/verify.py" @common --name candidate-all --rounds 12 --workers 1
if ($LASTEXITCODE -eq 0) {
  python.exe -B -X utf8 -S "$qa/series.py" --name combined-all --installer-sha256 $sha --rounds 12 candidate-all
}
```

也可以先验证第一轮，再继续后 11 轮。每段都独立静态复核。汇总会拒绝重复或缺失轮次、不同构建或执行脚本、非通过分段，以及各分段记录与汇总不一致的情况。

```powershell
python.exe -B -X utf8 -S "$qa/verify.py" @common --name candidate-first --start 1 --rounds 1 --workers 1
if ($LASTEXITCODE -eq 0) {
  python.exe -B -X utf8 -S "$qa/verify.py" @common --name candidate-rest --start 2 --rounds 11 --workers 1
}
if ($LASTEXITCODE -eq 0) {
  python.exe -B -X utf8 -S "$qa/series.py" --name combined-pair --installer-sha256 $sha --rounds 12 candidate-first candidate-rest
}
```

## 单独测量 12 次启动

选择已通过、从第 1 轮开始的功能分段，例如 `candidate-first` 或 `candidate-all`。先只读核对代码、输出、安装器、静态提取清单、逐项功能记录与 `win-unpacked`。只有显式加 `--measure` 才会在新的临时副本启动应用，记录为 `candidate-timing/report.json`。功能分段身份与性能报告绑定，功能总次数另取 `series.py` 输出。

```powershell
$timing = @('--frozen', $frozen, '--manifest', $manifest, '--dist', $dist, '--installer-sha256', $sha, '--segment', 'candidate-all')
python.exe -B -X utf8 -S "$qa/measure.py" @timing
if ($LASTEXITCODE -eq 0) {
  python.exe -B -X utf8 -S "$qa/measure.py" @timing --measure --name candidate-timing
}
```

12 次均从新档案启动，先确认没有厂商和会话。随后分别走离线计划、厂商内自动、跨厂商自动，每组依次模拟 Chromium DPR 1、1.25、1.5、2。后两组会配置无凭证回环厂商并打开独立任务窗，检查窗口与会话是否对应。全程禁用 GPU，保留操作系统缓存。模拟倍率不能用于验收 Windows 系统缩放。脚本采用串行启动，若机器同时跑其他测试，需另行标注背景负载。各组合只有一个样本，跨组合统计的范围与中位数供定位回归使用。

| 记录 | 测量方法 |
| --- | --- |
| `firstRunReadyMs` | 从创建子进程前到自动化观察到首次引导可见。所有厂商配置都在其后发生。 |
| `settingsMs` | 从点击连接按钮到设置页可见。 |
| `windowMs` | 从请求打开已建任务到独立窗输入框可见，共 8 次。 |
| `mainRssMiB` | 退出前观察一次主进程工作集，四舍五入至 MiB。该项不含渲染器或其他子进程。 |
| `sameExePrivateMiB` | 同一时点，按临时应用的完整可执行文件路径匹配进程，汇总私有字节。匹配个数见 `sameExeProcesses`。该值与工作集含义不同，不含其他路径下的进程，不表示整棵进程树或峰值。 |
| `exitMs` | 从请求关闭主窗到应用主进程自然退出。超时或非零退出均为失败。 |

[20 个离线反例](r3-timing-controls-extra.json)只使用 R3 已有测量值和用于验证判定逻辑的合成字段，覆盖缺项、重复、窗口与任务不符、倍率、横向溢出、内存、异常退出和日志等情况。可用 `python.exe -B -X utf8 -S "$qa/measure-controls.py" controls-recheck` 复跑，无需启动应用。

## 新旧测试脚本的核验

[第一版工具](audit-v1/verify.py)保留 R401 的实际执行指纹。当前版本按冻结清单中首问、主备与共用脚本的 SHA-256 组合识别清理策略。R3 和 R401 的原始回环测试不包含尝试次数字段。使用有界重试的新测试还要求清理次数为 1 至 5 的整数，检查执行后的脚本摘要以及独立临时目录中是否残留测试档案。两版脚本不能混拼。汇总阶段逐项复核，新版另列实际发生重试的次数。若脚本更改，应首先审阅改动并核对冻结清单中的文件摘要。

可分别用下列命令执行文件占用对照与核验器离线对照。前者在临时档案中实际持有合成文件，后者仅用历史证据与合成元数据。两者都不会启动应用。用新候选的物理冻结目录替代 `$trial` 即可验证其脚本。

```powershell
$trial = Join-Path $qa 'retry-isolated'
python.exe -B -X utf8 -S "$qa/retry-controls.py" --frozen $trial --name retry-repeat
python.exe -B -X utf8 -S "$qa/policy-controls.py" --frozen $trial --name policy-repeat
```

功能和性能两组都完成后，再次复核冻结文件、载荷、汇总文件、指标、原脚本指纹与报告内链接，输出构建记录副本、CSV 和简报。若有同版先前文件占用失败，可用 `--earlier` 显式加入，单独展示。

```powershell
python.exe -B -X utf8 -S "$qa/candidate.py" --frozen $frozen --installer-sha256 $sha --name candidate --combined combined-all --timing candidate-timing candidate-all
```

## 导出后离线复核

如果本次完整 25 次功能复验都在同一个分段内，可用 `audit-export.py` 核对报告、计时 CSV、汇总与静态载荷。它只读取已有证据和冻结副本。需要按同一前缀保存静态记录、构建记录、计时、汇总、报告和 CSV，例如 `r401-static.json` 与 `r401-report.md`。采用有界重试时，另需同前缀的 `-retry.json` 和 `-policy.json`。命令中 `--name` 是新的核对记录名称。

```powershell
python.exe -B -S -X utf8 "$qa/audit-export.py" --frozen $frozen --installer-sha256 $sha --tag r401 --segment r401-serial --name r401-recheck
```

[R401 串行样本](r401-cross-check.json)逐项核对 144 个 CSV 字段、8 组统计、7 个报告链接、12 个合成文档的摘要格式与压缩包验证记录，以及主备两路请求次序。脚本核对执行期留下的证据，不会再启动应用或重新生成文档。对于新脚本，另外统计档案移除次数分布，核对实际运行的三个脚本与 Windows 文件锁对照的摘要一致。

## 如何阅读证据

| 文件 | 内容 |
| --- | --- |
| `summary.json` | 源码和输出组摘要、安装器与应用摘要、工具指纹、状态、逐次结果、原目录复核。只有退出码 0 且状态为 passed 才算该段通过。 |
| `verification.json` | NSIS 中唯一有效 7z 载荷的偏移、长度和摘要，静态提取与构建解包目录逐文件比对，PE 版本、架构、签名、时间戳、语言文件与 ASAR 校验。ASAR 内 `out/` 逐项核对内容和文件集。 |
| `<轮次>-<场景>.json` | 点击断言数、进程退出码、日志检测计数、必要合成请求路径、首问生成的 DOCX 内容摘要及 ZIP 结构核验。耗时包含复制与测试进程，不能作为冷启动性能。 |
| 聚合文件 | 仅汇总同一候选、连续且不重复的成功分段，包含段摘要。它不验证签名，也不能替代独立保存的构建清单和原始证据。 |

`local-launch.cjs` 仅在运行测试的 Node 进程加载，核对所启动的程序、调试端口及独立档案路径，给 Chromium 添加本地代理和域名解析限制。测试脚本和应用均原样复制并验摘要。首问使用本机合成服务，生成 Word、核对摘要并在界面预览。备用线路使用主请求一次失败、备用请求一次成功的本机服务，测试原句和会话路由。原始控制台、报告、截图、文档和档案均只保存在临时目录或内存中。导出仅保留受限字段，检查常见密钥格式、合成凭证、授权头、带签名参数的 URL、消息体和绝对本机路径。检测是启发式的，不能证明任意格式的隐私数据都能识别。应用自带更新检查可能产生网络拦截消息，`networkBlockMessages` 仅统计相关日志，未执行操作系统级网络审计。

## R3 对照与验收边界

首次短路径别名方案出现 IPC 来源不受信，保留了[首次失败](r3-selftest-1/summary.json)。改用真实的短临时路径，未放宽应用 IPC 判定。第 2 次确认临时路径可用，第 3、4 次加入 Chromium 启动限制并验证分段。第 5 次补充转义 JSON 检测后，出现[主备切换 6 项检查完成但进程退出 1](r3-selftest-5/1-failover-loopback.json)，判为失败。因当时未保存原始错误，只能定位到检查完成之后。第 6、7 次增加无敏感数据的错误分类，并单进程顺序执行，用于验证最终脚本。见[两段汇总](r3-final-pair.json)、[首段](r3-selftest-6/summary.json)、[续段](r3-selftest-7/summary.json)与[离线反例](r3-controls-final.json)。

反例工具仅面向留有 `inputs.json` 与 `dist` 的同版冻结目录，输入一份已通过的第一轮分段，运行时不启动 Electron。

```powershell
python.exe -B -X utf8 -S "$qa/selftest.py" --frozen $frozen --segment candidate-first --name controls-first
```

[并发调查](r3-exit-probe-1/summary.json)另跑 3 轮首问和主备共 6 次，6 次都通过，未自然重现第 5 次自检的退出异常。这些调查轮次不并入正式分段汇总。

[文件占用对照](r3-cleanup-control.json)会额外打开一次本机合成服务应用，在新生成的独立测试档案内持有一个全新的临时文件直至测试进程退出。实际观察到 6 项界面检查完成、无界面断言失败，随后清理返回 EBUSY、进程退出 1。脚本正确将该次桌面测试记为失败。文件占用可以产生此前的退出表现，尚不能证明早期自然样本的具体原因。此对照仅用于定位测试退出问题，不能计入桌面通过次数。

```powershell
python.exe -B -X utf8 -S "$qa/cleanup-control.py" --frozen $frozen --manifest $manifest --segment candidate-first --name cleanup-first
```

本组不覆盖安装后程序、签名与时间戳合格性、升级、回滚、真实模型服务、外部 CI、真实用户验收或屏幕缩放矩阵。所有现有 R3 记录只用于脚本自检。
