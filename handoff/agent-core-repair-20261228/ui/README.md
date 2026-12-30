# 桌面窄窗、会话查找、双语与表单复验

2026 年 12 月 28 日。此处记录本轮 UI-02、UI-03、UI-04、DS-03、DS-04 的修复与独立验证。结论限定在下表场景。工作树、配置和账单验证使用合成数据与模拟 IPC。未操作真实 Git、真实连接或账号，未发送任务，未签名、安装或对外发布。

| 场景 | 本轮结果 | 实际核对 |
| --- | --- | --- |
| [窄窗桌面](electron/ds-final/electron-flow.json) | 484/484 | 360 × 540，中英各两组，深色紧凑和浅色舒适。隐藏 Electron BrowserWindow 加载隔离构建的生产 preload 和 renderer，IPC 只返回测试数据。启动、导航、活动页、草稿、厂商筛选、键盘和鼠标、重载均有记录 |
| [公开消息查找](long/final-public/report.json) | 101/101 | 已折叠正文、长行和图表源码、隐藏 URL、Markdown 语法、最后一行、精确复制、Esc 回到触发处。合成私有推理内容不可被查出 |
| [长消息](long/final-header/report.json) 与 [超高消息](long/final-header-tall/report.json) | 各 234/234 | 320、360、720、1320 px，含 100/101 条切换和 244 条消息。代码局部滚动、宽表、键盘、复制失败重试、追加消息后阅读位置与跟随末尾 |
| [路由设置与 Git 差异](language/final-layout/report.json) | 356/356 | 80 个状态，320、360、780、1280 px。中英界面、模板、解释、保存冲突、取消、路径、键盘提示与可访问名称 |
| [预设语言](language/final-presets/report.json) | 99/99 | 24 个状态，31 个内置预设，切换语言保留已输入名称和草稿 |
| [快速设置专项](forms/official-quick-final/latest.json) | 8/8 | 项目 Electron 组件脚本在 Windows 独立目录运行。模型发现、手填回退、协议、密钥隔离和高级配置接续用受控替身 |
| [连接表单](forms/final-forms/report.json) | 70/70 | 360 中文与 1280 英文。必填和错误焦点、嵌套 JSON、重复键、负预算、零预算、异步旧结果、取消与返回、保存失败重试、首启未就绪、删除确认与失效目标 |
| [用量、余额、对账](forms/ds-final-usage/report.json) | 107/107 | 真实汇总函数加合成观测。320、360、1280 px。指标未知、部分上报、明确 0、分组和导入计数、过期响应、不支持、错误重试及删除账单取消 |
| [确认框与工作树](forms/ds-final-confirm/report.json) | 74/74 | 15 次 Chromium 原生确认取消，另测模拟确认后的会话切换、检查失效、路径不符、并发防重、迟到响应。完整清单和原生输入取舍见 [逐项核对](forms/confirm-audit.md) |

## 查出的具体问题

- 连接配置的筛选栏在窄窗会被裁切。现用响应式布局排下五个筛选入口。[360 px 截图](electron/ds-final/360-zh-dark-compact-filters.png)
- 搜索曾能命中被 Markdown 隐藏的文本，却没有可见落点。只出现在公开源码的匹配会明确给出源码行号和摘要。[窄窗定位](long/final-public/narrow-source-5.png)
- 快速配置、高级配置与接入回执共用离开保护。高级配置的端点和模型输入保持焦点，键值和 JSON 半成品可以继续编辑。迟到的发现或定价结果不会替换并行修改。初次引导高级配置缺模型时原先保存后无法编辑或按 Esc 返回，[修前 4 个失败](forms/onboarding-pre/report.json)。现改为继续编辑同一条已存配置，重复保存沿用原 ID。
- 删除连接改为公共确认窗口，展示目标和影响，处理中防重，取消回到原按钮，成功后回到添加入口。[删除弹窗](forms/final-forms/test-360-zh-delete.png)
- 工作树应用前要核对当前会话、登记的两个目录、基线、检查结果及摘要与补丁的提交。旧标签的检查和报错不再带入新标签。[工作树界面](forms/ds-final-confirm/test-360-zh-tree.png)
- 用量按指标保留观测数量，区分缺失、部分上报与真实零。更改只涉及汇总、展示和交互，不改变定价、计费或持久化。[部分上报](forms/ds-final-usage/test-360-zh-partial.png)

## 证据边界

- [原长消息脚本](long/check2/report.json)有 4 项、[原高消息脚本](long/tall2/report.json)有 2 项焦点断言未通过。它们从输入框按 Ctrl+F，却强制要求 Esc 返回页头。保留原报告，新增两组回归在快捷键前显式聚焦页头，原断言未删除。公开消息专项分别验证从输入框和页头进入后的实际返回位置。每条消息仍按首处匹配定位。
- 账本收到的零与缺失可以区分。部分上游运行时仍可能把全零记录归为缺失，或将未给出的输入、输出补成零，汇总函数无法还原已被改写的原始语义。未校验真实厂商账单。
- 浏览器自动 dismiss 不能替代操作系统窗口手工 Esc、读屏、撤权和实体键盘测试。原生确认尚有 5 处仅核对代码。未覆盖全部设置的跨重启持久化、每一种高级 JSON 非法结构、系统文件选择器或真实 Git 请求。工作树页面确认不代替主进程效果审批。
- 独立快照的 node 与 web 类型检查退出 0。[构建日志](build-ds-final.log)记录 electron-vite 生产构建成功，仍有混合导入和较大分块警告。本快照不代表之后的整合版本。多份报告有交叉覆盖，不将断言数相加作为产品验收通过率。

## 复核

[摘要与校验值](final-evidence.json)记录 10 份报告、453 个源码或资源文件及 4 个构建入口的 SHA-256。复核脚本还会核对相对链接及报告内的错误和请求。请把 `$source` 指向产生这批文件的独立构建目录。其他版本重新构建后摘要通常不同。

```powershell
$d = 'test-results/agent-core-repair-20261228/ui'
node "$d/verify-report.cjs" "$source"
```

复跑连接和用量时，先将 `$d` 解析为绝对路径，切换到测试源码目录，每条命令前将 `$env:EG_TMP` 指向不同的新空目录。调用 `node "$d/forms/review.cjs"`、`node --import tsx "$d/forms/usage.cjs"` 和 `node --import tsx "$d/forms/confirm.cjs"`。Electron 入口是 `node "$d/electron/run-electron.cjs" "$source" "$newPath" candidate`，其中 `$newPath` 必须尚未创建。
