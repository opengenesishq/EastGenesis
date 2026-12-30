# 桌面控件、编辑与分支复验

2026 年 12 月 28 日。使用临时用户目录、真实 Electron 桌面、回环地址的合成模型和离线 Chromium。测试没有连接云端模型，没有调用系统剪贴板或使用已有会话。下列结果仅覆盖所列场景，安装包和发布结论由整体验收单独记录。

## 会话操作

- [编辑、重新生成、分支和草稿](chat-revision/chat-ergonomics.json) 46/46。此前编辑被同一会话队列内的第二次排队阻塞。检查点应用去掉了重复排队。新版本把聊天修订与发送合并，使用预览回执校验会话和转录。修复后，原问题、编辑、重新生成和分支各有一次请求。编辑和重新生成后，界面与主进程都保留一条修改后的问题和一个回答。[新分支](chat-revision/chat-ergonomics/chat-branch-welcome.png)使用新问题。运行分支前后原会话文件逐字节相同。
- [检查点与会话恢复](recheck/session-token-recovery.log) 13/13。审计事件会先于检查点回执返回，旧逻辑因序号变化走增量追加，回退消息在界面残留。现在完整替换记录并保留回退后收到的输出，作废回退前在途读取。未直接收到回执的窗口根据恢复事件重读已提交转录。旧回执不能覆盖关闭后重新打开的同名会话。跨窗口和乱序由真实状态库配合模拟 IPC 验证。
- [附件](chat-revision/composer-attachments.json) 20/20。粘贴使用合成图片事件。核对图片与文档的会话隔离、限制提示、禁用发送及实际本机请求内容。无法由此推定全部外部厂商的处理行为。
- [隔离构建文件核对](recheck/isolated-token-source.json)与复验时的工作区 1621 个 src 文件一致。[主进程及渲染器类型检查](recheck/isolated-token-typecheck.log)均退出 0。构建完成，仍有大分块提示。先前 chat 目录是加入预览回执前的通过记录。
- [修复前摘录](chat-before/before.json)保留编辑超时、错误分支文字、12 行高度断言和复制图标实测。输入框上限随窗口高度变化，8 行自然展开，12 行按实际高度核对，24 行超出上限时内部滚动，清空恢复单行。本机窗口可用高度 718 像素，12 行内容高 279 像素，上限 258.48 像素。

## 图标与控件

| 复验对象 | 结果 |
| --- | --- |
| [左右与底部面板、侧栏行、归档和菜单](rows-revision/results.json) | 76/76。中英文与深浅色、两档密度四组。三个方向都用 16 像素图标、1.8 像素描边、32 或 28 像素方形点击区和 2 像素内焦点环。悬停颜色、边框、圆角和中心命中一致。按键覆盖选择、取消重命名、菜单循环与关闭还焦 |
| [折叠入口](recheck/collapse.json) | 静态扫描确认 6 处面板切换、70 处详情摘要和 11 处内联箭头。面板方向图标与详情箭头各有独立用途 |
| [公共按钮](buttons.json) | 深浅色、两档密度、两种样式加载顺序共 8 组，每组核对 15 种图标。添加、回滚、扫描、下载统一为 14 像素、2 像素描边 |
| [代码复制修复前](chat-before/compact.png) · [修复后](chat-revision/chat-ergonomics/chat-message-actions-compact.png) | 浅色窗口的按钮文字色覆盖深色代码块，图标与底色对比仅 1.05。修复后深浅窗口的未操作、失败、成功三态分别为 7.09、8.06、12.65。图标 14 像素，描边 2 像素 |
| [设置页](settings/results.json) | 118/118。核对厂商高级配置 14、配置管理 14、浏览器偏好 13、模型能力 2 处按钮，合计 43 处，逐处检查四种主题和密度组合。另有 13 个设置页各主题 34 个下拉，共 68 份样本。覆盖焦点、加载、防重复、取消回滚和禁用，未执行真实回滚 |
| [页签与文件树](tabs/results.json) | 60/60。文件浏览、打开文件、Office 预览、演示修订、合并冲突和浏览器页签实按。方向键只移焦，跳过禁用，组合输入不干扰，按住回车只触发一次。验证关闭还焦及未保存内容保留。Monaco、IPC 和确认弹框使用替身 |
| [字段](fields/fields.json) · [原生表单](settings-controls/desktop-settings-controls.json) | 40 个字段组合。另测原生表单提交、标签、引用、复选、单选和下拉 |
| [发送预览](recheck/composer-revision/results.json) · [上下文来源](recheck/sources-revision/results.json) | 22/22 与 94/94。来源测试拦截在真实引擎组装请求之后，使用模拟数据和接口。更多布局证据见[输入与上下文复验](../preview/README.md) |

历史记录中，[页签初测](tabs-before/results.json)在按住回车时重复触发。[设置页中间结果](settings-before/results.json)记录并行改动期间缺失 ListField 的失败，[基线](settings-baseline/results.json)为 60 项旧检查。上表采用后续完整运行结果。

## 仍需逐页复查

[当前清单](recheck/inventory-revision.json)按渲染器源文件与 JSX 位置计数，排除组件库内部。689 处 EGButton、440 处共享字段。其中 68 个按钮保留宿主排版，7 个原生输入与 5 个特殊容器的用途已写入[例外表](../../../scripts/fixtures/desktop-control-exceptions.json)。新按钮和输入需要沿用公共组件，新增特殊场景会触发检查。

333 处按钮和 254 处字段仍带旧类名，98 个 CSS 选择器组含旧类。其中包含定位和兼容用途，计数不能等同于视觉缺陷数，也和只统计业务视觉规则的历史数值口径不同。下一批可从厂商表单、设置弹窗、记忆和工作台长列表逐页比对计算样式、键盘操作与实际焦点。未覆盖每条宿主布局分支或所有自定义主题。

## 在项目根目录复跑

聊天检查默认读取已构建的 out，使用独立构建时可把 EG_DESKTOP_TEST_OUT 指向该副本的 out。用空的输出目录保留新证据。侧栏菜单复验是本目录的补充测试。

```powershell
npm run test:desktop-controls:required
npm run test:desktop-chat-actions:required
node scripts/session-view-recovery-required.cjs
node test-results/agent-core-repair-20261228/controls/rows.mjs
```
