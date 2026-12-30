# 第三次复验逐项对照

[复验报告](../../docs/EastGenesis-DS整改第三次独立复验-20261226.md) · [任务书](../../docs/EastGenesis-DS整改第三轮开发与验收任务书-20261226.md) · [复跑说明](README.md)

“上轮”取 2026 年 12 月 25 日归档。“旧式复算”用上轮原判定脚本读取 12 月 26 日新采集数据。“验收”核对同一用户动作，增加过程和可用性校验。28 项满足，8 项未满足。变更判定的序号为 12、14、19、21、31。

| 序号 | 组别 | 目标 | 上轮 | 旧式复算 | 验收 | 观察与取样 |
|---:|---|---|---|---|---|---|
| 1 | DS-01 | 正式构建清除演示入口与内容 | 满足 | 满足 | 满足 | 正式 out 无演示标记，生产运行时无设置器或宿主。 [build](build.json) · [production-current](production-current.json) |
| 2 | DS-01 | 冷启动后快捷键或设置开关能直接打开 | 未满足 | 满足 | 满足 | 普通冷启快捷键和赋值均生效。未控制焦点的重载试跑保留，前台重载另验。 [entry-first](entry-first.json) · [layers](layers.json) · [entry](entry.json) |
| 3 | DS-01 | 正常启动后连续三轮单实例开关 | 满足 | 满足 | 满足 | 1320、360 两宽各三轮，打开一份，关闭零份。没有依赖预置开关。 [entry](entry.json) · [layers](layers.json) |
| 4 | DS-01 | 只导入组件时无演示设置器 | 满足 | 满足 | 满足 | 公共入口和按钮文件均未注册调试 setter。 [component](component.json) |
| 5 | DS-01 | 总入口导入的主按钮带有规定样式 | 未满足 | 满足 | 满足 | 总入口和显式带样式对照均为 32 像素品牌红。 [component](component.json) |
| 6 | DS-02 | 差异和删除弹窗分开且取消不改变决定 | 满足 | 满足 | 满足 | 独立取消删除保持待审批和 4 个可用操作。差异后的误锁单列。 [dialogs](dialogs.json) · [layers](layers.json) · [chain-360](chain-360.json) · [chain-1320](chain-1320.json) |
| 7 | DS-02 | 未传风险时未默认显示中等 | 未满足 | 满足 | 满足 | 完全未提供风险时无推测等级。空串和空格另测。 [component](component.json) · [dialogs](dialogs.json) |
| 8 | DS-02 | 高低两级风险各自呈现 | 未满足 | 满足 | 满足 | 高低等级各自呈现。中等级也能显示。 [component](component.json) · [dialogs](dialogs.json) |
| 9 | DS-02 | 只读及已结算、过期等状态无可用决定 | 满足 | 满足 | 满足 | 只读、无决定、已批准、已拒绝、过期、失败时均无可用决定。 [component](component.json) |
| 10 | DS-02 | 双击待处理决定仅派发一次本地回调 | 未满足 | 满足 | 满足 | 鼠标双击、重复 Enter 分别回调一次。等待时不再派发。 [component](component.json) |
| 11 | DS-02 | 三个决定路径均更新演示状态 | 满足 | 满足 | 满足 | 分别从干净实例起步，限时和仅本次均能批准，拒绝也能生效。 [dialogs](dialogs.json) |
| 12 | DS-02 | 点击重置后再次提供决定 | 未满足 | 满足 | **未满足** | 三次重置均见四个按钮，实际可点均为零。再次点拒绝无效。 [dialogs](dialogs.json) |
| 13 | DS-03 | 打开时焦点移入弹窗，关闭按钮有名称和正确类型 | 满足 | 满足 | 满足 | 焦点在已命名的关闭按钮上，类型 button，标题关联有效。 [dialogs](dialogs.json) |
| 14 | DS-03 | Tab 与 Shift+Tab 不进入引导或主应用 | 未满足 | 满足 | **未满足** | 六次按键均有焦点经过首启。删除窗正向连续三次都停在关闭按钮。 [focus-trace](focus-trace.json) · [layers](layers.json) · [dialogs](dialogs.json) |
| 15 | DS-03 | 首启时 Esc 仅关闭顶层 | 未满足 | 未满足 | **未满足** | 两个视口均关闭前景并将首启改为 dismissed。 [dialogs](dialogs.json) · [chain-360](chain-360.json) · [chain-1320](chain-1320.json) |
| 16 | DS-03 | 工作台内 Esc 能关闭，手动关闭后返回触发点 | 未满足 | 未满足 | **未满足** | 工作台 Esc 能关闭。两宽鼠标关闭差异后均回到 BODY。 [dialogs](dialogs.json) |
| 17 | DS-03 | 嵌套弹层只退一层且焦点在顶层 | 未满足 | 未满足 | **未满足** | 标题 ID 已唯一，打开时焦点正确。一次 Esc 从两层变零层。 [component](component.json) |
| 18 | DS-03 | 长文仍能看到操作且关闭不误交表单 | 未满足 | 满足 | 满足 | 正文 312 可滚至 1,029，页脚底边约 481。关闭不误交表单。 [component](component.json) |
| 19 | DS-04 | 原生复选、单选和数字回调 | 满足 | 未满足 | 满足 | 同名单选互斥，四个复选与三个单选原生类型正确，数字 2 仍为 number。 [controls](controls.json) · [component](component.json) |
| 20 | DS-04 | 受控开关左右、中心和空格可切换 | 满足 | 满足 | 满足 | 第一个受控开关左、中、右及空格均响应。第二个也可切换。 [controls](controls.json) |
| 21 | DS-04 | 不传 checked 时保持选择且 defaultChecked 生效 | 未满足 | 满足 | **未满足** | 初始开或关均可改变原生值，但轨道和滑块停在原位置。 [component](component.json) |
| 22 | DS-04 | 样板下拉和单选可变更并保持 | 未满足 | 满足 | 满足 | 两种宽度关闭弹窗后保留模型、数字、开关、首两个复选和单选值。 [controls](controls.json) · [chain-360](chain-360.json) · [chain-1320](chain-1320.json) |
| 23 | DS-05 | 标签绑定、壳体聚焦和普通输入 | 满足 | 满足 | 满足 | 已标识的四个标签有效，搜索聚焦、焦点环、英文和中文写入通过。 [controls](controls.json) |
| 24 | DS-05 | 展示必填和错误语义的输入可识别 | 未满足 | 满足 | 满足 | 星号与原生必填均为四，冲突端口的错误说明实际存在并可关联。 [controls](controls.json) |
| 25 | DS-05 | 前缀在文字前且点击可聚焦 | 未满足 | 满足 | 满足 | 前缀在左，后缀在右，分别点击能聚焦。 [controls](controls.json) · [component](component.json) |
| 26 | DS-06 | 全部声明的基本组合高度、内容、单击正确 | 满足 | 满足 | 满足 | 96 个显式组合逐个点击一次，高度和短文案通过。 [component](component.json) |
| 27 | DS-06 | 原生禁用与加载不触发，按钮 ref 和 type 可达 | 满足 | 满足 | 满足 | 原生禁用与加载点击数为零，按钮 ref 和 reset 类型保留。 [component](component.json) |
| 28 | DS-06 | 调用方 className 能保留 | 未满足 | 满足 | 满足 | 10 个 className 样本均各有一处。输入类名在外壳。 [component](component.json) |
| 29 | DS-06 | 未知上限时不误报正常 | 未满足 | 满足 | 满足 | 上限为零时文案明确写上限未知。 [component](component.json) |
| 30 | DS-07 | 两色审批按钮、路径、危险和文字按钮达到建议值 | 满足 | 满足 | 满足 | 审批允许、对象、危险、文字四类两色均达标。 [controls](controls.json) |
| 31 | DS-07 | 全部启用按钮文案达到建议值 | 未满足 | 满足 | **未满足** | 显式 96 个组合最低 4.74。未指定变体的启用按钮深色仅 1.04。 [component](component.json) |
| 32 | DS-07 | 样板切换未改变应用底层主题或强调色 | 满足 | 满足 | 满足 | 20 个视口组合与退出后，基础主题及强调色一致。 [controls](controls.json) · [preferences](preferences.json) |
| 33 | DS-08 | 15 个组件出现，四类通知，20 组首屏无横向溢出 | 满足 | 满足 | 满足 | 15 个组件和 4 类带示例的通知已核对，首屏切换可达，整页无横溢。 [controls](controls.json) · [build](build.json) |
| 34 | DS-08 | 样板原始滚动区域可滚动 | 未满足 | 满足 | 满足 | 20/20 真滚轮到达。80 个中心点可命中，20 次打开差异并到底回顶。 [controls](controls.json) |
| 35 | DS-08 | 密度切换后显示高度与实测一致 | 未满足 | 未满足 | **未满足** | 10 个紧凑样本都出现中号标 32 实高 28，大号标 40 实高 34。页底高度卡已对。 [controls](controls.json) |
| 36 | DS-08 | 旧独立页已替换或移除 | 未满足 | 满足 | 满足 | 旧独立 HTML 确认移除。开发态文档与便携交付分列。 [build](build.json) |

## 单独补测

以下 24 个场景有重叠，用于界定各组已修与残留风险，不并入 36 项计数。静态类型约束外的场景单独标记。

| 组别 | 目标 | 观察 | 证据 |
|---|---|---|---|
| DS-01 | 刷新后直接使用快捷键，未预置开关 | 满足 | [layers](layers.json) |
| DS-01 | 仅加载公共入口时不注册演示且按钮样式完整 | 满足 | [component](component.json) |
| DS-02 | 查看差异去重，关闭后仍有四个可用操作，且允许继续决定 | **未满足** | [component](component.json) · [chain-360](chain-360.json) · [chain-1320](chain-1320.json) |
| DS-02 | 空字符串、纯空格来源不显示等级或风险说明 | **未满足** | [component](component.json) |
| DS-02 | 未知等级与有效来源不互相矛盾 | **未满足** | [component](component.json) |
| DS-02 | 无回调时无可用决定，运行时越过类型约束的反例 | **未满足** | [component](component.json) |
| DS-02 | 调用方复查后回到待处理及新请求均可操作 | **未满足** | [component](component.json) |
| DS-03 | 前景关闭后命令面板仍留在原位 | **未满足** | [dialogs](dialogs.json) |
| DS-03 | 独立确认取消时保留待办、焦点和首启 | 满足 | [layers](layers.json) |
| DS-04 | 两个开关、复选、单选及两项下拉在宽窄窗口中保留 | 满足 | [chain-360](chain-360.json) · [chain-1320](chain-1320.json) |
| DS-04 | 无只读警告，所有启用开关均响应点击 | **未满足** | [controls](controls.json) |
| DS-04 | 运行时冲突类型无法覆盖原生复选与单选 | **未满足** | [component](component.json) |
| DS-05 | 独立输入有标签，分组首项能读取必填、错误和提示 | **未满足** | [controls](controls.json) · [component](component.json) |
| DS-05 | 描述引用全部有效，子控件必填与星号同步 | **未满足** | [controls](controls.json) · [component](component.json) |
| DS-05 | 合成中文输入可提交到输入框，禁用及只读不被改写 | 满足 | [component](component.json) |
| DS-06 | 大号纯图标为正方形，样板图标有可访问名称 | **未满足** | [component](component.json) · [controls](controls.json) |
| DS-06 | 仅声明 aria-disabled 时也不派发 | **未满足** | [component](component.json) |
| DS-06 | 长按钮文案保持开头并可正确省略 | **未满足** | [component](component.json) |
| DS-07 | 96 个显式组合的普通启用文字达到 4.5 | 满足 | [component](component.json) |
| DS-07 | 应用与样板的四种主题组合下，错误、成功和金色徽标均达到 4.5 | **未满足** | [preferences](preferences.json) |
| DS-07 | 系统主题跟随、应用级用户覆盖与恢复 | 满足 | [preferences](preferences.json) |
| DS-07 | 样板外普通主按钮跟随自定义强调色和界面字体 | **未满足** | [component](component.json) |
| DS-08 | 开样板后首次 Tab 可在样板操作 | **未满足** | [entry](entry.json) |
| DS-08 | 高度卡与三档实高一致 | 满足 | [controls](controls.json) |
