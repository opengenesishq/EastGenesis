"""Map local R404 evidence to R403 questions, without updating their grades."""
from identity import REPORT, require

# A development result may illuminate several requirements. None of the
# following grants credit for a gate that requires real hardware or a person.
REPORTS = {
    "workspace-lock": "工作区写锁",
    "capacity": "并发与轮换",
    "desktop": "桌面预览与键盘",
    "budget-index": "账本等价性",
    "charges": "预算提示与原任务",
    "update-manifest": "更新清单",
    "context": "压缩与原文",
    "memory": "跨会话记忆",
    "continuity": "重载与交接",
    "coding": "多文件编辑",
    "coding-recovery": "轮次与读回",
    "knowledge": "来源、引用与拒答",
    "routing": "路由中断与重试",
    "goals": "目标修订与任务策略",
    "parallel": "父任务与子任务恢复",
    "project-review": "逐块撤回与项目测试",
    "semantic": "提案与行为差异",
    "project-preview": "外发与资料版本",
    "durable-inventory": "文件写入清单",
    "code-forge-receipts": "失败回执",
    "drafts": "输入框与草稿",
    "draft-storage": "追问落盘",
    "discovery": "双语查找与入口",
    "render": "虚拟列表与阅读位置",
    "verification": "隔离复跑",
}

# For rows without a targeted retest record the concrete missing evidence.
# Keep the original acceptance text and exit criteria in the expandable section.
WORK = {
    "MODE-01": ("两种窗口入口覆盖 25 个策略场景、24 组约束和 11 个本地回执及草稿情形。实际窗口切换另验。", ["goals"]),
    "PLAN-01": ("计划合同通过 15 项。仍需两扇独立窗口争用同一批准及撤回。", ["goals"]),
    "PACK-01": ("合成会话经两次压缩、三个后续进程重载。压缩包完成本地保存和重载。仍缺应用冷启动与真实追问。", ["continuity", "memory", "goals"]),
    "CTX-01": ("按整轮核算，回放含分隔符。需逐模型验证接收端实际请求。", ["context", "continuity"]),
    "GOAL-01": ("复核修订替换、旧版拒绝及重启后旧请求。待核对重新规划失败与两窗同步。", ["goals"]),
    "GOAL-02": ("暂停后误派发、旧子任务重复执行均有失败对照。保留原并发限制，重新规划、审批与外部结果另验。", ["goals", "parallel", "capacity", "budget-index", "charges"]),
    "PACK-02": ("已知逻辑探针 123/123。独立新题的模型响应、截断和冲突仍需复测。", ["context", "continuity"]),
    "PACK-03": ("复核超限拒发、恢复稿、撤回与附件。保留 Windows 回执替换失败，摘要故障仍需单独验证。", ["continuity", "drafts", "draft-storage"]),
    "CTX-02": ("输入框离线核对 26 项，含同大小不同内容的附件、接收方切换与空闲预览。应用实发另验。", ["project-preview", "drafts", "draft-storage"]),
    "CTX-03": ("三协议拦截请求，复核资料版本变化、重试与接收方。尚缺媒体和子任务组合的实际外发记录。", ["project-preview", "continuity", "routing"]),
    "CTX-04": ("压缩包生命周期 9 项，含旧格式、邻近项目与删除中断。仍需独立迁移和断电复测。", ["goals", "memory", "durable-inventory"]),
    "CORE-QA": ("固定源码、分开运行脚本与组件检查。原有入口的首轮超时继续保留。", ["verification"]),
    "SES-01": ("独立进程核对本地连续性，保留追问落盘首次拒绝。仍待完整应用和多窗口重开。", ["continuity", "memory", "draft-storage"]),
    "APR-01": ("旧轮审批不批准新轮，父任务暂停阻止派发。仍需两个实际窗口并发批准同一操作。", ["coding-recovery", "parallel"]),
    "ROUTE-01": ("模拟停止、重试、接替和无连接。待核对真实重启冷却期的供应商状态。", ["routing"]),
    "REL-01": ("固定源码并复建。打包身份与并发登记需在同一候选复测。", ["verification"]),
    "REL-02": ("更新清单只使用无效安装器样本。缺正式双实物和签名校验。", ["update-manifest"]),
    "QA-01": ("核对审批中断、写入登记、失败回执争用和请求账本。未覆盖应用整机恢复。", ["coding-recovery", "routing", "code-forge-receipts", "durable-inventory"]),
    "KEY-01": ("无连接和故障接替有模拟检查。真实凭据可选条件另验。", ["routing"]),
    "AUD-01": ("写入、读回、逐块撤回与失效的测试分别留痕。待核对完整用户操作因果链。", ["project-review", "code-forge-receipts", "coding-recovery"]),
    "QA-02": ("开发复跑不能确认同一正式候选的安装表现。", ["verification"]),
    "UI-01": ("23 个布局场景 318 项，包含带附件追问与排队操作。正式构建样式另验。", ["discovery", "drafts"]),
    "UI-02": ("360 × 540 的双语厂商分类和键盘选择 112 项。完整应用重启待核对。", ["discovery"]),
    "UI-03": ("复核折叠和源码命中、超高消息与阅读位置。三个原始输入缺失，已分列替代样例。", ["discovery", "render"]),
    "UI-04": ("中英文诊断、导航、无障碍名称与动态高亮完成组件复核。全局文案和跨平台按键另验。", ["discovery", "desktop"]),
    "DS-01": ("待逐项核对同名操作和旧样式残留。", []),
    "DS-02": ("桌面焦点、模态框、查找返回和厂商键盘选择已复测。其余控件和页签另验。", ["desktop", "discovery"]),
    "DS-03": ("检查双语错误、提示和浏览器无障碍树。全局通知、表单与系统读屏器仍需核对。", ["discovery"]),
    "DS-04": ("待按系统确认、一次性操作和业务审批分别复核。", []),
    "DS-05": ("待复核样式约束在实际变更和持续集成中的表现。", []),
    "E2E-01": ("完成局部组件、窄窗口与长列表复核。逐页真人签收仍待完成。", ["discovery", "render", "desktop", "charges", "knowledge"]),
    "E2E-02": ("离线组件只验证授权、键盘和失效。Chrome 冷启动与真机输入仍需独立桌面。", ["desktop"]),
    "E2E-03": ("模拟三协议停止、重试、迟到回调与资料版本变化。真实服务及实际费用待核对。", ["routing", "charges", "project-preview"]),
    "E2E-04": ("核对临时文件、独立写锁、失败回执与撤回预演。原生文件符号链接权限仍受限。", ["workspace-lock", "coding-recovery", "project-review", "durable-inventory", "code-forge-receipts"]),
    "E2E-05": ("仍缺同一候选的安装、升级、回退和独立设备性能。", ["update-manifest"]),
    "NEXT-01": ("两文件写入、读回、测试、逐块撤回已重放。故意写错的业务反例仍为 0/64。真实模型新盲题未测。", ["coding", "coding-recovery", "project-review", "semantic"]),
    "NEXT-02": ("本地固定提交验证可复跑。远程 CI 和人工审核未验证。", ["verification"]),
    "NEXT-03": ("待复核技能、Hook 和 MCP 切换工作区或撤权时的缓存。", []),
    "NEXT-04": ("合成请求含附件、资料更新和切换，保留截断提示。真实多模态新盲题待测。", ["context", "continuity", "routing", "project-preview"]),
    "IDEA-01": ("首页与设置分组的产品范围待确认。", []),
    "IDEA-02": ("同一 24 题开发对照两条路径均命中 20/20 字段、拒答 6/6。仍需独立新语料。", ["knowledge"]),
    "IDEA-03": ("原文片段与索引已隔离。跨工具写入并读回最终文档仍需复验。", ["coding-recovery", "knowledge"]),
    "IDEA-04": ("本地合成负载覆盖并发、轮换、暂停与迟到交付。真实推理与团队协作另验。", ["capacity", "parallel"]),
}


def development(rows):
    require(len(rows) == len(WORK) and list(WORK) == [row["id"] for row in rows], "研发映射与原清单不符")
    used = set()
    for row in rows:
        note, refs = WORK[row["id"]]
        require(note.strip() and len(set(refs)) == len(refs), row["id"] + " 缺说明或重复引用")
        for ref in refs:
            require(ref in REPORTS and (REPORT / (ref + ".md")).is_file(), row["id"] + " 研发记录缺失")
        used.update(refs)
        yield dict(row, progress=note, reports={ref: REPORTS[ref] for ref in refs})
    require(used == set(REPORTS), "存在未关联的研发记录")
