# Windows 文档修订、数据迁移与会话输入复验 · 2026-12-28

**结论**　四个 npm 入口在两个隔离副本均退出 0，合计 57 项。另对 9 个测试脚本做严格类型检查，修订 Office 测试数据类型后退出 0，并重新通过 Office 15 项。生产 Office、迁移和清理逻辑均沿用当前实现。

| 命令 | 原失败 | 复验结果 |
| --- | --- | --- |
| `npm run test:office-local-revision:required` | Node 把设计令牌 CSS 当 JavaScript 解析。修复导入后，发现断言写死了路径分隔符 | 8 项内容与控件检查、7 项版本和生命周期检查通过 |
| `npm run test:preparation-portability:required` | 测试创建准备区目录链接时报 EPERM | 普通准备区 7 项和 Office 导入导出 7 项通过 |
| `npm run test:submission-receipt-portability:required` | 附件父目录链接报 EPERM | 提交回执迁移 8 项通过 |
| `npm run test:session-input:required` | 私有回执目录链接报 EPERM | 会话补充输入 13 项和清理 7 项通过 |

## 保留的验证条件

- Office 测试用 esbuild 打包真实编辑器与 EG 控件，仅在 Node 静态标记检查中移除 CSS 资源，保留 React 服务端渲染和页面、文本框、内容、预览按钮断言。用系统路径函数核对正式输出的父目录严格等于项目的 `artifacts`，仍要求 PPTX。样式由桌面界面验收覆盖，这里未验证像素或真实 Office 软件。
- 三处目标都是目录。共享辅助程序在 Windows 创建目录联接，在其他系统使用目录符号链接。每次都先断言链接存在并解析到指定的外部临时目录，再验证导入和清理拒绝跟随链接，外部回执保留。未提权，未将目录联接计为文件符号链接验证。其他系统本轮未实跑。
- 仅在临时用户目录创建合成数据，使用已有依赖。未调用外部模型、接触真实用户收件或删除真实项目。

[命令、退出码、逐项摘录与脚本摘要](results.json)保留原始四个失败、首次修复后暴露的错误和两轮通过结果。批次依次为 `portsBefore`、`portsAfter`、`portsFixed`、`confirm2`。单独严格检查发现旧 PPT 表格使用字符串单元格、缓冲区类型推断过窄。测试数据已改为带文本字段的单元格，并显式使用 Buffer 类型，原始内容和断言保持不变。

[补充复验](recheck.json)保留 `strict3` 的 3 条诊断和 `confirm4` 的通过结果。需复跑时把[严格检查配置](tsconfig.checks.json)复制到隔离副本根目录，运行 `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.checks.json`。
