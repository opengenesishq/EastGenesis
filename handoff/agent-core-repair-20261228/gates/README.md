# Windows 测试入口与发布校验 · 2026-12-28

**结论**　隔离副本内的入口、桌面启动和发布校验取得下列结果。旧安装器与解包主程序均未签名，正式发布仍受阻。没有安装、签名、升级或外发。

## 复验方法

以 0.1.9 冻结源码建立带空格路径的副本，使用现有依赖和独立的应用数据、下载、临时目录。Node v24.21.0，Windows x64。仅用合成数据、本地协议和回环服务。未改历史报告或现有安装包。

[命令与摘要](results.json) 记录每条子进程命令、退出码、用时、关键输出以及涉及文件的 SHA-256。以 code 判定进程，passLines 只统计日志中以 PASS 或 [PASS] 开头的行。before 为冻结版本，isolated 为试验副本，workspace 为整理证据时工作区。没有 Git 元数据。压缩脚本在另一组后续增加了真实请求断言，本组只覆盖此前的读回版本，合并候选另验。

| 入口 | 原始现象 | 本组结果 |
| --- | --- | --- |
| test:baseline | npm ENOENT | [类型检查和构建](baseline.json) 2/2 |
| test:context-pack:required | npx.cmd EINVAL | [契约](context-pack-contract.json)、[持久化](context-pack-persistence.json)、[Electron 重启读回](context-pack-electron-runtime.json) 通过。恢复历史 13 条、保留摘要，恢复后有 1 条事件 |
| outbound-context-policy-required.mjs | 原生模块不可用 | [21/21](outbound-context-policy.json)，仅覆盖已列出的策略场景 |
| test:fixture:runtime | .bin/tsx ENOENT | 子进程读回成功，退出 0 |
| 两个权限标记脚本 | Windows 子进程入口不兼容 | 普通标记 5/5，私有标记 3/3 |
| test:provider-runtime:required | 缺少系统下载目录时主进程启动失败 | 独立目录下 9/9，另在缺少系统下载目录时 9/9 |
| 浏览器相关检查 | 五个临时依赖的目录链接报 EPERM | 设置边界 12/12、管理 10/10、研究来源 17/17、搜索适配器 8/8、原生搜索 10/10、样式连续三轮各 14/14 |
| test:studio-result-file-changes:required | 子进程启动问题 | **未通过**。前 9 项通过，文件符号链接测试在本机报 EPERM，未跳过或提权 |

缺失系统下载目录时保留用户既存的绝对路径偏好。没有可用路径就询问另存位置，拒绝相对目的地。beforeMissingDirs 是新回归在旧服务上的失败，missingDownloadsRebuilt 在测试副本中临时撤去私有下载目录设置且确认系统路径缺失，测试后还原了测试入口。这里不包括计划确认、任务编译与目标页面的四个旧入口。

## 发布校验

- [修订回归](release-gates.json) 由 npm run test:release-gates:required 生成，24 + 17 + 8 + 59 = 108 项通过。使用文本与模拟签名元数据。正式校验要求安装器、解包主程序分别绑定摘要和版本、选定渠道及平台架构，核对可信发布者、签名和时间戳。发布者应由独立的 EASTGENESIS_WINDOWS_PUBLISHER 或 builder.publisherName 配置。
- 静态工作流、Windows 正式版和 Windows 预览版配置检查各 266 项通过，结果见 relFinal。三个入口存在覆盖重叠。
- 原历史脚本未经改写。[原始 24 步](relInitial-release-replay.json) 原为 24/24，[原始扩展](relInitial-gates.json) 原为 6/17、4/8。更新后[原 24 步](relFinal-release-replay.json) 为 22/24，[扩展](relFinal-gates.json) 为 16/17、6/8，两个旧入口均退出 1。五个差异分列如下。
  1. overwrite/record changed artifact 原本要求允许追加同身份不同内容，当前按任务书拒绝。
  2. sign/both、REL-02/control-pair、REL-02/positive-selected-pair 的旧正例缺双文件绑定记录、独立发布者和原生元数据。修订正例提供完整输入。
  3. REL-01/partial-write-fault 只拦截直接写原件，当前写临时文件后原子替换。修订用例在实际写入点注入失败、截断和替换故障，并核对原件。
- [既有实物只读核验](stock-readonly.json) 在校验摘要一致的副本上读取 Windows 元数据，安装器版本 0.1.9、主程序版本 0.1.9.0，均为 NotSigned，无发布者和时间戳。未运行这两份实物。仍需正式签名并核对安装后程序、安装升级路径和最终候选。
