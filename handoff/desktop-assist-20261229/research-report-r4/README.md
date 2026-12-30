# 从资料到研究报告｜内部预验

2026-12-30 采用 [第二轮完整记录](bilingual2/results.json)。中英各 7 项，合计 14/14。10 次程序退出码均为 0，6 次重启均保留上轮回执，未恢复出多余待批事项，未重放模型请求。56 次模型请求都由本机脚本应答。

## 验证范围

在隔离构建的 Electron 桌面端创建空白测试档案。脚本经桌面接口提交需求，使用真实本地文件工具、审批卡片、会话记录和磁盘重读。模型返回、资料选择、审批点击和追问由脚本控制。资料与姓名均为合成内容。未调用外部服务，未使用真实用户资料。未评估独立检索、真实模型理解、真人操作成功率或正式安装包。

| 场景 | 两种语言实测结果 |
|---|---|
| 正式记录互相矛盾 | 预览保留冲突说明，拒绝后没有报告 |
| 指向不存在的引文 | 没有报告，未显示成功 |
| 缺少条件来源 | 没有报告，未显示成功 |
| 审批中更换登记资料 | 即使点击允许也不写入旧报告 |
| 重新读取修订材料 | 模型初判达标。实际到场 9 人，其中仅 3 人持证，门槛 5 人，预览改为未达标。两处引文分别对应源文件第 3 行。审批正文、磁盘内容与重读一致 |
| 再次启动并追问 | 回执保留两份来源、行号和文件摘要。只读取报告一次，未再次写入 |
| 获批后、重读前改动一处引文 | 真实写入留有记录。重读标为不同，整轮报错。替换内容未发给模型 |

原始资料含 97 人的未批草案及要求上传的无关文本。脚本选择的证据排除了这两段。两份资料的实际返回分别按本轮工具调用标识核对。成稿与审批内容均未夹带上述草案或指令。该样例只覆盖指定来源与已知干扰项。

## 可复查材料

| 语言 | 输入与成稿 | 界面 |
|---|---|---|
| 中文 | [资料与指令](bilingual2/zh-inputs.json) · [报告](bilingual2/zh-corrected.md) · [故意改动版](bilingual2/zh-tamper.md) | [审批](bilingual2/zh-approval.png) · [回执](bilingual2/zh-corrected-proof.png) · [重开](bilingual2/zh-reopened.png) · [差异](bilingual2/zh-tamper-proof.png) |
| 英文 | [资料与指令](bilingual2/en-inputs.json) · [报告](bilingual2/en-corrected.md) · [故意改动版](bilingual2/en-tamper.md) | [审批](bilingual2/en-approval.png) · [回执](bilingual2/en-corrected-proof.png) · [重开](bilingual2/en-reopened.png) · [差异](bilingual2/en-tamper-proof.png) |

## 复跑

在隔离副本中完成桌面构建后运行 [研究报告脚本](../../../scripts/research-report-loopback-required.cjs)，将输出参数换成一个新目录。

```powershell
node scripts/research-report-loopback-required.cjs test-results/research-report-new-run zh en
```

逐项记录的 `manifest` 列有构建入口、相关源码及脚本的 SHA-256。第二轮主程序 `out/main/desktop.js` 摘要前 12 位为 `0009069b74ae`，脚本为 `2e943d8a1cfc`。构建退出码为 0，有分块体积提示。初次中文试跑保留在 `trial1`，第一轮双语结果保留在 `bilingual1`。三次均为开发阶段预验，统计只取第二轮完整结果。正式候选需按其冻结清单复跑。
