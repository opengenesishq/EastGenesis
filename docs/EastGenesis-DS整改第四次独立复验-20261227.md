# EastGenesis 设计系统整改第四次独立复验

2026 年 12 月 27 日 · 0.1.9 候选 · Windows x64 · 开发样板、组件隔离测试与正式构建分别判定

**P0-2 暂缓批量接入。** 36 项既有目标满足 33 项，上次为 28 项。沿用的 24 个补测满足 15 项，本次新增 9 个边界场景满足 2 项。三组检查有交叉，不相加。首启和命令面板的 Tab 回归已在正式构建复现。P0-3 布局和现有界面修复可独立进行。正式版本继续暂缓发布。

[逐项记录](../test-results/design-system-recheck-20261227/checks.md) · [原始判定](../test-results/design-system-recheck-20261227/results.json) · [生产控件审查](EastGenesis-桌面控件与组件统一审查-20261227.md) · [下一步任务书](EastGenesis-桌面简化与组件统一整改任务书-20261227.md) · [复跑方法](../test-results/design-system-recheck-20261227/README.md)

## 1　候选与复验方法

无 Git 版本元数据。对项目源码、资源、根设计目录、脚本、包清单和构建配置共 1,915 个输入按相对路径和文件 SHA-256 汇总。工作区与两个隔离副本一致。候选摘要为 `58dcaf470ca5b572b4adb2466e875bcda915d2153cd692e5c606c79f098c48f0`。[构建与输入摘要](../test-results/design-system-recheck-20261227/build.json)

相对第三次候选变更 7 个文件，分别为 `CommandPalette.tsx`、`hooks/use-focus-trap.ts`、`design-system/components/Agent.tsx`、`Button.tsx`、`Fields.tsx`、`design-system/components.css` 和 `ComponentShowcase.tsx`。`src/main`、`PermissionBar.tsx` 与上一候选相同。`Molecules.tsx` 也未改动，既有字段关联缺陷仍在。

| 复验面 | 方法 | 结果 |
|---|---|---|
| 正式构建 | Node 24.21.0、React 18.3.1、Electron 44.4.5。独立副本执行原命令 | typecheck、build 退出 0。品牌 7/7，工作台 10/10。仍有混合导入和大分块提示 |
| 通知导航 | 原始 `node scripts/desktop-notification-navigation-required.mjs` | **退出 1**，`Unexpected dependency: ./desktop-window-registry`。只补测试替身后 6/6，仍按原命令失败记录。[对照结果](../test-results/design-system-recheck-20261227/notification-control.json) |
| 生产入口 | 比较新旧构建并对真实窗口尝试调试快捷键与赋值 | 正式包找不到样板关键标记，未注册 setter，未生成样板宿主。尚无消费方时组件类被剔除。与第三次候选同路径同摘要的文件 108 / 168，入口 CSS 字节一致 |
| 基准截图 | 首启和空主页，3 宽 × 2 色 × 2 状态 | 第一次采集等待首启跳过按钮超时，[空记录](../test-results/design-system-recheck-20261227/desktop/first-attempt.json)不计。重跑[常规采样](../test-results/design-system-recheck-20261227/production-comparison.json)原图 7/12 相同、移开输入焦点后 10/12。[延迟采样](../test-results/design-system-recheck-20261227/settled-comparison.json)原图 8/12、移焦后 12/12。102 个几何样本无差异，仅说明这些静态画面一致 |
| 开发与组件 | 独立 DEV 配置、真实键盘前台补测、Chrome 中用候选 React 组件构造边界场景 | 结果见下。涉及审批均为本地计数。没有真实工具写入、批准或外发 |
| 离线复核 | 直接从本轮 React 样板临时打包，核对哈希并用 360、1320 两宽打开 | 明暗与密度开关存在，切浅色和紧凑、打开差异及 Esc 后恢复四项。无网络外联或页面错误。[预览](../test-results/design-system-recheck-20261227/preview/controls.html) · [复核](../test-results/design-system-recheck-20261227/preview-check.json)。此页没有桌面背景层，不能替代 DEV 与正式窗口 |

## 2　三项未满足的既有目标

| 编号 | 复现及结果 | 修复判据 |
|---|---|---|
| **9 · DS-02** | 只传提交决定时，结算态收起动作。另传 `onDiff` 和允许、拒绝后，批准、拒绝、过期、失败的 4 个状态均可聚焦和点击旧提交按钮。`Agent.tsx:141–150,183–202` 的区域判定和逐按钮禁用条件不同。保护函数挡住实际提交回调 | 按状态一次性生成可用决定和只读动作。已结算或未核实只留确有意义的查看、核对。鼠标、键盘、派发与显示一致。[混合实图](../test-results/design-system-recheck-20261227/screens/edges/mixed.png) · [记录](../test-results/design-system-recheck-20261227/edges.json) |
| **14 · DS-03** | 弹窗删除确认中，前三次 Tab 都停在关闭按钮，Shift+Tab 才到删除。焦点没有进入背景，但也没有向前遍历。独立打开样板后，首次 Tab 仍在底层首启 | 正向关闭 → 取消 → 删除 → 关闭，反向相反。仅最上层处理，退出按顺序回原触发点。修后复测正式首启和命令面板。[前台入口与聚焦模拟](../test-results/design-system-recheck-20261227/layers-front.json) · [焦点过程](../test-results/design-system-recheck-20261227/focus-trace.json) · [样板焦点](../test-results/design-system-recheck-20261227/entry.json) |
| **35 · DS-08** | 10 组紧凑样本的顶部说明固定为 28 / 32 / 40，实高 28 / 28 / 34。底部高度卡正确。`ComponentShowcase.tsx:113–115,310` 有两处文案来源 | 标签、说明、实高使用同一规格。保留 5 宽 × 2 色 × 2 密度下 20 组滚动与命中测试。[尺寸原值](../test-results/design-system-recheck-20261227/controls.json) · [窄屏](../test-results/design-system-recheck-20261227/screens/controls/light-compact-360.png) |

### 上一轮已改善的部分

- 第 12、15、16、17、21、31 项本次达标。宽窄两种视口在同一挂载内连续查看两次差异、关闭、拒绝、重置、仅本次、重置、限时、重置，各次重置后 4 个操作可用。决定后仅剩只读查看入口，符合本轮口径。[360](../test-results/design-system-recheck-20261227/chain-360.json) · [1320](../test-results/design-system-recheck-20261227/chain-1320.json)
- Esc 现能按层关闭，引导和命令面板未随前景决定一同关闭。独立双层确认从 2 层退至 1 层再到 0。最后落在 BODY，原触发点回焦仍需修复。
- 开关非受控态外观恢复，数字下拉回传 number。缺回调、空白风险来源、未知等级及差异入口去重有改善。默认按钮深浅对比分别为 16.47、18.07。96 个显式组合的尺寸与点击检查通过，启用普通文字达到本次建议值。长文、图标名称、类名、ref、按钮类型及上下文边界见[组件记录](../test-results/design-system-recheck-20261227/component.json)。

## 3　接入前必须处理的补测

**DS-02　请求切换与核对。** `Agent.tsx:96–150` 保存当前实例的在途布尔量，切换标识会清除它。带标识从 A 切 B 可独立决定，调用方按 ID 写回 A 时 B 保持不变。但 A 未结算 → B → A 后，第二次点击使 `swappedA=2`。无标识仅换标题时 B 仍被锁。`verify` 在未标 `submit:false` 时占提交锁，失败状态下也无法核对。应显式区分只读与提交，要求稳定请求身份并迁移旧调用方。禁止用标题或对象显示文本猜测真实授权身份。身份未知的真实请求应可复查且禁止误提交。另验跨窗、重启和执行回执。[边界结果](../test-results/design-system-recheck-20261227/edges.json)

**DS-03 / 08　共享键盘。** `use-focus-trap.ts` 在捕获时取消所有 Tab，首尾以外无后续焦点动作。命令面板只注册了 Esc。`Agent.tsx:214,269` 还有单独的弹窗栈，样板宿主本身未接入共用键盘层。统一层级判定和回焦规则，检查原生下拉、单选组、隐藏与禁用项、空弹窗、组合输入与卸载。正式版前后对照见[上轮](../test-results/design-system-recheck-20261227/desktop/keyboard-prior/electron.json)和[本轮](../test-results/design-system-recheck-20261227/desktop/keyboard-current/electron.json)。

**DS-04　选择控件。** 受控开关可点击。当前 `checked` 缺 `onChange` 的可复现告警来自 `ComponentShowcase.tsx:186–188` 的单选示例使用 `checked + onClick`，独立复现栈指向 EGRadio。`Fields.tsx:103,113` 中把可展开属性放在固定类型之后，非类型化调用者能把两种原生类型覆盖成 text。过滤冲突运行时属性并保留键盘行为。

**DS-05　标签与真实输入。** 样板四个既有必填字段成立。带前缀、多行、模型和数字选择另有 4 个标题未绑定，3 个组标题缺少分组关联，当前计数中没有命名的样板开关。`Molecules.tsx:20–48` 复制首子项，分组时属性落到 div，无提示仍可能引用不存在的描述，调用方原描述被覆盖。应用稳定 ID，按真实控件或分组分流，合并并校验已有描述。单传子项必填时也要同步指示。[字段边界](../test-results/design-system-recheck-20261227/edges.json) · [样板字段](../test-results/design-system-recheck-20261227/controls.json)

**DS-06　禁用。** 原生 disabled、加载和布尔 `aria-disabled={true}` 均未派发。`Button.tsx:48` 只判断布尔真，字符串 `"true"` 留下可点击按钮且丢失标记。鼠标、Enter、空格各派发一次。两种真值都要阻断，显式假值保持可用。

**DS-07　主题。** 应用浅色、样板深色时错误文字 3.06，样板浅色时成功说明 3.56、金色徽标 2.68。深色样板必填星号 3.75，需与文字及原生必填同时表达。应用自定义 `#604fbf` 和 Arial 后，外部样例中的 EG 主按钮仍为 `#D60000` 与默认字体。保留品牌固定色，普通操作使用可配置配对色。四种主题组合复验实际背景。[主题采样](../test-results/design-system-recheck-20261227/preferences.json) · [用户偏好样例](../test-results/design-system-recheck-20261227/component.json)

## 4　为何与旧脚本数字不同

本次输入按[二轮原脚本](../test-results/design-system-recheck-20261227/legacy-replay.json)机械复算为 33/36，按[三轮原脚本](../test-results/design-system-recheck-20261227/r3-replay.json)为 31/36。两者均返回 1。本轮保留原始判定，另列针对同一候选的 4 处复核。[判定代码](../test-results/design-system-recheck-20261227/repro/check-results.cjs)

- 第 2、3 项改判通过。首次重载后窗口处于隐藏状态且没有按键记录。用新配置置前，逐次核对可见性、焦点、受信按键和单宿主，两宽各三轮，重载后合计 13 次快捷键事件均符合预期。快捷键后续的弹窗检查另用了聚焦模拟。更新时间戳观察到的是新文档，未证明保留页面的热替换。
- 第 9 项改判未满足。补测了只读差异与提交同时存在时的结算态。上次未覆盖这个组合，不能直接断言新版本刚引入此问题。
- 第 11 项改判通过。按业务含义区分查看与决定，已提交后保留只读查看符合要求。第 14 项继续核对完整 Tab 顺序，第 17 项只评价层数及顶层，回焦单列。

本轮同时保留[桌面定向检查](../test-results/design-system-recheck-20261227/desktop-checks.json)。其中多项针对已知缺陷，不能换算整机通过率。重新验收须在修后同一候选重新采集，不复用本轮记录充当修后证据。真实输入法、系统读屏、系统缩放、macOS、真实授权、业务恢复、安装、签名与升级均未由本轮完成。
