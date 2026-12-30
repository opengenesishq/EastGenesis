# R404 对话入口、查找与双语可视化

对照 [R403 验收项](../../handoff/eastgenesis-r4-20261230/next.csv) 和[旧探针说明](../../handoff/eastgenesis-r4-20261230/ui-probes/README.md)。UI-01 至 UI-04 仍保留原验收要求。以下只覆盖离线渲染组件。

## 两处产品修改

[对话查找](../../src/renderer/src/components/conversation-find.tsx) 过去只查通知原文，英文界面实际展示译文。现在按界面语言选择同一字段，没有译文时沿用原文。打开查找后切换语言，计数、摘录和高亮会重新计算。私有思考与工具参数仍不进入查找。

同一行修订前后，消息 ID 和关键词可以都不变。旧高亮只看行是否仍挂载，导致可见文字变为链接地址后高亮失效，反向修订时又一直提示仅源码命中。现在监听选中行的文本与节点变化，原范围失效时重建命中，并在当前行可见时展开相应内容。滚离后在别处阅读，后台修订不带走阅读位置。

[内联可视化](../../src/renderer/src/components/InlineVisualization.tsx) 补齐英文的折叠标题、参数重置、图表空态、地图坐标、无障碍名称、解析及计算错误和修订草稿。模型原文、数值、表达式、变量名和规格原样保留。切换语言只更新反馈，已生成的草稿保持原文。修改仍由原任务草稿入口接收，用户确认后才能发送。共享解析器未改，已知诊断在组件中转换，新增或未知错误保留原消息。

## 同一组反例

[独立探针](../../scripts/verify-r404-discovery-translated.mjs) 使用 360 × 680 英文深色紧凑主窗的 244 条消息，以及 720 × 770 中文浅色舒适独立窗的 100 条消息和 1.25 倍对话字号。每个窗口内均切换语言。受控对照只从本地 Git 对象 `35bf3d6bed863d156edeca05fb42afaf7f6540ac` 读取上述两个组件，其他模块、输入和断言均相同。它不等同于整仓 R403 实测。

| 检查范围 | 两个旧组件 | 两个新组件 |
| --- | ---: | ---: |
| 英文主窗 | 23/46 | 46/46 |
| 中文独立窗 | 39/46 | 46/46 |
| 两窗同一反例集 | 62/92 | 92/92 |

先行 72 项依次测得 50/72、只修查找后 61/72、两项修复后 72/72。后加 20 项包括只换文字节点、手动滚离、重新查找、浏览器无障碍树、错误中的变量名与数量限制。上表已含先行 72 项。旧组件的失败退出码为 1，完整观察值保留在 `samples[].checks`。草稿、模拟剪贴板、私有推理、Ctrl+F、重绑 Control+Alt+9 和 Esc 均有独立断言。

## 历史条件和本轮覆盖

| 条目 | 入口 | 本轮观察 | 边界 |
| --- | --- | --- | --- |
| UI-01 | `layout` | 23 场景 318/318。带附件追问入口初始可见 9/9，聚焦后可见且草稿未变 15/15，阻止原因及首条审批各 12/12，停止 15/15 | 原预览脚本和源码样式。未执行构建样式 |
| UI-02 | `filters` | 360 × 540 中英文分别覆盖深色紧凑、浅色舒适。112/112。五类都无需先滚动，页面点击、Tab 与 Enter 可到达，返回和重新挂载保留四行草稿，发送零次 | 真实 App、设置页、内存存储。重挂载不代表 Electron 重启 |
| UI-03 | `find` | 101/101，44 帧。任务说明、有效及无效可视化折叠命中，Markdown 源码第 5、7 行，精确复制、隐私与焦点恢复 | 原断言，替代数据 |
| UI-03 | `history`、`tall` | 各 234/234、112 帧。长消息和超高消息定位末行，宽表与代码局部滚动，100 → 101 条切换、244 条虚拟列表、阅读位置与跟随最新 | 原断言，替代数据 |
| UI-03 / UI-04 | `translated` | 上述 92 项。两语言分别验证动态修订、草稿、诊断和无障碍名称 | 只观察浏览器无障碍树，未调用系统读屏器 |

UI-01 和 UI-02 在这些条件下未复现旧缺陷，未改输入器、附件区域或厂商筛选实现。UI-04 的首启、路由、系统权限、全局快捷键、安装包语言资源及真实读屏仍待逐页实测。实体触控、操作系统缩放、输入法候选栏、安装版、真人和正式发布不在本轮范围。

## 夹具及完整性

[附件适配器](../../scripts/verify-r404-discovery-layout.mjs) 在独立目录沿用 [R403 适配](../../handoff/eastgenesis-r4-20261230/ui-probes/run.cjs)，为 Vite 的工作线程 URL 加载资源，去掉元数据中的查询后缀，按现行预览回执补会话、附件哈希、数据分级、纳入决策和摘要字段。两个阶段分别校验 SHA-256。[旧探针说明](../../handoff/eastgenesis-r4-20261230/ui-probes/README.md) 记录第二次试跑因旧回执只通过 289/318，仓库未附该次原始日志。本轮同时检查退出码、断言、每个分类的实际数量。

| 文件 | 归档源码 SHA-256 | R403 适配后 SHA-256 |
| --- | --- | --- |
| `run.cjs` | `d7da81a0bb5b4e7692ebf8a08c34f3b9b45f9fbe9f59a247f87cebf1e85452fe` | `1c4dc7092658dd9c87e3ef3c30255913cf76109940eb0701f0c9be8365e24048` |
| `scene.tsx` | `ad6047004cf05ea096e77a8a4d982c77eb874a8931f434f7325e47d7d07ad201` | `1fd706e45c93fa094c66df68c36772c9c96ed65207ea7de4687175213b03b47e` |
| `verify-public.cjs` | `0d311650ff79dfdd9c668d61915c28b7b0298bc9aa0675d2c7c552211161bf16` | `83553a16743d234f6a37a874c3c43646ffe02e4d66158548320a54f3803c9872` |
| `verify-header.cjs` | `24b531562e78da89f6279adeff7a18969ab89b195b6ffff0a44dc91ca1e6032b` | `22b5a457866d49b21cc36682836a3cc1db34429a1f7d56144d5f581ca5382080` |
| `verify-header-tall.cjs` | `52c7fcbe599b195a94c4c1b93e82de094c8dc490e534e8eab1e484c1c3179c05` | `ff6096da21ce0adfdf3c685bc229431363aad6d30ec6d1f708d5ef7f916e3256` |

[旧长历史目录](../../handoff/agent-core-repair-20261228/ui/long/) 中缺少 `fixture-public.tsx`、`fixture.tsx`、`fixture-tall.tsx`。[归档核验](../../scripts/verify-r404-discovery-archive.mjs) 先校验原三份脚本及工作线程适配后哈希，再将运行环境切换为离线页面和管道，保留原场景、时限和断言。缺失夹具的旧哈希取自 [R403 清单](../../handoff/eastgenesis-r4-20261230/ui-probes/r403/runs.json)，随替代夹具的实际哈希及断言片段哈希记录在 `fixture` 字段。`replacementFixture` 恒为真。

[新消息输入](../../scripts/verify-r404-discovery-history.mjs) 保留旧标记位置、100/101/244 条边界和窗口参数。按 360、1320、320、720 像素顺序，长消息实测高度为 1209、1209、1428、1209 像素，超高消息为 4613、4613、5460、4613 像素。旧报告的首个长消息和超高消息分别为 1004、4051 像素。输入内容与像素均不作原版等价声明。

## 运行与失败留存

在有本机无界面 Chromium、已装依赖和 Node 24.21.0 的环境中，把 `EG_CHROME` 指向 `chrome-headless-shell` 可执行文件。[串行入口](../../scripts/verify-r404-discovery.mjs) 不回退到桌面浏览器。可单独指定一项或多项，默认依次运行六项。

```powershell
node scripts/verify-r404-discovery.mjs
node scripts/verify-r404-discovery.mjs --baseline translated
node scripts/desktop-control-inventory-required.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.web.json
```

`--baseline translated` 用来复现失败。默认套件独立输出到 `tmp/r404/discovery-*/`，每项有自己的临时目录、内存档案、模型和系统操作拦截。单项总上限 180 秒，正常退出要求启动者拥有的子进程自行结束、退出码为 0，无强制结束、页面错误、请求或越权调用。汇总为 `summary.json` 或 `failure.json`，子项为 `<job>/evidence/results.json`。本机运行目录不纳入 Git。

| 本机目录后缀 | 观察 |
| --- | --- |
| `xHMN7k`、`T7EcCX` | 首轮夹具未按原流程 Esc 关闭引导，中断。第二轮只读厂商同步状态和两种存储配置缺少模拟，108/112。补回旧流程及未配置回执后通过 |
| `RviVWi` | Puppeteer 的 HTML 聚焦接口拒绝 SVG 节点。改用页面内 SVG 原生聚焦，并检查实际焦点和 `tabIndex=0` |
| `gml1d7`、`UTIrhs`、`c0Dbc8` | 先行 72 项依次为 50、61、72 项满足 |
| `o5bSdE`、`TNx85P` | 完整 92 项受控旧组件和当前组件分别 62、92 项满足 |
| `VLzRpR` | HeadlessChrome 161.0.8219.4 下串行运行六项。分别满足 318、112、101、234、234、92 项，各进程正常退出。无外部请求、页面错误和禁用调用 |

前端 TypeScript、控件登记检查和原 [内联可视化表达式检查](../../scripts/inline-visualization-required.ts) 均通过。表达式检查使用本机 esbuild 将该 TypeScript 入口打包到内存后以 Node 执行。
