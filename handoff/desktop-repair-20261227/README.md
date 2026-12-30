# 桌面简化与组件统一 · 第一批复验

2026 年 12 月 27 日，Windows x64，EastGenesis 0.1.9 源码候选。使用独立构建目录和临时用户配置，所有任务、文件和模型响应都是本机合成数据。没有签名、生成安装包、发布或修改用户配置。

[修复报告](../../docs/EastGenesis-桌面简化与组件统一首批修复-20261227.md) · [上轮审查证据](../design-system-recheck-20261227/README.md) · [回退包](desktop-patches.zip) · [应用说明](source/patches.md)

## 从实屏看变化

| 操作 | 修前 | 修后 |
|---|---|---|
| 启动后按一次 Tab | [停在配置](desktop/before-keys/intro-tab-1.png) | [到达跳过](desktop/keyboard-current/intro-tab-1.png) |
| 打开命令面板后按 Tab | [旧焦点](desktop/before-keys/cmd-tab-1.png) | [到达新建会话](desktop/keyboard-current/cmd-tab-1.png) |
| 连接后写任务 | [旧首页](desktop/before-session/home-enabled.png) | [新首页](desktop/light/home-enabled.png) |
| 收到回复再写追问 | [发送落在窗口外](desktop/before-session/answer-enabled.png) | [直接继续](desktop/light/answer-enabled.png) · [深色](desktop/dark/answer-enabled.png) |
| 窄窗 | [原独立窗](desktop/before-session/detached-narrow.png) | [独立窗](desktop/dark/detached-narrow.png) · [主窗](desktop/dark/chat-360.png) · [抽屉](desktop/dark/drawer-360.png) |

[切换两家模拟厂商](desktop/routes/two-providers.png) · [运行中补充](desktop/queue/running-save.png) · [手动继续](desktop/queue/manual-pending.png) · [加入两个文件](desktop/queue/attachments-360.png) · [设置目录](desktop/settings-light/directory-360.png) · [设置详情](desktop/settings-light/tab-general-360.png) · [重启后英文](desktop/pilot/english-general-360.png) · [手动打开成果](desktop/panels-light/tabs-360.png)

## 离线复算

在本目录运行以下命令。前两条分别输出控件和桌面结果，不会启动 Electron。第三条完整保留上轮评分逻辑，预期退出码为 1。

```powershell
node ./repro/score-controls.cjs .
node ./repro/score-desktop.cjs .
node ./repro/check-results.cjs .
```

- [组件复算](results.json)沿用 36 项、24 项和 9 项三组，按组对照 [R4](prior-r4.json)。[旧脚本原样输出](raw-results.json)中的 previous、说明和判断基准沿用历史版本，以本次实测数据为准。旧脚本将 `useState<EGApprovalStatus>` 的类型参数匹配成第 16 种组件，导致 #33 失败。新的判断以 [TypeScript 语法树清单](source/summary.json)的 egExports 和 [20 组实测](controls.json)为准，按名字核对 15 种控件。补充核对 #9、#11 每个结算场景都保留且只保留一个“查看差异”。仅 #33 结论发生变化。
- [桌面检查](desktop-checks.json)按 [旧桌面检查](../design-system-recheck-20261227/desktop-checks.json)的操作目标调整。首答默认收起成果后，改为主动打开并在 6 种宽度分别检查两层页签和返回。窄窗抽屉打开时，背景发送不可点击符合预期。几何为内容视口 CSS 像素，测到命中不等于已经发送。独立窗在输入为空时重新填入同文案，未断言两窗自动同步。
- [构建记录](build.json)、[7 条命令](scripts-checks/runs.json)、[审批回调](scripts-checks/approval.json)、[40 组字段](scripts-checks/fields.json)、[变动文件](source/manifest.json)、[补丁验证](source/verification.json)分别记录源码、检查与回退。原生控件[逐项](source/controls.csv)、[逐文件](source/files.csv)、[组合控件](source/composites.csv)均为源码声明。输出中的历史文件名和可选截图名不等于本次选入的文件，原始 JSON 保留全部量测，截图只收录代表场景。
- [开发样板](desktop/controls/card-360.png)的拒绝和允许使用本地回调。测试中未对真实任务批准、拒绝或执行操作。仅评估 360 宽停止按钮是否能命中，未按下停止。已实际按下保存补充，手动模式只提交一次本地模型请求。用户组合输入只以合成事件和中文文本插入测试，读屏仅核对 Chromium 可访问性树。

## 在临时副本复跑

使用相同版本的项目依赖，准备独立的 `prod` 和 `dev` 两个项目副本。仅复制构建输入和依赖，勿带入原会话、用户数据或凭证。将本目录 `repro` 下的脚本放在两份副本根目录。各输出目录必须尚不存在。Windows 下按前台、串行方式运行，避免其他窗口取得焦点。生产构建在 prod 副本运行，开发监听仅在 dev 副本运行。后者有两项测试会触发临时样板文件的修改时间变化，保持内容不变。

```powershell
# 在 prod 副本
pwsh -NoProfile -File ./record-build.ps1 ../check
node ./component-audit.cjs ../inventory
node ./verify-components.cjs ../components
node ./edges.cjs ../edges
node ./production.cjs ../production
node ./keyboard-production.cjs ../keys
node ./narrow-shell.cjs ../narrow
foreach ($theme in 'light','dark') {
  node ./enabled.cjs "../$theme" session $theme
  node ./expanded-settings.cjs "../expanded-$theme" shell $theme
  node ./surface-audit.cjs "../settings-$theme" shell $theme
  node ./panels.cjs "../panels-$theme" session $theme
}
node ./routes.cjs ../routes session light
node ./queue.cjs ../queue session light
node ./pilot.cjs ../pilot shell light
node ./pilot.cjs ../pilot-dark shell dark
# 在 dev 副本
Set-Location ../dev
node ./dev-probe.cjs ../entry-first entry.cjs
node ./dev-probe.cjs ../entry entry-focused.cjs
foreach ($case in 'layers-front','layers','dialogs','focus-trace','preferences','controls') {
  node ./dev-probe.cjs "../$case" "$case.cjs"
}
node ./dev-probe.cjs ../chain-360 user-flow.cjs 360
node ./dev-probe.cjs ../chain-1320 user-flow.cjs 1320
```

新采集时，单独建立一套与本目录同结构的证据。`result.json` 对应根目录同名用例，components 改名为 component，production 的 `electron.json` 对应 `production-current.json`，keys 对应 `desktop/keyboard-current`。其余桌面观测按用例目录存放。更新源码统计和构建指纹后再评分，避免混用不同版本。

## 异常与范围

- 第一次窄窗探针沿用常驻侧栏的旧选择器，改为从抽屉入口打开再关闭。第一次英文复验在 600 和 360 宽只采到目录，增加点击“通用”后重新采集，确保详情有实际控件。
- 首次附件选择两个会话目录外文件，等待附件卡片时超时。新用例明确检查越界拒绝，随后从一次性会话目录加入两个文本并移除。窄窗补充动作允许换行，按两个矩形是否相交判断，不能只比较横坐标。
- 开发调试入口的两次文件监听场景各记录一条 React 重复 createRoot 警告，重载、开关和监听仍能恢复。见 [layers](layers.json) 和 [layers-front](layers-front.json)。[弹窗记录](dialogs.json)中提交按钮结算消失后焦点回到 BODY，关闭差异和删除弹窗的逐层回焦通过。
- 构建有分块大小和静态与动态导入混用的提示。补丁保留一处样式文件末尾空行，详见应用说明。没有将测试目录、用户数据和真实连接信息打入源码补丁。
