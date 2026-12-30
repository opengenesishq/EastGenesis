# 聊天区折叠控件离线对照

2026 年 12 月 28 日。修前取 layout/prod，修后取工作区最终聊天文件。两次使用同一套离线夹具和控件检查脚本。修后 7 个涉及的文件均与快照 SHA-256 一致。

## 观察结果

| 浏览器检查 | 修前 | 修后 |
| --- | --- | --- |
| 线型箭头随展开状态从朝右转向朝下，收起后恢复朝右 | 4/24 | 24/24 |
| 原生实心三角标记 | 20 个 | 0 个 |
| 点击展开与收起，Enter 展开、空格收起，焦点与内容状态一致 | 24/24 | 24/24 |
| 标题在窗口内未水平溢出 | 24/24 | 24/24 |
| 权限、上下文菜单开关及 Esc 焦点归还 | 8/8 | 8/8 |

主窗 360 像素浅色中文、1320 像素深色英文，任务窗 360 像素深色中文、600 像素浅色英文。每种环境检查任务说明、路由、思考、工具卡片、查看过程、运行信息。内容标题保持原生 details 和 summary，工具卡片保留 aria-expanded 按钮。修后六类标题点击高度均至少 24 像素。8 个输入菜单触发器的 HTML、宽度和高度均与修前一致。

[修前窄窗](before/main-360-light-zh-closed.png)　[修后窄窗](after/main-360-light-zh-closed.png)　[展开的工具卡片](after/main-360-light-zh-open-tool.png)　[任务窗运行信息](after/task-360-dark-zh-open-runtime.png)

额外 20 项检查全部通过。主窗和任务窗分别核实长工具输出预览 4000 字符、显示全部 4351 字符和按空格回到预览，核对 aria-controls、焦点和箭头。图表数据、图表规格、地图规格、错误规格都可用键盘展开收起。实测思考标题对比度浅色 5.37、深色 6.37，工具箭头浅色 5.02、深色 5.84。上述数值只代表所测的默认背景和状态。

## 证据与边界

- 每个子目录提供 result.json、summary.json 及截图。[前后对照记录](compare.json) 汇总 24 个标题和 8 个菜单的状态。chat-source-hashes.json 记录 7 个文件摘要。before/source.json、after/source.json 记录各轮构建输入。
- 真实 React 组件及样式由 esbuild 编译，使用本机无头 Chrome。工作台为隔离宿主，Zustand、窗口 IPC、录音和剪贴板由模拟对象替代。没有连接真实模型或执行授权。未启动 Electron，也未验证独立安装包。浏览器错误、警告和页面外部请求均为零。
- 组件初次测量误用 getClientRects 判断收起内容的可见性。Chrome 会保留部分布局矩形，正式对照改用 checkVisibility 和 ::details-content 的实际可见状态，并重跑修前及修后。对比表只使用重跑结果。

## 复跑

将本目录复制到新的测试位置并设置 $testDir 为其绝对路径。使用同一台已装 Chrome 的电脑。在对应修前和修后源码根目录下把 $stage 设为 before 或 after，然后运行以下两个命令。脚本将重写对应测试副本内的产物。

```powershell
node (Join-Path $testDir 'make.cjs') $stage
node (Join-Path $testDir 'fold.cjs') $stage
```

附加检查在修后源码根目录执行。

```powershell
node (Join-Path $testDir 'extra/build-chat.cjs')
node (Join-Path $testDir 'extra.cjs')
```

