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
    "plan": "双页审批与修订",
    "plan-recipient": "审批接收方",
    "project-feedback": "项目测试反馈",
    "knowledge-storage": "会话资料存取",
    "controls": "窄屏审批与确认",
    "controls-fields": "设置字段与回焦",
    "extensions": "技能与 MCP",
    "goal-publication": "启动回执与归档",
    "preparation-permission": "准备区授权与撤回",
    "preparation-permission-followup": "首次授权与界面读回",
    "refactor": "重命名与并发撤回",
    "desktop-startup": "首读与就绪信号",
    "context-recovery": "摘要故障与原话",
    "resource-budget": "资料截断与正文范围",
    "home-entry": "首页、设置与分叉草稿",
    "circuit": "冷却与并发试探",
    "route-restart": "重开后接收方",
    "merge-rollback": "合并与恢复",
    "context-attribution": "原话归属与窗口限制",
    "session-source": "重开、分叉与旧稿",
    "bindings-protocol": "跨文件参数测试规范",
    "handoff-authors": "跨协议说话人归属",
    "memory-continuity": "记忆撤回后重开",
    "memory-actions": "版本与记忆操作",
    "desktop-pause": "桌面暂停与接管",
    "desktop-cancel": "跟随取消与跨页撤权",
    "desktop-snapshot": "Chrome 快照交付",
    "bindings": "参数来源",
    "bindings-assertions": "断言与业务盲测",
    "test-continuity": "测试结果失效",
    "health-history": "冷却与重开记录",
    "key-completion": "迟到的密钥回执",
    "routing-preflight": "请求发送前撤权",
    "verification": "隔离复跑",
}

# For rows without a targeted retest record the concrete missing evidence.
# Keep the original acceptance text and exit criteria in the expandable section.
WORK = {
    "MODE-01": ("两种窗口入口覆盖 25 个策略场景、24 组约束和 11 个本地回执及草稿情形。实际窗口切换另验。", ["goals"]),
    "PLAN-01": ("合同 15 项、双页组件 86 项，主进程接收方 37 项、IPC 12 项。真实客户端双窗和模型仍待测。", ["goals", "plan", "plan-recipient"]),
    "PACK-01": ("四个进程检查工具回放、重启、二次压缩的归属。真实客户端冷启动和模型追问另验。", ["continuity", "memory", "goals", "context-recovery", "context-attribution", "handoff-authors", "memory-continuity"]),
    "CTX-01": ("旧 8,192 上限及新 12,288 上限均有压力检查，另核对原话归属与摘要超额。真实模型另验。", ["context", "continuity", "context-recovery", "context-attribution", "handoff-authors", "memory-continuity"]),
    "GOAL-01": ("复核修订、重试、旧决定失效与等待时项目归档。两页共享计划存储，安装版重开和真实重新规划另验。", ["goals", "plan", "plan-recipient", "goal-publication", "session-source"]),
    "GOAL-02": ("保留原并发上限，重启、旧子任务、撤回重批和停止父任务均有反例。审批流程 37 项，外部执行另验。", ["goals", "parallel", "plan-recipient", "goal-publication", "capacity", "budget-index", "charges", "verification"]),
    "PACK-02": ("原实模 1/4 与实验 3/4 不变。逻辑探针 123/123，原话归属迁移 60/60，交接作者 45/45，仍待新盲题。", ["context", "continuity", "context-recovery", "context-attribution", "handoff-authors"]),
    "PACK-03": ("保留 Windows 回执失败。摘要故障与三协议工具回放另测，Chat 26 项、超限 5 项。真实网关与故障恢复仍待测。", ["continuity", "drafts", "draft-storage", "context-recovery", "context-attribution", "memory-continuity", "handoff-authors"]),
    "CTX-02": ("输入框 26 项、双语外发面板 42 项，含附件、接收方、正文大小与截断。实际服务另验。", ["project-preview", "drafts", "draft-storage", "resource-budget", "context-attribution", "handoff-authors"]),
    "CTX-03": ("三协议分别核对版本、接收方和项目正文，资料范围 32 项。超限省略仍受外发约束。真实媒体与子任务组合待测。", ["project-preview", "continuity", "routing", "resource-budget", "context-attribution", "memory-continuity", "routing-preflight"]),
    "CTX-04": ("压缩包生命周期 9 项。会话资料归属与清理 53 项，首发争用 10 项。真实断电、安装迁移仍待验证。", ["goals", "memory", "durable-inventory", "knowledge-storage", "memory-continuity", "memory-actions"]),
    "CORE-QA": ("保留 130/132、131/132、162/164 三轮完整失败及早期超时。3622a5c 完整离线复验 185/185，新增代码另验。", ["verification"]),
    "SES-01": ("重开与旧稿 168 项。记忆撤回原组 21/54 到 51/54，含 1 失败和 2 不可判。面板并发 41 项，客户端重开另验。", ["continuity", "memory", "draft-storage", "session-source", "route-restart", "memory-actions", "memory-continuity", "handoff-authors"]),
    "APR-01": ("双页批准与撤回，接收方和用户决定失效，准备区授权 47 项，首次发布异常 19 项。客户端并发仍待复测。", ["coding-recovery", "parallel", "plan", "plan-recipient", "preparation-permission", "preparation-permission-followup"]),
    "ROUTE-01": ("候位、冷却、重开 16 阶段及迟到密钥回执 32 项。三协议发送前变更 80 个场景，真实供应商另验。", ["routing", "circuit", "route-restart", "health-history", "key-completion", "routing-preflight"]),
    "REL-01": ("固定源码并复建。打包身份与并发登记需在同一候选复测。", ["verification"]),
    "REL-02": ("更新清单只使用无效安装器样本。缺正式双实物和签名校验。", ["update-manifest"]),
    "QA-01": ("审批中断、回执争用、工作树替换、重开和请求账本有复测。原 Windows 写入拒绝保留，真实断电待测。", ["coding-recovery", "routing", "code-forge-receipts", "durable-inventory", "goal-publication", "preparation-permission", "merge-rollback", "route-restart", "memory-actions", "health-history", "routing-preflight", "test-continuity"]),
    "KEY-01": ("凭据资格、租约、原生请求核对和迟到回执。发送前撤权、预算和免鉴权等 400 项，真实账号和系统密钥库另验。", ["routing", "route-restart", "key-completion", "routing-preflight"]),
    "AUD-01": ("留存写入、测试失败、撤回、审计不可用及权限实际状态。待核对完整用户操作因果链。", ["project-review", "code-forge-receipts", "coding-recovery", "project-feedback", "preparation-permission-followup", "extensions", "test-continuity", "routing-preflight", "memory-actions"]),
    "QA-02": ("开发复跑不能确认同一正式候选的安装表现。", ["verification"]),
    "UI-01": ("23 个布局场景 318 项。另验首页、设置、返回与任务分叉，正式构建样式另验。", ["discovery", "drafts", "home-entry", "session-source"]),
    "UI-02": ("360 × 540 的双语厂商分类和键盘选择 112 项。完整应用重启待核对。", ["discovery"]),
    "UI-03": ("复核折叠和源码命中、超高消息与阅读位置。三个原始输入缺失，已分列替代样例。", ["discovery", "render"]),
    "UI-04": ("中英文诊断、设置、导航、无障碍名称和动态高亮完成组件复核。全局文案和跨平台按键另验。", ["discovery", "desktop", "home-entry"]),
    "DS-01": ("核对 12 个旧字段、两组主题与长候选，清理 13 处旧标记。仍有 474 处待逐项视觉复核。", ["controls", "controls-fields"]),
    "DS-02": ("桌面焦点、目标子表单返回、设置快捷键返回、历史确认与配置预览取消还焦已复核。其余控件和跨系统切换另验。", ["desktop", "discovery", "controls", "controls-fields", "home-entry", "session-source"]),
    "DS-03": ("核对双语错误、读回失败、动态选择器与可访问名称。系统读屏器仍待复验。", ["discovery", "controls-fields", "preparation-permission-followup"]),
    "DS-04": ("47 个系统调用或原生文件输入静态分类。窄窗审批、取消、确认与授权读回完成组件复核。原生弹窗另验。", ["controls", "controls-fields", "preparation-permission-followup"]),
    "DS-05": ("控件原入口与新增 552 项、设置 728 项、主题样式 288 对。手工例外与远端持续集成待查。", ["controls", "controls-fields"]),
    "E2E-01": ("完成局部组件、窄窗口与长列表复核。逐页真人签收仍待完成。", ["discovery", "render", "desktop", "charges", "knowledge", "desktop-pause", "desktop-cancel", "test-continuity"]),
    "E2E-02": ("授权、暂停、跨页撤权与交付时机。快照故障 80 项、无界面浏览器 42 项。Windows Chrome 冷启动仍为 0/3。", ["desktop", "desktop-startup", "desktop-pause", "desktop-cancel", "desktop-snapshot"]),
    "E2E-03": ("三协议停止、重试、迟到回调与资料版本变化。模拟原生 Chat 重开 16 阶段。真实服务及实际费用另验。", ["routing", "charges", "project-preview", "circuit", "route-restart", "health-history", "key-completion", "routing-preflight"]),
    "E2E-04": ("受控回执、迁移、重构与中断恢复。合并回退 24 项，真实 Git 工作树身份 20 项。Windows 文件符号链接仍受限。", ["workspace-lock", "coding-recovery", "project-review", "durable-inventory", "code-forge-receipts", "goal-publication", "preparation-permission", "knowledge-storage", "refactor", "merge-rollback", "test-continuity", "bindings-assertions"]),
    "E2E-05": ("仍缺同一候选的安装、升级、回退和独立设备性能。", ["update-manifest"]),
    "NEXT-01": ("原语义反例 0/64 保留。双文件 144 个项目中仍有 24 个业务错误。另组脚本化纠错后仅 6/14 满足业务盲测，真实模型待验。", ["coding", "coding-recovery", "project-review", "semantic", "project-feedback", "refactor", "merge-rollback", "bindings-protocol", "bindings", "bindings-assertions", "test-continuity"]),
    "NEXT-02": ("本地固定提交验证可复跑。远程 CI 和人工审核未验证。", ["verification"]),
    "NEXT-03": ("两个临时工作区与三种内存传输。技能和 MCP 缓存、撤权、取消与对账 53 项。Hook 只验迁移预览与禁用。", ["extensions"]),
    "NEXT-04": ("截断、工具恢复与伪造引用有对照。另查说话人及多轮原话，真实多模态新盲题待测。", ["context", "continuity", "routing", "project-preview", "context-recovery", "resource-budget", "context-attribution", "handoff-authors", "memory-continuity"]),
    "IDEA-01": ("原有设置入口中英宽窄 359 项，旧稿隔离 37 项，另测只读查看与跨页更改 27 项。新增入口与分组待决。", ["home-entry", "discovery", "session-source"]),
    "IDEA-02": ("原归档 24 题的两条本地路径均命中 20/20 字段、拒答 6/6。另验缓存、截断和资料清理，仍需独立新语料。", ["knowledge", "knowledge-storage", "resource-budget"]),
    "IDEA-03": ("原文片段与索引已隔离。跨工具写入并读回最终文档仍需复验。", ["coding-recovery", "knowledge"]),
    "IDEA-04": ("本地合成负载覆盖并发、轮换、暂停与迟到交付。真实推理与团队协作另验。", ["capacity", "parallel", "circuit", "merge-rollback"]),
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
