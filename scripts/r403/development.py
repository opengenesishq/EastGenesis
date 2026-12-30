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
    "verification": "隔离复跑",
}

# For rows without a targeted retest record the concrete missing evidence.
# Keep the original acceptance text and exit criteria in the expandable section.
WORK = {
    "MODE-01": ("待核对首页和独立窗的三档权限、两种输入与最终策略。", []),
    "PLAN-01": ("待在两扇独立窗口验证查看、确认和撤销。", []),
    "PACK-01": ("合成会话经两次压缩、三个后续进程重载。仍缺应用冷启动与真实追问。", ["continuity", "memory"]),
    "CTX-01": ("按整轮核算，回放含分隔符。需逐模型验证接收端实际请求。", ["context", "continuity"]),
    "GOAL-01": ("待补修订过程中旧计划失效和重试的完整交互。", []),
    "GOAL-02": ("核算差分、调度轮换和费用定位分开验证。失败后的并行计划仍需重新规划、审批。", ["capacity", "budget-index", "charges"]),
    "PACK-02": ("已知逻辑探针 123/123。独立新题的模型响应、截断和冲突仍需复测。", ["context", "continuity"]),
    "PACK-03": ("超出容量时拒绝发送。恢复稿、附件和摘要失败仍需逐项核对。", ["continuity"]),
    "CTX-02": ("需复核附件等价、接收方切换和空闲预览。", []),
    "CTX-03": ("复核跨协议输入、重试与接收方。尚缺媒体和子任务组合的实际外发记录。", ["continuity", "routing"]),
    "CTX-04": ("核对已撤销记忆与旧格式覆盖。完整压缩包的生命周期仍单独验收。", ["memory"]),
    "CORE-QA": ("固定源码、分开运行脚本与组件检查。原有入口的首轮超时继续保留。", ["verification"]),
    "SES-01": ("独立进程验证本地连续性。仍待完整应用和多窗口重开。", ["continuity", "memory"]),
    "APR-01": ("旧轮审批到达不会批准新轮。仍需两个实际窗口并发批准同一操作。", ["coding-recovery"]),
    "ROUTE-01": ("模拟停止、重试、接替和无连接。待核对真实重启冷却期的供应商状态。", ["routing"]),
    "REL-01": ("固定源码并复建。打包身份与并发登记需在同一候选复测。", ["verification"]),
    "REL-02": ("更新清单只使用无效安装器样本。缺正式双实物和签名校验。", ["update-manifest"]),
    "QA-01": ("核对审批中断、工具读回和请求账本。未覆盖应用整机恢复。", ["coding-recovery", "routing"]),
    "KEY-01": ("无连接和故障接替有模拟检查。真实凭据可选条件另验。", ["routing"]),
    "AUD-01": ("写入与读回分别记账，失败保留。待核对完整用户操作因果链。", ["coding-recovery"]),
    "QA-02": ("开发复跑不能确认同一正式候选的安装表现。", ["verification"]),
    "UI-01": ("待复核附件占据多行时的追问与排队入口。", []),
    "UI-02": ("待用小窗口逐项核对厂商分类和键盘选择。", []),
    "UI-03": ("待复核折叠内容和源码命中的跳转、返回。", []),
    "UI-04": ("新增中英文面板与键盘交互检查。全局文案和跨平台按键另验。", ["desktop"]),
    "DS-01": ("待逐项核对同名操作和旧样式残留。", []),
    "DS-02": ("桌面面板焦点和模态框已复测。其余复合控件和页签尚缺证据。", ["desktop"]),
    "DS-03": ("待复核各状态的统一通知、表单反馈和屏幕阅读器。", []),
    "DS-04": ("待按系统确认、一次性操作和业务审批分别复核。", []),
    "DS-05": ("待复核样式约束在实际变更和持续集成中的表现。", []),
    "E2E-01": ("已有局部组件和窄窗口检查。逐页真人签收仍待完成。", ["desktop", "charges", "knowledge"]),
    "E2E-02": ("离线组件只验证授权、键盘和失效。Chrome 冷启动与真机输入仍需独立桌面。", ["desktop"]),
    "E2E-03": ("模拟三种协议的停止、恢复和迟到回调。真实服务及实际费用待核对。", ["routing", "charges"]),
    "E2E-04": ("临时文件、独立写锁与版本复核通过专项。原生文件符号链接权限仍受限。", ["workspace-lock", "coding-recovery"]),
    "E2E-05": ("仍缺同一候选的安装、升级、回退和独立设备性能。", ["update-manifest"]),
    "NEXT-01": ("逐文件检查形参和返回式，分开显示写入、读回、测试。未重跑真实语义盲题和完整撤回。", ["coding", "coding-recovery"]),
    "NEXT-02": ("本地固定提交验证可复跑。远程 CI 和人工审核未验证。", ["verification"]),
    "NEXT-03": ("待复核技能、Hook 和 MCP 切换工作区或撤权时的缓存。", []),
    "NEXT-04": ("合成请求含附件和切换，保留截断提示。真实多模态新盲题待测。", ["context", "continuity", "routing"]),
    "IDEA-01": ("首页与设置分组的产品范围待确认。", []),
    "IDEA-02": ("同一 24 题开发对照两条路径均命中 20/20 字段、拒答 6/6。仍需独立新语料。", ["knowledge"]),
    "IDEA-03": ("原文片段与索引已隔离。跨工具写入并读回最终文档仍需复验。", ["coding-recovery", "knowledge"]),
    "IDEA-04": ("本地合成负载覆盖并发和轮换，真实推理与团队协作另验。", ["capacity"]),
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
