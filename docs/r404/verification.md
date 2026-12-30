# 在另一台机器复跑 R404

使用交接分支的完整 Git 历史。已有 Node 24、npm、Git 和支持 `tarfile` 数据过滤器的 Python 3.11.4+ 时，可用以下命令。知识库分数沿用交接时的 Python 评分程序。预算和调度对照从原提交提取样本，浅克隆可能缺对象。当前验证环境为 Windows x64、Node 24.21.0、npm 11.19.0、Python 3.11.15。

## 当前代码快测

```powershell
npm run test:r404 -- --list
npm run test:r404 -- --group coding --group context
npm run test:r404
```

快测使用当前目录已按锁文件安装好的依赖。`--group` 可重复，组名由 [固定清单](../../scripts/r404/suites.mjs)定义。`--extended` 扩充所选组的原有回归。代码编辑与路由检查统一使用 `node --import tsx`。`--list` 只列出命令。快测记录标为 `working-tree`，不认定为某个提交的测试结果。

## 固定提交复验

```powershell
npm run test:r404 -- --snapshot --extended --build
npm run test:r404 -- --snapshot --extended --build --browser --benchmark
```

- [入口](../../scripts/verify-r404.mjs)先固定 HEAD，在 `tmp/eg4-*` 中用 Git 导出到新目录，以 `npm ci --offline --ignore-scripts` 恢复依赖。需要事先有匹配本平台和锁文件的 npm 缓存。缺包时保留失败并退出，不自动切到线上安装。
- [源码核对](../../scripts/r404/source.mjs)在安装前和所有检查后，逐项比对 Git 树中的文件和对象标识，并计算带路径的 SHA-256 总摘要。发现缺件、内容变化和 `src` 或 `scripts` 中的多余文件时拒绝通过。`--build` 仅支持快照，运行主进程和渲染进程的类型检查与应用构建，避免覆盖开发者已有的构建目录。
- 每个检查串行在独立的临时目录和用户档案中运行。检查进程只接收必要环境，不继承用户应用目录、模型密钥或常用代理设置。部分测试依赖本地回环，脚本清单不含真实桌面控制、真实厂商请求、签名、安装和发布。运行的环境隔离不能替代操作系统沙箱。
- `--browser` 另加六个组件检查和一个看板检查。必须先在该终端设置 `EG_CHROME` 指向本机已有的 `chrome-headless-shell`，只使用无界面进程、内存页面和离线数据。`--benchmark` 加入固定负载的调度复测。两者独立于 `--group`。
- `test-results/r404/run-*/results.json` 保留计划、每一步的退出码、耗时、日志文件摘要和最终状态。安装单列，不加入测试组分母。任一步失败均保留原日志并使总入口失败，未跑完的任务没有成功记录。临时数据和原始日志不上传。

本入口用于开发复验。真人任务、付费账单、系统权限、真实 Chrome 冷启动、独立候选安装升级和签名均需另行验证。
