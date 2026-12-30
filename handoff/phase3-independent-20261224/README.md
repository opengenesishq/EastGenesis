# EastGenesis 0.1.9 独立复验与桌面改版资料

2026 年 12 月 24 日 · 仅项目内部 · **No-Go，暂缓正式发布**

建议先看[桌面版全布局改版计划](../../docs/EastGenesis-桌面版全布局改版计划-20261224.md)、[独立复验与发布裁决](../../docs/EastGenesis-Phase3-独立复验与发布裁决-20261224.md)和[下一步整改与验收任务书](../../docs/EastGenesis-Phase3-下一步整改与验收任务书-20261224.md)。根目录的图文版可直接离线阅读，成果预览和示例操作没有接入真实产品。

## 1. 证据怎么读

| 结论 | 文件 | 使用边界 |
|---|---|---|
| 源码与包身份 | [build.json](build.json)、[identity-check.json](identity-check.json)、[authenticode.json](authenticode.json) | 1,917 份输入及预览比对。原生签名状态独立判断 |
| 原脚本 | [review.json](review.json)、[release-replay.json](release-replay.json)、[retest.json](retest.json) | 48/48、24/24 和分项检查。模拟签名只验证脚本 |
| 独立子进程 | [runtime.json](runtime.json)、[runtime-details.json](runtime-details.json) | 对照原命令与 Electron 子脚本，含授权断言未到达的位置 |
| npm 完整入口 | [confirmed-main.json](confirmed-main.json)、[confirmed-groups.json](confirmed-groups.json) | 主命令只到 baseline。后 66 组独立运行 54 组通过。这两份为补齐项目和标准目录后的统计口径 |
| 原桌面与 Office | [desktop.json](desktop.json)、[office-results.json](office-results.json) | 原任务用例 4/5。修改后的隔离对照三轮有真实 DOCX 和预览 |
| 重启续聊 | [reopen-results.json](reopen-results.json) | core 是四个主要样本。comparisons 和 supplemental 分开放置。首次设置超时不计路由成功或失败 |
| 双窗与审批 | [twin-results.json](twin-results.json)、[pending.json](pending.json) | 前者真实双窗、串行审批、磁盘计数。后者真实权限处理和三份状态，传输模拟 |
| 恢复时序 | [registry.json](registry.json)、[store-races.json](store-races.json) | 注册表与模拟引擎。真实 store 和模拟 IPC。显示异常不能证明重复执行 |
| 权限和凭据 | [audit.json](audit.json)、[key-state.json](key-state.json) | 真实临时审计文件、模拟授权与效果故障。模拟存储访问计数无真实密钥 |
| 扩展校验 | [gates.json](gates.json)、[windows-paths.json](windows-paths.json) | 发布逻辑只使用隔离文本，Windows 路径检查只用合成样本 |
| 分离诊断 | [diagnostics.json](diagnostics.json)、[controls.json](controls.json)、[context-control.json](context-control.json)、[office-tail.json](office-tail.json) | 短路子命令另跑及替代启动、路径、目录联接对照。首次环境不全的对照只用于定位，未计入 66 组结论 |
| 桌面现状与设计 | [实测](layout/measurements.json)、[临时高度对照](layout/height-control.json)、[设计示例](layout/proposal/mock-tests.json) | 前两份为隔离产品预览，最后一份为原型几何和本地交互检查，不参与发布计数 |

`screens/` 保存 7 张经过筛选的真实合成会话截图。`layout/` 保存现有页面和临时高度对照，`layout/proposal/` 是拟议新界面。可比对 `screens/reopened-main.png` 及 `screens/reopened-task.png`，再看 `layout/result-1320.png`、`layout/bounded-1320.png` 与 `layout/proposal/stage-report-1320.png`。

仅以上索引与交接清单内的数据用于本轮结论。项目本地同目录若有较早试跑摘要，例如 `separate-npm.json`、`signatures.json` 或逐轮驱动记录，保留原样，未纳入正式统计。曾补齐缺少的品牌文件和 Windows 标准目录，最终品牌、基础工作台、首问切备组均通过。

## 2. 复跑条件

- 使用 Windows x64 测试机和新的短路径临时目录。测试时 Node.js 24.21.0、Electron 44.4.5，项目锁定依赖已存在。下列命令只在一次性项目副本执行。仓库源码、依赖、原始用户目录、个人数据、应用包、临时日志和签名材料均未随交接包提供。
- 用同一基线准备 `project`、`clean`、`confirmation` 三个项目副本。可选 `regression` 只跑定位实验。复制源文件、根目录说明、`.github`、`.signpath`、测试夹具和必要依赖。原测试引用 `test-results/phase2-review-20261224/{review,release-replay}.cjs` 和 `test-results/p0-review-20261217/ledger-next/{recheck,mock-signing}.cjs`，按原相对位置带入。勿带个人配置、账号和密钥。测试用独立用户目录，禁用真实厂商调用和外部发布。
- 将 `repro/` 下各同名目录中的脚本放入对应副本根目录。`EG3_ROOT` 指向这几个副本共用的临时父目录，`EG3_REPORTS` 指向一个新建、空白的输出目录。驱动还会在临时父目录的 `logs`、`tmp` 和副本的 `test-results` 写入运行记录。重复实验用新目录保留旧证据。不要把原项目、原凭据目录或原证据目录当输出位置。
- 在 `project` 编译，将完整的新 `out` 复制到另外两个副本。打包机的 `clean/node_modules` 应使用实际文件。构建使用 `--dir` 和 `--publish never`，不生成正式安装器。既有 `dist` 的原始静态检查如需复跑，须另用对应实物的只读来源副本，记录摘要。缺少实物时明确注明未验证。

## 3. 复跑命令

以下命令按副本分组。PowerShell 中逐条记录 `$LASTEXITCODE`。源探针的标准输出为 JSON，退出 1 通常表示至少一项行为与预期不符，运行错误要另查。不要将原始日志、临时用户目录或完整请求写入交接包。

### project

```powershell
node node_modules/electron-vite/bin/electron-vite.js build
node test-results/phase2-review-20261224/review.cjs
node test-results/phase2-review-20261224/release-replay.cjs
node registry.cjs
node store-races.cjs
node pending.cjs
node audit.cjs
node key-state.cjs
node gates.cjs
node windows-paths.cjs
```

`gates.cjs` 限定 0.1.9 的临时文本夹具和原隔离模拟验签器。不能对正式包使用模拟验证。代码入口在新版本有变动时保持断言意图，更新夹具并记录差异。

### clean

```powershell
node node_modules/electron-builder/cli.js --win --dir --x64 --publish never --config electron-builder.windows-preview.cjs --config.directories.output=candidate
node labs.cjs retest
node labs.cjs runtime
node labs.cjs desktop
node labs.cjs restart ok-click3 ok-enter3 limited-click4 limited-enter3
node labs.cjs restart-retry fixed-click3
node labs.cjs extra expiry-click1 within-click2 within-click3
node labs.cjs twin 2 4 5
node labs.cjs office
node layout-test.cjs layout-v1
node layout-flex-test.cjs flex-v1
```

`labs.cjs` 汇总的是子命令结果，外层退出成功并不代表每个子测试成功。以生成 JSON 中的 `code`、`checks` 和实际文件证据为准。`restart.mjs` 要求同一临时目录中已有 `candidate/win-unpacked`，以 `node restart.mjs ok-click3` 方式可单跑。`twin-reopen.mjs`、`twin.mjs` 与 `office.mjs` 需要 `--artifact candidate/win-unpacked` 及相应的 `TWIN_ITERATION` 或 `OFFICE_ITERATION`。两窗测试仅在隔离临时目录对合成命令作出模拟用户操作。

`reopen-results.json`、`twin-results.json`、`office-results.json` 是筛选后的归档。独立复跑时按模式读取 `test-results/route-*/latest.json`、`twin-*/latest.json`、`office-*/latest.json`。对照同会话、终态、两端请求增量、消息标记、待办、落盘次数和窗口截图。早期补充观察保留在归档内，复跑以本轮主样本入口为准。

布局测试将采样写入副本的 `test-results/layout-scan/measurements.json` 和 `test-results/layout-flex-control/measurements.json`。布局驱动退出 0 只代表采集完成。比较 `.workbench-primary`、`.composer-input` 和 `.composer-send` 的坐标及可见宽高，再核对截图。CSS 裁切推算不识别所有覆盖层，正式验收须再做实际点击。高度对照仅在临时窗口插入并撤回样式。

### confirmation 和可选定位

```powershell
node npm-test.cjs confirmed-main
node confirm.cjs confirmed-groups
node office-tail.cjs office-tail
```

前两个入口分别调用 npm 的 test 和逐组 run。`confirm.cjs` 在交接副本中将硬编码截图路径的保护检查改为从原快配脚本提取路径，避免携带开发机目录。保持原 66 组子命令不变。最后一个入口单独复验 Office 组已失败的第二个子命令。

如需还原诊断实验，在另一个名为 `regression` 的临时副本中依次运行 `node diagnostics.cjs diagnostics`、`node repeat.cjs controls`、`node context.cjs context-control`。会在该副本生成带 `independent-` 前缀的测试变体。主回归以未修改脚本为准。

## 4. 验收边界

所有桌面服务请求都使用本机模拟服务。原生符号链接测试权限、两套引擎真实端到端、真实并行挂起、相反审批竞争、真实签名与安装升级、异常恢复和新界面实装仍待验证。交接材料没有授权变更版本、使用付费服务、提权、签名或分发。
