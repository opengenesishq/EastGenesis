# 调试与工作区浏览器工具栏离线复验

2026 年 12 月 28 日。使用重建的 `WorkbenchRoot-Dg6nc-te.css`、其余 3 个生产样式文件及实际 React 组件，在 Chrome 159.0.8154.113 中验证。**18 个界面状态、179 项检查全部通过。** 复验覆盖 172 个图标按钮实例和 110 次可用图标按钮的 Tab 焦点。浏览器 8 组文字裁切对照全部通过。

[按场景查看数据](final-LMB2lp/comparison/matrix.csv) · [完整检查、文件摘要与尺寸](final-LMB2lp/results.json) · [修前样本](before/labels.json) · [像素比对结果](final-LMB2lp/comparison/pairs.json)

## 文字裁切核对

原先 360 像素宽的英文界面中，Browser settings 的 g 下沿被截掉。修正后文字行高由 12px 调整为 16.8px，左右各留出 1px，并以负外边距抵消占位。下图从两张原始截图同一位置取样，以最近邻算法放大五倍。

| 调整前 | 调整后 |
| --- | --- |
| ![修前字母下沿](final-LMB2lp/comparison/before-5x.png) | ![修后字母下沿](final-LMB2lp/comparison/after-5x.png) |

每个版本均先按原样截图，再仅在测试页临时解除文字标签的溢出裁剪，确认两次文字行框位置和宽高一致。对每组原样与诊断截图逐像素比较，RGB 三通道绝对差之和达到 32 计 1 个差异像素。像素差反映该版本是否还在裁掉字形或边缘抗锯齿。键盘检查前已恢复原样式。

| 视口与主题 | 密度 | 调整前差异像素 | 调整后差异像素 |
| --- | --- | ---: | ---: |
| 320 × 680 中文深色 | 紧凑 | 4 | 0 |
| 360 × 680 英文浅色 | 舒适 | 9 | 0 |
| 600 × 600 中文浅色 | 舒适 | 0 | 0 |
| 920 × 660 英文深色 | 紧凑 | 11 | 0 |

## 工具栏验收范围

- 四组视口各检查调试空闲、暂停及浏览器已打开的模拟页面。320 和 360 两组额外检查调试加载、空白页和 20 标签上限。
- 172 个纯图标按钮均为 28 × 28px、8px 圆角，关闭图标为 15px，其余图标为 14px。检查名称、图标隐藏语义、按钮类型、禁用状态、可见区域中心命中、按钮文字和工具栏的横向溢出。
- 实际按 Tab，核对全部 110 个启用的图标按钮获得可见焦点并能命中。20 标签仅在标签条内滚动，末尾关闭按钮仍能获得焦点。320px 和 360px 的地址输入内容宽度分别为 132px 和 179px。
- 30 张复验截图的 SHA-256 均已重核。49 个源文件在复验前后与构建副本一致。浏览器未报告异常、警告或外部请求。

[320px 调试暂停](final-LMB2lp/debug-paused-320-dark-zh-compact.png) · [360px 调试空闲](final-LMB2lp/debug-idle-360-light-en-comfortable.png) · [360px 工作区浏览器](final-LMB2lp/browser-active-360-light-en-comfortable.png) · [320px 最后一个标签焦点](final-LMB2lp/browser-limit-320-dark-zh-compact-final-tab.png)

## 验证边界与复跑

使用实际 DebugPanel、WorkspaceBrowserPanel、BrowserTabStrip、BrowserSiteControls、EG 组件及生产 CSS。工作台外壳简化，状态、调试器、浏览器快照和窗口接口使用内存模拟。仅渲染界面和移动焦点，未启动调试、访问网址、连接真实 IPC 或执行业务。尚未验证 Electron 原生浏览器视图、实际调试协议和真人读屏。

在仓库根目录运行，`$evidence` 为本证据目录，`$build` 为含同版源码、依赖和 `out/renderer/assets` 的构建副本根目录。新一轮会创建独立的 `final-*` 子目录。第二条命令默认复算本次已归档的 8 组截图和 30 个文件摘要，可在末尾加新建目录名来复算新结果。

```powershell
node (Join-Path $evidence 'verify-final.cjs') $build
node (Join-Path $evidence 'compare.cjs')
```

