# EastGenesis 桌面简化与组件统一 · 第三批

**2026 年 12 月 28 日　｜　建议内部试用，暂缓对外发布**

[11 个界面的实屏对照](../test-results/desktop-repair-20261228-wave3/review.html)　·　[源码差异清单](../test-results/desktop-repair-20261228-wave3/final/source/manifest.json)　·　[离线验收记录](../test-results/desktop-repair-20261228-wave3/README.md)　·　[第三批补丁](../test-results/desktop-repair-20261228-wave3/desktop-patches.zip)

本批从第二批工作区快照继续开发。优先让用户看到要处理的内容，把筛选、提交和分支操作放到需要使用的位置。保留 EastGenesis 红金标识和原有深浅主题。143 个文件修改，5 个文件新增，未移除文件。工作区已含改动，已安装版本和原有 out 目录未替换。

## 一、用户能看到的变化

| 场景 | 改动和实测 | 保留的约束 |
| --- | --- | --- |
| 插件 | 12 个筛选按钮收进类型、状态、来源 3 个下拉框。600 × 800 下同一批数据首屏从 1 项增到 5 项，宽屏行操作从 23 个减到 4 个 | 当前插件展开操作，其他行保留风险提示。摘要无效和等待批准分别计数 |
| 文件差异 | 360 × 520 下首屏完整可见控件从 16 个减到 8 个，Git 区从 12 个减到 2 个。第一条新增行原在屏外，现距顶部约 248 像素 | 展开“检查与提交”后可以编辑，收起再展开保留文件选择和提交草稿。未执行真实 Git 提交 |
| 子任务和侧聊 | 自动拆解、手动分配只显示当前表单。侧聊保留一个新建入口，发送和停止按运行状态切换 | 示例只作提示，自动合并默认关闭。侧聊草稿仅在当前挂载期内分开保存，采纳后仍需确认发送 |
| 首页和对话 | 模型菜单跟随工具栏，54 组长短草稿中裁切由 22 组降至 0 组。主窗与任务窗的 96 个密度状态均显示完整标签 | 长模型名仍可省略。未连接时可先写任务，普通回复后成果面板保持收起 |
| 文件、计划、记忆和工具 | 统一按钮、选择和输入控件入口，修复一次添加两条断点、输入法选词或长按回车误触发、菜单打开后快速 Esc 无效 | 调试器、插件安装、真实任务派发和外部厂商均未连接 |
| 键盘 | 计划编辑器打开后焦点进入首项，Tab 或 Shift+Tab 在弹窗内循环，关闭后还焦。组合输入及 keyCode 229 不触发快捷键，并清空双 Esc 的第一次按键 | 助手模式继续隐藏 /routine。使用应用已有界面事件从隔离会话进入编辑器，未真实回退、保存或执行计划 |

[插件测量](../test-results/desktop-repair-20261228-wave3/checks/compare/comparison.json)　·　[文件差异测量](../test-results/desktop-repair-20261228-wave3/checks/files/README.md)　·　[主窗及任务窗](../test-results/desktop-repair-20261228-wave3/checks/chat/README.md)　·　[缩放与长草稿](../test-results/desktop-repair-20261228-wave3/checks/scale/README.md)　·　[键盘对照](../test-results/desktop-repair-20261228-wave3/keyboard-rc/keyboard/README.md)

## 二、控件统一到哪一步

**基础控件的调用入口已经收拢，视觉和复合组件还有缺口。** 在业务目录的 186 个 TSX、129 个 TS 文件中，直接使用 EG 的文件从 77 个增至 163 个。业务中直接书写的原生基础控件从 570 处降至 7 处，保留 4 个滑块、2 个文件选择器、1 个取色器。直接原生 button、select、textarea 均为 0。数字按源码位置计算，同一位置可能渲染多次。

| 业务控件 | 调用数 | 复查重点 |
| --- | ---: | --- |
| EGButton | 686 | 589 处使用公共外观，其中 409 处叠加旧 btn 类。97 处由页面排版，其中 10 处也叠加旧类 |
| EGInput | 170 | 166 处保留页面排版，需逐页核对外壳、错误和焦点 |
| EGSelect | 147 | 135 处保留原生选择行为，12 处使用默认封装 |
| EGTextarea | 47 | 保持光标、输入法、尺寸和换行 |
| EGCheck、EGRadio、EGSwitch | 57、3、8 | 核对命中区域、原生状态和键盘切换 |
| 合计 | 1,118 | 另有 1 处直接使用 EGNotice。EGField、EGCard、EGBadge、EGTag、EGApproval、EGContextBar、EGModal 直接业务调用均为 0 |

[逐文件接入情况](../test-results/desktop-repair-20261228-wave3/final/adoption/README.md)　·　[旧按钮类名分布](../test-results/desktop-repair-20261228-wave3/final/styles/button-files.csv)　·　[系统控件保留位置](../test-results/desktop-repair-20261228-wave3/final/source/remaining.csv)　·　[复合组件与样式候选](../test-results/desktop-repair-20261228-wave3/final/adoption/残余复合组件与样式候选.csv)

**本轮实际修正的视觉差异。** 设置页以前只匹配部分旧类名，浏览器的 3 个普通下拉框字号为 14 像素，路由模板的圆角为 6 像素。将 select.eg-select 纳入设置页同一条规则后，1320 × 860、舒适密度下，深浅主题各 34 个可见、中心可命中的样本均为高 32、字号 13、圆角 8 像素。多选框和显式 size 的列表仍保留原生高度。常规、路由、浏览器的底色和描边仍能看出差别。

[修正前实屏](../test-results/desktop-repair-20261228-wave3/checks/styles/settings.png)　·　[修正后实屏](../test-results/desktop-repair-20261228-wave3/final/styles/settings.png)　·　[逐控件测量](../test-results/desktop-repair-20261228-wave3/final/styles/settings.json)

## 三、验证结论和适用范围

| 批次 | 验证结果 |
| --- | --- |
| 首次完整回归 | 隔离 Electron 生产 15 组、开发 10 组均退出 0。桌面断言 36/36。组件按语法树修正原评分器误计类型名后为 36/36、24/24、9/9，三组有交叉 |
| 键盘修正 | 编辑器 41/101 → 101/101，侧栏 77/77，快捷键匹配与录制 11/17 → 17/17，输入法打断双 Esc 2/8 → 8/8。8 组连续 Esc 误开回退预览降至 0 组。另有 8 组桌面回归 |
| 最终设置修正 | 类型检查、生产构建及 6 个专项脚本通过。深浅主题各 21 个设置入口、65 个视图，三层容器横向溢出最大值为 0，每套主题核对 140 个下拉实例的可访问名称，无缺失。正式构建另测计划编辑器 18 个焦点状态 |
| 其他专项 | 文件工具 147 项和对照 45 项，侧聊与子任务 40 项，插件等 112 个画面和 32 个交互。消息流两次各 43 项，历史重建与侧栏 41 项。双窗离屏拒绝两次各 33 项，模拟有序、乱序和窄窗送达分别 46、47、51 项 |

终版与首次完整回归相差 4 个文件，分别是计划编辑器、两处快捷键实现及设置页样式。最终变更按影响范围复跑。开发版、生产版、工作区及冻结输入共 1,938 项的摘要一致。主进程、预加载、审批策略和 PermissionBar 沿用上一批。shared 中的 desktop-shortcuts.ts 有变更，构建扫描中覆盖全部共享文件的 ipcUnchanged 因此为 false。

构建产出 173 个文件，无开发样板标记，仍有静态与动态混用导入、部分压缩分块超过 500 kB 的提示。原附件剪贴板脚本未直接跑，已测本地附件的添加、清除和 32 像素按钮命中。缩放使用浏览器仿真，中文深色首启次按钮在 100% 和 200% 各有 1 个像素差，英文 8 组未见阈值以上差异。未做操作系统级读屏和输入法验收。

[版本差量](../test-results/desktop-repair-20261228-wave3/final/versions.json)　·　[构建记录](../test-results/desktop-repair-20261228-wave3/final/build.json)　·　[设置页复验](../test-results/desktop-repair-20261228-wave3/final/settings-checks.json)　·　[正式构建计划编辑器](../test-results/desktop-repair-20261228-wave3/final/routine/electron.json)　·　[正反向复原](../test-results/desktop-repair-20261228-wave3/final/source/verification.json)

## 四、下一批开发任务与退出标准

| 顺序 | 开发任务 | 退出条件 |
| --- | --- | --- |
| 1 | 从 ProviderAdvancedConfigEditor、ProviderProfileManager、BrowserPreferences 开始清理 14、14、13 处旧按钮类。用公共变体表达状态，页面只负责排版。同步统一普通下拉的填色、边框和焦点 | 首批 41 处逐一确认旧类移除或写明保留原因。深浅、紧凑与舒适、禁用、加载、聚焦、危险操作截屏比对。按原 68 个下拉样本重测尺寸与颜色 |
| 2 | 先做配置表单、错误提示、通知和普通确认框。梳理 15 处 window.confirm 和 1 处直接 confirm 候选。按语义区分系统框、页面框和审批 | 同一层只有一个有效焦点区域，Esc 一次退出一层，关闭返回触发点。表单错误关联字段，保留输入法、原生提交、取消、数值类型和草稿。可复用项逐一登记，特殊控件有保留理由 |
| 3 | 统一首页、对话和工作面板的信息层级。首页优先显示任务输入，进行中保留进度和停止，结束后展示答复与结果入口，次要工具按需展开 | 360、600、800、1024、1320、1440 宽度验证输入、停止、返回、展开和焦点。窗口切换不丢草稿，弹窗与菜单无遮挡，常用动作不重复 |
| 4 | 审批单独迁移，继续保留实际决定、对象、来源、范围、有效期和结算状态的约束。补足发布验证 | 隔离环境中先做拒绝、核对、过期、迟到和双击。经明确授权后再做真实双窗结算、审计与中断恢复。完成真机中文输入法、读屏、高分屏、macOS、签名安装升级和回滚验证后重新评估发布 |

每批保留改动前后的同数据截图、可复算的交互结果、变更清单和回退验证。新增原生控件可由 [接入检查脚本](../test-results/desktop-repair-20261228-wave3/final/adoption/adoption.cjs) 拦截，目前随验收材料提供，尚未纳入仓库 CI。外部发布、真实模型调用和真实授权均未执行。
