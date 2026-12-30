# EastGenesis 桌面控件整改二次独立复验

2026 年 12 月 25 日 · Windows x64 · 0.1.9 · 对照 DS-01 至 DS-08

**P0-2 仍需整改。暂缓把 EG 控件批量接入页面，正式发布仍为 No-Go。** P0-1 令牌基础保留。P0-3 的窗口高度、分栏和滚动可以继续独立开发。差异和删除已分开，正式构建也已剔除样板。当前最紧急的问题是普通开发入口打不开、页面滚不到审批区、风险显示不可信，以及弹窗改变底层首启状态。

[下一轮开发与验收任务书](EastGenesis-DS整改第二轮开发与验收任务书-20261225.md) · [证据与复跑说明](../test-results/design-system-recheck-20261225/README.md) · [逐项检查结果](../test-results/design-system-recheck-20261225/results.json)

本次核对项目中的 `test-results/design-system-review-20261225/DS-rectify-review-report-20261225.md` 及同一批源码。验收依据沿用 `docs/EastGenesis-控件统一整改与接入任务书-20261225.md`。自验报告、原有证据、产品源码及现成产物均保留。

## 1. 逐项裁决

| 编号 | 确认已修 | 本轮仍未达到的条件 |
|---|---|---|
| DS-01 入口与打包 | 正式产物没有样板，导入按钮不注册调试开关。测试预置开关后连续三轮开关，每次只有一个宿主 | 正常 DEV 冷启动快捷键、赋值和重载均无法打开。按公共入口引入按钮缺组件样式 |
| DS-02 审批 | 差异、删除、审批已拆开。过期、只读、已处理和空决定均无可用决定按钮 | 无来源、低风险、高风险均写“风险 · 中等”。等待时双击可派发两次本地回调。样板重置后仍无可选决定 |
| DS-03 键盘 | 打开后焦点进入有名称的关闭按钮，示例取消和点击遮罩可关闭 | Tab 进入背景，Esc 会跳过首启，工作台上 Esc 也未关当前弹窗。长内容操作区不可达 |
| DS-04 选择 | 默认复选和单选类型正确。受控开关左右、中心、空格均生效。数值回调保留 number | 两个下拉、首个复选、同名单选、第二个开关在样板中未保持选择。非受控开关无法保持值 |
| DS-05 字段 | 深色可读，输入本体已填满，前四个标签已绑定，点击搜索标签可聚焦 | 4 处星号对应的原生必填数为 0。错误和说明未关联到输入。前缀出现在文字右侧，点前缀不聚焦 |
| DS-06 按钮与属性 | 96 个基础组合的尺寸、短文案排布及单击通过。原生禁用与加载均无回调。显式严重级别与进度颜色一致 | 按钮、开关、多行输入、上下文条丢调用方类名。大号图标按钮宽高不等，长文案溢出，未知上限显示“正常” |
| DS-07 视觉 | 危险、文字、审批允许按钮及对象路径的对比度均改善，主题切换未改变应用底色 | 深色“仅本次”示例对比度 1.04，待审批标签 2.96。自定义强调色与界面字体未被普通 EG 按钮继承 |
| DS-08 样板 | 15 个组件全部出现，四类通知齐全。20 组首屏均未横向溢出，四个切换按钮均可命中 | 五种宽度均无法滚至审批。紧凑模式数字说明仍是原值。旧独立 HTML 仍在，未提供同源离线入口。通知未标明示例 |

八项均有可复现的未满足条件。证据脚本的 36 条检查中，15 条满足、21 条未满足，进程按设计返回 1。各检查粒度和风险不同，数字不表示研发完成比例。4.5 为原任务书中普通启用文字的建议值。

## 2. 开发入口与窄窗

使用原项目配置运行 `electron-vite dev`，Electron 44.4.5，新的隔离用户目录。记录到 Vite 客户端，首启引导已显示。

1. [普通启动](../test-results/design-system-recheck-20261225/screens/cold.png)按 Ctrl + Shift + D，宿主为 0。控制台赋值 `window.egShowcase = true` 后只有普通属性，仍为 0。重载后属性消失，再按快捷键仍为 0。360 宽赋值再按快捷键也为 0。
2. 仅在测试中于文档脚本执行前设置 true。开发模块此时加载，初始值变回 false，仍未挂载。再按快捷键或再赋值后出现一个宿主。连续三轮关闭和打开通过。[入口步骤](../test-results/design-system-recheck-20261225/entry.json)
3. `main.tsx:13–15` 要求启动时已有 true 才加载模块。`design-system/showcase-mount.tsx:56–75` 在模块加载后才注册快捷键和属性设置器，且初始化未消费首次 true。只修复了模块已加载后的切换。
4. 独立 React 载入实验保留应用令牌和原样式。从总入口或按钮文件导入，主按钮均高约 27.6、背景灰。额外显式导入 `components.css` 后恢复 32 和品牌红。[引入方式对照](../test-results/design-system-recheck-20261225/component.json)

以下为测试预置后、没有改样式时的深色舒适档。位置为渲染内容区 CSS 像素，按钮取中心点。点击尺寸查看实屏。

| 视口 | 字段列数 | 样板内容高 | 查看差异 y | 滚轮后滚动位置 |
|---|---:|---:|---:|---:|
| [1320 × 860](../test-results/design-system-recheck-20261225/screens/wide.png) | 4 | 2,520 | 1,728 | 0 |
| [1024 × 720](../test-results/design-system-recheck-20261225/screens/w1024.png) | 4 | 2,520 | 1,728 | 0 |
| [800 × 600](../test-results/design-system-recheck-20261225/screens/w800.png) | 3 | 2,488 | 1,696 | 0 |
| [600 × 520](../test-results/design-system-recheck-20261225/screens/w600.png) | 2 | 3,213 | 2,133 | 0 |
| [360 × 520](../test-results/design-system-recheck-20261225/screens/w360.png) | 1 | 4,549 | 2,854 | 0 |

**已做可撤销对照。** `showcase-mount.tsx:23` 将宿主固定在窗口内，纵向溢出计算值为 visible。360 宽滚轮与程序滚入视野均无法把审批带入窗口。仅在测试渲染器给宿主暂设 `overflow-y: auto` 后，按钮中心从 2,854 到 301，可鼠标命中。撤销后回到 2,854。1320 宽同一实验得到 1,728 → 498 → 1,728。600 宽实测为两列，单列断点是 520。正式产品没有应用诊断样式。

[原始滚轮后](../test-results/design-system-recheck-20261225/screens/wheel360.png) · [临时滚动后的审批卡](../test-results/design-system-recheck-20261225/screens/approval.png) · [差异](../test-results/design-system-recheck-20261225/screens/difference.png) · [删除确认](../test-results/design-system-recheck-20261225/screens/delete.png) · [位置及焦点记录](../test-results/design-system-recheck-20261225/dialogs.json)

## 3. 审批、弹窗与真实影响

- [无来源、高、低风险同屏验证](../test-results/design-system-recheck-20261225/screens/risk.png)使用原版 EGApproval 和合成传参。`components/Agent.tsx:94` 在非只读状态固定输出“风险 · 中等”。来源判断只控制说明段。未提供来源时也可见中等，高、低等级传值均被忽略。只传 `onDiff` 不会产生入口，当前示例实际通过 decisions 触发差异。
- 限时、仅本次、拒绝均改变演示状态，决定按钮随即隐藏。`ComponentShowcase.tsx:233–235` 的重置只修改说明。三条路径分别仍为已批准、已批准、已拒绝，按钮均为 0。[仅本次后](../test-results/design-system-recheck-20261225/screens/approved.png) · [重置后](../test-results/design-system-recheck-20261225/screens/reset-wide.png)
- 在调用方保持 pending 的合成场景双击，得到两次本地回调。另用一组故意缺失必填回调的运行时输入，按钮仍可点。后者超出正常 TypeScript 入参。未观察到真实工具执行，也没有据此推定产品存在双写。
- **首启状态被改变。** 程序只定位屏外触发按钮，再用 Enter 打开差异，未改 CSS。Tab 跳到背景“现在配置模型”，Shift + Tab 也在引导内。Esc 使引导从可见变为消失，临时存储状态从未设置变为 `dismissed`，差异仍开着。[Esc 前](../test-results/design-system-recheck-20261225/screens/active-diff.png) · [Esc 后](../test-results/design-system-recheck-20261225/screens/after-esc.png)
- 在已进入工作台的 360 宽窗口，差异及删除的 Esc 仍未关窗。删除弹窗连续三次 Tab 抵达“搜索任务与对话”。鼠标关闭后焦点落到 BODY。浅色紧凑档临时允许滚动，鼠标操作再现了同样的首启穿透。[360 操作链](../test-results/design-system-recheck-20261225/chain-360.json)
- `components/Agent.tsx:171` 在渲染时传 `containerRef.current`。首次打开时节点还没挂载，手动聚焦并不会促使陷阱重新绑定。原钩子注释要求用可响应节点变化的回调。另需管理同时存在的弹层。独立测试双层弹窗出现重复标题 ID、焦点落在下层，Esc 后两层都消失。关闭按钮有名称，弹窗本身未关联标题。当前样式表没有报告所述的 `.eg-dialog:focus-within`。
- [600 × 520 长内容](../test-results/design-system-recheck-20261225/screens/long.png)中页脚底部约为 y=1,510。正文实际高度与滚动高度均为 1,341，滚动后页脚仍不可见。禁用遮罩关闭有效，关闭未触发表单提交。

## 4. 表单和视觉复核

[输入](../test-results/design-system-recheck-20261225/screens/fields.png) · [选择](../test-results/design-system-recheck-20261225/screens/choices.png) · [通知](../test-results/design-system-recheck-20261225/screens/notice.png) · [深浅和紧凑共 20 组数据](../test-results/design-system-recheck-20261225/controls.json) · [独立组件与 96 组合](../test-results/design-system-recheck-20261225/component.json)

- `ComponentShowcase.tsx:136–172` 将两个选中值固定。请求 gpt、3 后仍为 claude、2。单选点第二或第三项仍回第一项。第二个复选可鼠标和空格切换。独立受控下拉能传回数字 2，非受控单选能互斥。`Fields.tsx:138` 将未传 checked 的开关也转为 false，指定默认选中同样无效。
- `Molecules.tsx:13–26` 的 required 只显示星号。四处有星号的实际 input 都没有 required。错误项缺 aria-invalid 与描述关联。手动把属性直接传给输入时可用。带前缀、多行和两下拉共四项没有关联标签。普通文本写入中文成功，未覆盖系统输入法合成提交。
- `Button.tsx:4` 实际有 8 种变体，含 gold。按 8 × 3 尺寸 × 2 密度 × 2 主题全测，包括原计划的 84 个组合。96 组各触发一次且高度符合令牌。原生禁用与加载为零次，单独传 aria-disabled 仍触发一次。调用类名在 EGButton、EGSwitch、EGTextarea、EGContextBar 丢失，EGInput 同时加到壳与输入。大号纯图标 32 × 40，长中文在 200 宽按钮上多出 76 像素。上下文 69%、70%、90% 和显式 crit 正确，未知上限显示“10K / 0K 正常”。
- 紧凑实高 28、28、34，样板仍写 28、32、40。旧 `design-system/control-showcase.html` 仍为 56,582 字节，SHA-256 与整改前相同。该文件未进入正式 out。样板里的“11/11 通过”等通知为静态示例，与本次测试无关。

| 普通启用态 | 深色 | 浅色 |
|---|---:|---:|
| 允许按钮 | 16.47 | 18.07 |
| 审批对象 | 14.40 | 15.88 |
| 危险按钮 | 6.16 | 4.74 |
| 文字按钮 | 18.55 | 15.74 |
| 基础按钮“仅本次” warn | **1.04** | 15.86 |
| 待审批标签 | **2.96** | 4.52 |
| 错误说明 | 5.50 | **4.13** |

取真实 DEV 计算样式，在 8 位 sRGB 中合成背景后计算亮度比。`warn` 没有独立样式，深色文字接近默认浅背景。这里的“仅本次”为基础按钮示例，审批卡的“仅本次允许”使用另一种中性样式，已达到建议值。独立设置强调色与字体变量后，组件仍读取品牌红和独立字体栈。系统偏好与真实设置页联动需要另测。

## 5. 构建、回归与发布边界

- [构建与摘要](../test-results/design-system-recheck-20261225/build.json)记录 1,916 份输入及 9 个变化文件。原项目和两个隔离副本输入一致。`npm run typecheck`、`npm run build` 均退出 0。独立构建 168/168 与工作区 out 一致。入口 CSS 与上轮逐字节一致，91 个不同令牌、128 处声明。原有混合导入和大分块提示仍在。
- 182 个普通页面 TSX 未见直接使用 EG 控件。160 个文件仍含 1,121 处按钮、输入、多行及下拉声明。主产品 `PermissionBar.tsx` 与上轮一致。组件和样板问题只作为接入阻断，不据此宣称线上审批已出错。
- [正式构建画面对照](../test-results/design-system-recheck-20261225/production-comparison.json)中，首启和新任务两页，两种主题，三种宽度。原样 9/12 完全一致，浅色新任务三组在统一输入焦点后也一致。102 组几何一致。首启遮罩后的一个侧栏前景色取样有差异。未据此认定全产品零回归。
- 品牌 7/7、工作台 10/10。原通知导航脚本仍因 `Unexpected dependency: ./desktop-window-registry` 退出 1。仅在内存补齐测试依赖后 6/6，保留原失败。[原命令与诊断](../test-results/design-system-recheck-20261225/notification-control.json)
- 此轮未重跑完整 npm test、系统读屏、真实输入法、高 DPI、macOS、真实双窗审批或厂商请求。未安装、升级、签名或发布。2026 年 12 月 24 日的 Phase 3 发布裁决继续有效，会话恢复、429 续聊、双窗审批与签名等仍需独立复验。
