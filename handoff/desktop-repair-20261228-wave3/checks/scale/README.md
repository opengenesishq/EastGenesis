# 工具栏定位版复验记录

来自工作区的实际渲染组件，所有桌面 IPC 使用离线替身。Chrome 无头运行，使用 CSS 视口与 deviceScaleFactor 模拟缩放。未启动 Electron 或真实模型服务，也未修改 Windows 缩放或用户数据。

| 范围 | 结果 | 明细 |
| --- | --- | --- |
| 七个页面状态 | 224/224 组，2196 项断言 | [scale-report.json](scale-report.json) |
| AppListView 原窗口与键盘路径 | 64/64 组，512/512 步 | [shell/app-pickers.json](shell/app-pickers.json) |
| AppListView 窄屏和 640、641 高边界 | 64/64 组，512/512 步 | [boundary/app-pickers.json](boundary/app-pickers.json) |
| 实际草稿 1、5、18 行 | 54/54 组，菜单裁切 0，选择框裁切 0 | [multiline/multiline-report.json](multiline/multiline-report.json) |
| 首启与配置按钮像素对照 | 16/16 组尺寸位置一致，英文 8/8 组无阈值以上差异 | [linecheck/line-box.json](linecheck/line-box.json) |

窄屏测试包含小于主窗最小尺寸 360×520 的额外压力样本。页面状态和完整外壳测试按各自的口径统计。首启模拟针对无模型服务的界面，activateLocalCompute 在离线替身中返回失败，未执行真实连接。

布局测试使用当前工作区原样 CSS。文字对照的第二张截图临时允许标签溢出，以检验字形裁切。差异阈值为同一像素 RGB 三通道绝对差之和至少 32。中文深色首启次按钮在 100% 和 200% 各留有一个右侧中部的红通道像素差，详见 [像素坐标](linecheck/pixel-coordinates.json)。

运行时检查、输入摘要与各组计数见 [summary.json](summary.json)。所有脚本以项目根目录为当前目录，输出位于脚本所在临时目录。
