# 计划、目标与恢复复验 · 2026 年 12 月 28 日

**本轮结论**　独立源码构建下，目标生成计划、修改后批准、跨窗口撤销、失败验收复查和会话恢复均通过。真实模型的多轮执行、付费额度消耗、安装包与生产验收仍待验证。本次没有外发任务或发布版本。

## 直接查看

[计划四项分工](electron/test-results/mission-compile-ui/nested-b85cd097-f18b-425f-a4a6-35eb85e8da2f-compiled-plan.png) · [批准修改版](electron/test-results/mission-compile-ui/nested-b85cd097-f18b-425f-a4a6-35eb85e8da2f-approved-mission.png) · [独立窗收到批准](electron/test-results/plan-confirmation-ui/nested-4d48ef7d-bd9f-4155-afd7-55eda90bf87c-approved-in-task.png) · [主窗收到撤销](electron/test-results/plan-confirmation-ui/nested-4d48ef7d-bd9f-4155-afd7-55eda90bf87c-revoked-in-main.png) · [恢复前验收](electron/test-results/v2-014-run-detail-delivery-recovery/nested-19926f9e-a515-4556-942c-ddbc95dd6cc2-failed-acceptance.png) · [恢复后提示](electron/test-results/v2-014-run-detail-delivery-recovery/nested-19926f9e-a515-4556-942c-ddbc95dd6cc2-session-restored.png)

## 用户能看到的变化

- 首页保留一句话输入。需要计划时，打开“项目目标 → 按目标生成计划”。首页与各项目草稿分别保留。计划模板需手动选择，生成后先待审。
- 会话内只保留一处计划面板。可从更多菜单、执行记录或独立任务窗口查看。折叠时显示状态和版本。展开后优先列职责、数据外发、风险和成本，长验收条件按条展开。原始标题与说明仍可核对。
- 调整计划保留分工、依赖和验收要求。编辑目标或要求后，旧批准不再生效。其他窗口回读当前会话和版本。已失效的草稿保留供对照，禁止覆盖新版。
- 只有预算与目标、会话一致且成本明确时，才允许继续。查看、规划、错误状态、已有并行执行或回执不明时阻止重复派发。
- 恢复中心先看原执行与验收，用户选择恢复后再次检查归属。失败样例中会话重新打开，原验收仍为 failed，当前会话为 error。原执行与后续执行编号不同，已保留关联。“已处理”仅描述收到恢复请求的结果。

## 验证范围

以下结论对应 [源码与构建摘要](electron/build-snapshot.json) 中的独立快照。归档时抽查的 33 个相关文件与工作区一致。Node 与 Web 类型检查均退出 0，[生产构建](electron/build.log) 退出 0，Vite 仍提示部分分块超过 500 kB。各组的断言有交集，分组计数。

| 检查 | 结果 | 范围与原始证据 |
| --- | --- | --- |
| 计划与执行记录 | 11/11 | [Electron 双窗](electron/test-results/plan-confirmation-ui/latest.json) 从执行记录定位同会话的待审计划。主窗批准、独立窗撤销各一条回执，同一版本和摘要。 |
| 目标与产品发布模板 | 14/14 | [Electron 编排](electron/test-results/mission-compile-ui/latest.json) 模板草稿恢复、生成四步、展开七条验收、编辑首步、仅批准新版本。核对四个待办和四条依赖，返回原会话。 |
| 失败验收与恢复 | 12/12 | [Electron 失败样例](electron/test-results/v2-014-run-detail-delivery-recovery/latest.json) 检查验收没有启动会话。恢复后工作项归属一致，原失败验收保留，查看成果时仍显示失败。 |
| 首页 | 11/11 | [Electron 默认入口](electron/test-results/packaged-ui-click/latest.json) 无模型时进入配置，返回保留草稿。 |
| 目标入口、提交与创建 | 54/54 | [入口 16](electron/test-results/goal-intake/latest.json)、[提交 12](electron/test-results/project-goal-submission/latest.json)、[准备 15](electron/test-results/project-goal-preparation/latest.json)、[启动 11](electron/test-results/project-goal-start/latest.json)。涉及身份、去重、草稿和本地状态。 |
| 计划数据 | 分别 7、12、15 项通过 | [表单往返](electron/test-results/task-plan-form-roundtrip/latest.json)、[模板编译](electron/test-results/mission-task-plan-production/latest.json)、[版本与确认](electron/test-results/plan-confirmation-contract/latest.json)。 |
| 目标修订与连续执行 | 5/5、7/7 | [修订记录](electron/session-goal-revision-required.log)、[继续策略](electron/goal-continuation-required.log)。 |
| 继续策略专项 | 31/38 → 38/38 | [修复前](continuation/runtime-before.json) 与 [本轮快照](continuation/runtime-snapshot.json)。七项误派发涉及只读模式、错误会话、预算归错会话或目标、未知成本、金额不一致及并发执行。使用真实临时文件持久化和服务重建，预算、会话及派发均为本地模拟。 |
| Chromium 交互 | 232/232 | [计划 48](plan/snapshot/report.json)、[目标 18](goal/snapshot/report.json)、[360 像素 30](narrow/snapshot/report.json)、[操作保护 112](actions/snapshot/report.json)、[连续执行 24](continuation/snapshot/report.json)。真实组件搭配模拟 IPC，覆盖中英文、深浅色、切换任务、不同窗口、乱序回执及双击。 |
| 门禁本身 | 37/37 | [报告校验](electron/test-results/ui-evidence-report/latest.json) 使用模拟子进程排除过期、错误和错配报告。此项只验证测试脚本。 |

Electron 采用临时用户目录、真实预加载与主进程 IPC、本地固定数据，没有配置模型。三条任务路径的子报告均记录配置数 0、页面异常 0，父子运行编号逐一匹配。默认首页另有独立报告。脚本名包含 packaged，但本次运行方式为源码构建。截图用于核对显示，操作均由脚本完成。

早期复跑曾遇到窗口重新聚焦时按钮短暂禁用，以及折叠的原生 details 保留子元素布局缓存。现等待按钮能被实际点击且位置稳定后单击，检查折叠属性与浏览器真实隐藏样式。此前重复跑和中间日志仅供排错。本次结论以本页链接和 [验证索引](electron/verification.json) 为准。

## 重跑方式

在带依赖的隔离副本根目录运行，使用空白用户配置。下列命令会生成该副本内的构建与测试报告。

~~~powershell
npm run typecheck
npm run build
npm run test:goal-intake:required
npm run test:task-plan-form-roundtrip:required
npm run test:mission-task-plan-production:required
npm run test:plan-confirmation:required
npm run test:goal-continuation:required
npm run test:ui-evidence-report:required
npm run test:plan-confirmation:ui:required
npm run test:mission-compile:ui:required
npm run test:run-detail-delivery-recovery:required
npm run test:packaged-ui-click:required -- --source
~~~

下面的独立复验使用本机 Chrome，需保留本目录及其脚本。每次使用一个新输出名。

~~~powershell
$folder = "test-results/agent-core-repair-20261228/planux"
$run = [guid]::NewGuid().ToString()
node --import tsx "$folder/continuation/runtime.ts" "$folder/continuation/$run.json"
foreach ($group in "plan","goal","narrow","actions","continuation") {
  node "$folder/$group/review.cjs" . $run
}
~~~

检查各组 report.json 的 checks、errors、warnings、network 和 cases 中的 exception。本轮五组均无记录到的页面异常、警告、拦截的外部请求或场景异常。
