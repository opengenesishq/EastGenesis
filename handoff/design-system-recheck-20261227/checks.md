# 控件复验逐项结果

2026 年 12 月 27 日 · 与上一轮比较。三组检查存在重叠，请分开阅读。

主表复用原 36 项。原二轮与原三轮列均用本轮数据复算。补测单列。判定说明见 [第四次复验](../../docs/EastGenesis-DS整改第四次独立复验-20261227.md)。

## 主表　33 / 36

| 序号 | 项目 | 场景 | 上次 | 原二轮 | 原三轮 | 本次 | 证据 |
|---:|---|---|---|---|---|---|---|
| 1 | DS-01 | 正式构建清除演示入口与内容 | 通过 | 通过 | 通过 | 通过 | [build.json](build.json) · [production-current.json](production-current.json) |
| 2 | DS-01 | 冷启动后快捷键或设置开关能直接打开 | 通过 | 通过 | **未满足** | 通过 | [entry-first.json](entry-first.json) · [layers.json](layers.json) · [layers-front.json](layers-front.json) |
| 3 | DS-01 | 正常启动后连续三轮单实例开关 | 通过 | 通过 | **未满足** | 通过 | [entry.json](entry.json) · [layers-front.json](layers-front.json) |
| 4 | DS-01 | 只导入组件时无演示设置器 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 5 | DS-01 | 总入口导入的主按钮带有规定样式 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 6 | DS-02 | 差异和删除弹窗分开且取消不改变决定 | 通过 | 通过 | 通过 | 通过 | [dialogs.json](dialogs.json) · [layers.json](layers.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 7 | DS-02 | 未传风险时未默认显示中等 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) · [dialogs.json](dialogs.json) |
| 8 | DS-02 | 高低两级风险各自呈现 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) · [dialogs.json](dialogs.json) |
| 9 | DS-02 | 只读及已结算、过期等状态无可用决定 | 通过 | 通过 | 通过 | **未满足** | [component.json](component.json) · [edges.json](edges.json) |
| 10 | DS-02 | 双击待处理决定仅派发一次本地回调 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 11 | DS-02 | 三个决定路径均更新演示状态 | 通过 | **未满足** | **未满足** | 通过 | [dialogs.json](dialogs.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 12 | DS-02 | 点击重置后再次提供决定 | **未满足** | 通过 | 通过 | 通过 | [dialogs.json](dialogs.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 13 | DS-03 | 打开时焦点移入弹窗，关闭按钮有名称和正确类型 | 通过 | 通过 | 通过 | 通过 | [dialogs.json](dialogs.json) |
| 14 | DS-03 | Tab 与 Shift+Tab 不进入引导或主应用 | **未满足** | 通过 | **未满足** | **未满足** | [focus-trace.json](focus-trace.json) · [layers-front.json](layers-front.json) · [dialogs.json](dialogs.json) |
| 15 | DS-03 | 首启时 Esc 仅关闭顶层 | **未满足** | 通过 | 通过 | 通过 | [dialogs.json](dialogs.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 16 | DS-03 | 工作台内 Esc 能关闭，手动关闭后返回触发点 | **未满足** | 通过 | 通过 | 通过 | [dialogs.json](dialogs.json) |
| 17 | DS-03 | 嵌套弹层只退一层且焦点在顶层 | **未满足** | 通过 | 通过 | 通过 | [component.json](component.json) |
| 18 | DS-03 | 长文仍能看到操作且关闭不误交表单 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 19 | DS-04 | 原生复选、单选和数字回调 | 通过 | **未满足** | 通过 | 通过 | [controls.json](controls.json) · [component.json](component.json) |
| 20 | DS-04 | 受控开关左右、中心和空格可切换 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) |
| 21 | DS-04 | 不传 checked 时保持选择且 defaultChecked 生效 | **未满足** | 通过 | 通过 | 通过 | [component.json](component.json) |
| 22 | DS-04 | 样板下拉和单选可变更并保持 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 23 | DS-05 | 标签绑定、壳体聚焦和普通输入 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) |
| 24 | DS-05 | 展示必填和错误语义的输入可识别 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) |
| 25 | DS-05 | 前缀在文字前且点击可聚焦 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) · [component.json](component.json) |
| 26 | DS-06 | 全部声明的基本组合高度、内容、单击正确 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 27 | DS-06 | 原生禁用与加载不触发，按钮 ref 和 type 可达 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 28 | DS-06 | 调用方 className 能保留 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 29 | DS-06 | 未知上限时不误报正常 | 通过 | 通过 | 通过 | 通过 | [component.json](component.json) |
| 30 | DS-07 | 两色审批按钮、路径、危险和文字按钮达到建议值 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) |
| 31 | DS-07 | 全部启用按钮文案达到建议值 | **未满足** | 通过 | 通过 | 通过 | [component.json](component.json) |
| 32 | DS-07 | 样板切换未改变应用底层主题或强调色 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) · [preferences.json](preferences.json) |
| 33 | DS-08 | 15 个组件出现，四类通知，20 组首屏无横向溢出 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) · [build.json](build.json) |
| 34 | DS-08 | 样板原始滚动区域可滚动 | 通过 | 通过 | 通过 | 通过 | [controls.json](controls.json) |
| 35 | DS-08 | 密度切换后显示高度与实测一致 | **未满足** | **未满足** | **未满足** | **未满足** | [controls.json](controls.json) |
| 36 | DS-08 | 旧独立页已替换或移除 | 通过 | 通过 | 通过 | 通过 | [build.json](build.json) |

## 沿用的补测　15 / 24

| 序号 | 项目 | 场景 | 上次 | 本次 | 证据 |
|---:|---|---|---|---|---|
| 1 | DS-01 | 刷新后直接使用快捷键，未预置开关 | 通过 | 通过 | [layers-front.json](layers-front.json) |
| 2 | DS-01 | 仅加载公共入口时不注册演示且按钮样式完整 | 通过 | 通过 | [component.json](component.json) |
| 3 | DS-02 | 查看差异去重，关闭后仍有四个可用操作，且允许继续决定 | **未满足** | 通过 | [component.json](component.json) · [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 4 | DS-02 | 空字符串、纯空格来源不显示等级或风险说明 | **未满足** | 通过 | [component.json](component.json) |
| 5 | DS-02 | 未知等级与有效来源不互相矛盾 | **未满足** | 通过 | [component.json](component.json) |
| 6 | DS-02 | 缺少可选回调时无可用决定 | **未满足** | 通过 | [component.json](component.json) |
| 7 | DS-02 | 旧调用方只换对象和标题，不传 requestId 时也能切换到下一操作 | **未满足** | **未满足** | [component.json](component.json) · [edges.json](edges.json) |
| 8 | DS-03 | 前景关闭后命令面板仍留在原位 | **未满足** | 通过 | [dialogs.json](dialogs.json) |
| 9 | DS-03 | 独立确认取消时保留待办、焦点和首启 | 通过 | 通过 | [layers-front.json](layers-front.json) |
| 10 | DS-04 | 两个开关、复选、单选及两项下拉在宽窄窗口中保留 | 通过 | 通过 | [chain-360.json](chain-360.json) · [chain-1320.json](chain-1320.json) |
| 11 | DS-04 | 无只读警告，所有启用开关均响应点击 | **未满足** | **未满足** | [controls.json](controls.json) |
| 12 | DS-04 | 运行时冲突类型无法覆盖原生复选与单选 | **未满足** | **未满足** | [component.json](component.json) |
| 13 | DS-05 | 独立输入有标签，分组首项能读取必填、错误和提示 | **未满足** | **未满足** | [controls.json](controls.json) · [component.json](component.json) |
| 14 | DS-05 | 描述引用全部有效，子控件必填与星号同步 | **未满足** | **未满足** | [controls.json](controls.json) · [component.json](component.json) |
| 15 | DS-05 | 合成中文输入可提交到输入框，禁用及只读不被改写 | 通过 | 通过 | [component.json](component.json) |
| 16 | DS-06 | 大号纯图标为正方形，样板图标有可访问名称 | **未满足** | 通过 | [component.json](component.json) · [controls.json](controls.json) |
| 17 | DS-06 | 仅声明 aria-disabled 时也不派发 | **未满足** | **未满足** | [component.json](component.json) |
| 18 | DS-06 | 长按钮文案保持开头并可正确省略 | **未满足** | 通过 | [component.json](component.json) |
| 19 | DS-07 | 96 个显式组合的普通启用文字达到 4.5 | 通过 | 通过 | [component.json](component.json) |
| 20 | DS-07 | 应用与样板的四种主题组合下，错误、成功和金色徽标均达到 4.5 | **未满足** | **未满足** | [preferences.json](preferences.json) |
| 21 | DS-07 | 系统主题跟随、应用级用户覆盖与恢复 | 通过 | 通过 | [preferences.json](preferences.json) |
| 22 | DS-07 | 样板外普通主按钮跟随自定义强调色和界面字体 | **未满足** | **未满足** | [component.json](component.json) |
| 23 | DS-08 | 开样板后首次 Tab 可在样板操作 | **未满足** | **未满足** | [entry.json](entry.json) |
| 24 | DS-08 | 高度卡与三档实高一致 | 通过 | 通过 | [controls.json](controls.json) |

## 本次新增边界　2 / 9

| 序号 | 项目 | 场景 | 上次 | 本次 | 证据 |
|---:|---|---|---|---|---|
| 1 | DS-02 | 显式请求标识 A 切 B 可用。调用方按 ID 回写 A 时，B 仍可单独决定 | — | 通过 | [edges.json](edges.json) |
| 2 | DS-02 | 尚未结算的 A 切到 B 再切回 A，原决定不重复回调 | — | **未满足** | [edges.json](edges.json) |
| 3 | DS-02 | verify 默认只读，失败可核对，待处理时核对不锁提交 | — | **未满足** | [edges.json](edges.json) |
| 4 | DS-02 | verify 显式 submit=false，失败可核对，待处理时核对不锁提交 | — | 通过 | [edges.json](edges.json) |
| 5 | DS-02 | 有只读入口时，结算后提交动作在视觉和行为上均不可用 | — | **未满足** | [edges.json](edges.json) |
| 6 | DS-03 | 嵌套内层和外层关闭后分别返回各自的原始按钮 | — | **未满足** | [component.json](component.json) |
| 7 | DS-06 | 布尔和字符串形式的 aria-disabled 均阻断激活 | — | **未满足** | [edges.json](edges.json) |
| 8 | DS-03 | 正式首启顺序按 Tab 移到跳过按钮 | — | **未满足** | [desktop/keyboard-current/electron.json](desktop/keyboard-current/electron.json) |
| 9 | DS-03 | 正式命令面板 Tab 可到菜单项目 | — | **未满足** | [desktop/keyboard-current/electron.json](desktop/keyboard-current/electron.json) |

## 本次判读依据

- 第 2 项　保留重载后窗口隐藏且未收到键事件的试跑。用新配置复跑，确认窗口可见、有焦点并收到受信按键。
- 第 3 项　前台两宽各三次，辅以独立焦点模拟的循环与快速开关。
- 第 9 项　纯决定正常。另传 onDiff 时，已批准、已拒绝、已过期、失败的页面仍有可聚焦的提交按钮。点击后被保护函数拦下。
- 第 11 项　按样板的提交型决定计数。保留只读查看差异符合本轮要求。
- 第 12 项　重置后四项均能操作，三条路径可连续验证。
- 第 14 项　沿用 R3 的按键过程标准。不能只检查焦点最终留在弹窗里。
- 第 17 项　此项只验层数与上层区域。返回具体触发点另计。
- 第 19 项　按当前样板每组的实际输入数校验类型。该版有四个复选框，包含两个禁用示例。
- 第 21 项　非受控开关的真实选中值、轨道底色和滑块位置都应随点击同步变化。
- 第 31 项　96 个显式变体外，补测接口允许的省略 variant 的启用按钮。
- 第 34 项　每组均滚动到审批区并点击查看差异，再到底部及回顶。允许底部读数与整数滚动高度相差一像素。

组件回调、合成模型、原型交互和实际主进程执行各有独立边界。实屏摘要见 [surface-summary.json](surface-summary.json)。
