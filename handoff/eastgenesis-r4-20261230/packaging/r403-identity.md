# R403 安装包身份和更新检查

**本地 Windows x64 测试包已核对身份，更新清单未通过。** 本轮没有安装、升级、签名、公证或发布。Mac 仅核对了项目里的目标配置，未生成或运行 Mac 应用。[原始身份检查](r403-identity.json)与[静态提取](r403-static.json)指向同一份安装器。

## Windows 实物

安装器 **EastGenesis Setup 0.1.9.exe** 共 146,723,950 字节，SHA-256 为 `47e1ceff18b1cdf59da0f8ccb0a32f121e869060d9798db36d5c75b3736508fd`。本地 QA 目录为 `%TEMP%\eg4-r403qa-package\dist`。版本号不唯一，复验需同时核对摘要。

| 项目 | 安装器 | 解包应用 |
| --- | --- | --- |
| 文件名 | EastGenesis Setup 0.1.9.exe | EastGenesis.exe |
| PE 类型 | 0x14c，32 位安装外壳 | 0x8664，64 位应用 |
| 产品名 | EastGenesis | EastGenesis |
| 文件版本 | 0.1.9 | 0.1.9 |
| 产品版本 | 0.1.9 | 0.1.9.0 |
| 代码签名与时间戳 | 均无 | 均无 |

安装器与应用都附有 EastGenesis 产品名。应用产品版本有末尾的第四段 0。包内 `app.asar/package.json` 的版本为 0.1.9，产品名为 EastGenesis，内部包名为 `caogen`，入口为 `./out/main/index.js`。打包后的主进程设置应用名为 EastGenesis，用户数据默认放在 Electron 的 appData 目录下的 `CaoGen` 子目录，可由 `CAOGEN_USER_DATA_DIR` 覆盖。更新器缓存名为 `caogen-updater`。[运行时路径设置](../../../src/main/app-runtime-paths.ts)对应源码第 5 至 6 行。

[构建配置](../../../package.json)第 184 至 185 行声明 `com.caogen.app` 和 EastGenesis。此次包内 package.json 不含 build.appId，也没有两个正式发布来源字段。尚未检查安装后快捷方式、系统应用标识、注册表路径或卸载项。不能从产品名推断这些值。NSIS 配置允许更改安装目录并声明卸载时保留用户数据，[卸载脚本](../../../resources/installer.nsh)另有交互确认和占用时恢复流程，均未做系统级实操验收。

## 更新清单为何未通过

[项目原始校验器](../../../scripts/validate-windows-update-manifest.mjs)与依赖脚本均按冻结摘要核对后在独立临时目录执行。实际检查的目标是本地 QA 原始 dist。另建临时对照目录，只为同一份安装器字节使用清单名。两个目录中 latest.yml 内容一致。

| 检查 | 原始目录 | 临时对照 |
| --- | --- | --- |
| latest.yml 的 path 与文件 url | EastGenesis-Setup-0.1.9.exe | EastGenesis-Setup-0.1.9.exe |
| 磁盘文件名 | EastGenesis Setup 0.1.9.exe | EastGenesis-Setup-0.1.9.exe |
| 字节长度和 SHA-512 | 独立复算均相符 | 均相符 |
| 校验器退出码 | **1，找不到清单指定的文件** | 0 |

原始目录没有改名、补文件或修改清单。[复核脚本](identity.py)保留原始失败，汇总退出码为 2。对照只说明本目录的文件名差异足以导致失败。未测试网络更新，也未据此推断外部发布系统如何命名文件。正式发布前需从正式构建产出完整的安装器、更新清单和配套文件，按实际交付文件名重新检查，再单独验证签名、安装和升级。

### 本地命名和下载路径

[第二个临时对照](r403-update-names.json)保留带空格的安装器名，只将临时清单的 `path` 和 `files[0].url` 改为相同的带空格名称。安装器摘要不变，项目原始校验器退出 0。两组对照均未写回原目录。原始检查仍记为失败。

| 检查对象 | 复核结果 |
| --- | --- |
| 打包工具 | 使用冻结目录的 app-builder-lib 26.15.3 计算文件名并在内存中生成清单字段。同一份输入选择项目所用 GitHub 配置时，文件名改为连字符。选择 generic 的对照保留空格。两组大小和摘要均相同。 |
| 项目发布检查 | [安装器名函数](../../../scripts/lib/update-manifest-common.mjs)第 95 行和[正式文件清单](../../../scripts/lib/release-platform-matrix.mjs)第 258 至 260 行均使用空格。此次直接调用两个函数核对期望名称。 |
| 签名检查的前提 | [签名校验源码](../../../scripts/validate-windows-signing.mjs)第 60 至 82 行和第 181 至 188 行同时检查构建日志、磁盘名称和清单中的两个名称。只将安装器改为连字符仍不满足这些要求。本地 QA 目录也没有正式构建日志。此项仅查阅代码，未执行签名验收。 |
| 更新器的路径计算 | 已核对包内 electron-updater 6.8.9 的 GitHubProvider.js、Provider.js 和 util.js 与测试所用文件内容相同。对原清单与带空格的临时清单分别运行离线路径解析，安装器均为 `EastGenesis-Setup-0.1.9.exe`，差分索引均为 `EastGenesis-Setup-0.1.9.exe.blockmap`。 |

下一版应同时验证本地安装器和发布资产的名称映射，检查安装器与差分索引，再用签名候选独立验收升级。上述[离线脚本](update-names.py)只使用未连接网络执行器的解析器及虚拟域名。没有上传文件、查询远端资产、下载更新或验证差分升级。

## 各平台声明与验证范围

| 目标 | 仓库声明 | 本轮证据 |
| --- | --- | --- |
| 本机 Windows QA | [隔离构建](package-only.py)指定 win、nsis、x64，不发布、禁用签名与依赖重建 | 本机生成安装器，静态提取 437 个文件并核对 184 个编译输出和 4 份语言资源 |
| Windows 预览与正式版 | [预览配置](../../../electron-builder.windows-preview.cjs)使用单独的 unsigned-preview 命名，关闭签名与发布。[正式配置](../../../electron-builder.release.cjs)要求签名 | 本轮使用 QA 打包命令，没有执行这两条完整流程 |
| macOS 基础与预览 | [基础配置](../../../package.json)第 306 至 307、382 至 395 行声明最低 14.0，x64 的 DMG 和 ZIP。[预览配置](../../../electron-builder.macos-preview.cjs)为 x64，明确关闭签名与公证 | 仅核对声明。本轮 dist 没有 Mac 产物 |
| macOS 正式版 | [构建入口](../../../package.json)第 114 至 115 行分别提供 x64 和 arm64。[正式配置](../../../electron-builder.release.cjs)要求代码签名、强化运行时和公证 | 仅核对声明。两种架构的构建、启动、权限、签名和公证均待验 |

本机功能组使用安装器静态提取内容的临时副本和合成回环服务。启动计时组使用逐文件匹配的解包应用副本、临时用户目录，禁用 GPU 并保留系统缓存。这些检查覆盖解包后的应用行为，不能据此认定安装器可执行、真实账号可用、用户数据可迁移或自动更新成功。
