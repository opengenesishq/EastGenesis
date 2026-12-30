"""Row-level findings for the archived candidate. No promotion to a live release."""
from collections import Counter
from identity import ARCHIVE, HISTORY, MANIFEST, require

RUN = HISTORY + "verified/run.json"
RETRY = HISTORY + "verified/retries.json"
REPORTS = HISTORY + "reports.csv"
COMMANDS = HISTORY + "commands.csv"
RECEIPTS = HISTORY + "receipts.csv"
CONTROLS = HISTORY + "control-sites.csv"
UI = "ui-probes/r403/ui-only.json"
UI_RETRY = "ui-probes/r403/core-replay.json"
QA = "ui-probes/qa01/README.md"
DS = "ui-probes/controls-dev/README.md"
FIRST = "desktop/r403/first-crosscheck.json"
OLD = "context-review/r403/strict-audit.json"
READING = "context-review/r403/reading.json"
NEW = "context-review/pack-02/real-r1/score.json"
B1 = "context-review/pack-02-evidence/real-b1r1/score.json"
BUDGET = "parallel-budget/r403/budget37.json"
TEAM = "parallel-budget/r403/team.json"
COMPOSER = "parallel-budget/r403/composer.json"
IPC = "parallel-budget/r403/ipc.json"
TREE = "worktree/git403/summary.json"
PACK = "packaging/r403-combined.json"
CROSS = "packaging/r403-cross-check.json"
UPDATE = "packaging/r403-update-names.json"
KB = "ui-probes/knowledge/r403/board.json"
LAB = "ui-probes/knowledge/evidence-lab/"
CODING = {
    "challenge/live-r403-original/results.json": (61, 61),
    "canvas-transfer/retest-r403/live/results.json": (78, 134),
    "canvas-transfer/suite-b/live-first/results.json": (2721, 3080),
}
BLOCKERS = {"REL-02", "QA-02", "E2E-05"}


def crosscheck(a, m, run):
    """Check numerical claims against locked raw reports, never infer a pass from a filename."""
    t = run["tallies"]
    require((t["matched"], t["commands"], t["exitZero"], t["required"], t["replays"]) ==
            (28, 82, 81, 16, 5), "基础入口数量改变")
    retry = a.load(RETRY)
    ui_retry = a.load(UI_RETRY)
    require(retry["manifest"] == ui_retry["manifestSha256"] == MANIFEST and len(retry["lanes"]) == 5
            and ui_retry["initial"]["signal"] == "SIGTERM" and ui_retry["retry"]["code"] == 0, "超时记录不符")
    core = next(r for r in retry["lanes"] if r["lane"] == "core")
    require(core["before"] == ui_retry["initial"]["traceSha256"] and
            core["after"] == ui_retry["retry"]["traceSha256"], "核心复跑不是同一批")
    receipts = a.rows(RECEIPTS)
    require(len(receipts) == t["context"]["receipts"] == 30 and
            all(r["回执摘要"] == "sha256:" + r["接收体 SHA-256"] and r["状态码"] == "200" for r in receipts),
            "回执摘要或状态错误")
    require(len(a.rows(CONTROLS)) == sum(t["controls"].values()) == 570, "控件数量不符")
    for path in (OLD, NEW):
        score = a.load(path)
        require((score["input"], score["output"]) == (run["source"], run["output"]), "长对话版本混用")
    old, new, lab = (a.load(p) for p in (OLD, NEW, B1))
    require((old["passed"], old["total"], old["modelFields"], old["applicationFields"]) == (4, 4, 26, 28)
            and (new["passed"], new["total"], new["appFields"], new["appAcks"]) == (1, 4, 17, 10)
            and (lab["passed"], lab["appFields"], lab["appAcks"]) == (3, 21, 12)
            and lab["input"] != run["source"] and lab["output"] != run["output"], "旧题、新题或 B1 归因错误")
    require(any("矛盾" in item["reading"] for item in a.load(READING)), "缺自由摘要问题")
    for path in (BUDGET, TEAM, UI, KB):
        v = a.load(path)
        require(v["manifestSha256"] == MANIFEST and not v.get("preview") and
                (v.get("synthetic") or v.get("syntheticTraffic")), "模拟结果缺少来源 " + path)
    budget = a.load(BUDGET)
    require((budget["passed"], budget["total"], budget["attempts"], budget["events"],
             budget["accepted"], budget["external"], budget["externalBillingVerified"]) ==
            (37, 37, 66, 128, 57, 0, False) and all(r["passed"] for r in budget["checks"]), "预算复验不符")
    require(a.load(TEAM)["verification"]["unknown"] == 2, "缺未核费用")
    for name in (COMPOSER, IPC):
        s = a.load(name)
        require(s["manifest"] == MANIFEST and s["main"] == m["outputs"]["out/main/index.js"]
                and len(s["calls"]) == 5, "父任务来源不符")
    s = a.load(COMPOSER)
    require(s["third"]["draft"] and s["third"]["inChat"] and not s["history"]["active"]
            and "pristine queued Run" in " ".join(s["fourth"]["visible"]), "丢失失败发送证据")
    d = a.load(FIRST)
    require(d["scope"] == "desktop-original-first-runs" and d["status"] == "failed" and
            d["candidate"] == dict(source=run["source"], build=run["output"],
                                   support=m["supportDigest"], manifest=MANIFEST), "桌面首轮版本不符")
    total = d["scenarioCounts"]["all"]
    require((total["passed"], total["total"], d["chromeFirstRead"], d["chromeReopened"], d["chromeTrials"]) ==
            (86, 87, 0, 3, 3), "首轮统计不可用复跑替代")
    w = a.load(TREE)
    require(w["identity"]["manifestSha256"] == MANIFEST and w["result"]["original"]["exits"] == [1, 1]
            and w["result"]["exit"] == 2 and sum(w["result"]["supplemental"].values()) == 38
            and w["result"]["supplemental"]["nativeFileLink"] == 0, "文件链接结论错误")
    for name, expected in CODING.items():
        r = a.load(name)
        require(len(r["fingerprint"]) == 6 and all(
            m["files"].get(k, m["outputs"].get(k)) == v for k, v in r["fingerprint"].items()
        ), "代码评测来源不符 " + name)
        h = r["after"]["hidden"]
        require((h["passed"], h["total"]) == expected and r["score"]["modelSolved"] == (expected[0] == expected[1]),
                "代码语义分数不符")
    pack, cross, update = (a.load(p) for p in (PACK, CROSS, UPDATE))
    require(pack["manifestSHA256"] == update["manifestSHA256"] == MANIFEST and
            pack["installer"] == cross["installer"] == update["installer"] and
            pack["output"] == cross["output"] == run["output"] and "unsigned" in pack["mode"]
            and pack["passed"] == 25 and pack["fileCount"] == 437
            and update["originalGuardCode"] == 1 and update["originalUnchanged"], "解包核验或更新原判不符")
    for case in ("baseline", "coverage"):
        lab = a.load(LAB + case + "/measurement.json")
        require(lab["preview"] and not lab["releaseClaim"] and lab["result"]["questions"] == 24
                and all(row["emptyForNoAnswer"] == 4 and row["unanswerable"] == 6
                        for row in lab["result"]["scores"].values()), "检索对照不能计入验收")


def findings(a):
    # A supporting summary has a different status from a directly inspectable report.
    entries = {}

    def put(key, grade, note, *paths):
        require(key not in entries and paths, "重复或无依据 " + key)
        entries[key] = (grade, note, paths)

    for row in a.load(UI)["checks"]:
        require(row["status"] == "passed", "界面原判不符")
        put(row["id"], "专项记录", row["summary"] + " 合并入口原件缺失，本项仅计一次。", UI, *row["evidence"])
    put("PLAN-01", "汇总记录", "31 组按压中含 14 组键盘检查，长按 Enter 只批准一次。缺双窗原始轨迹。", RUN, REPORTS)
    put("PACK-01", "汇总记录", "3 种目标表达、30 份接收记录、182 次逐字核对、6 次重启追问。请求正文未随仓库交接。", RECEIPTS, RUN, COMMANDS)
    put("CTX-01", "汇总记录", "容量契约和进程运行入口有通过记录。各档窗口、输出预留与工具细项须补原报告。", REPORTS, HISTORY + "required.csv")
    put("GOAL-01", "汇总记录", "目标创建、任务编译和计划确认有通过记录，修订后失效与重试缺原始交互证据。", REPORTS, RUN, "goal-audit/r403/report.md")
    put("GOAL-02", "发现失败", "并发预算 37/37，66 次尝试、128 条事件、57 次模拟发送，外部调用 0。中断后仍有 2 笔待核。失败消息留在草稿却也进入对话，重启后仅见历史，父任务再发出现底层路由错误。", COMPOSER, IPC, TEAM, BUDGET, "goal-audit/r403/report.md", "goal-audit/r403/meter.md")
    put("PACK-02", "发现失败", "新题 1/4，字段 17/28，收悉 10/12。旧题 4/4，模型 26/28，应用 28/28。自由摘要同时称 V-37 重新待核且没有未完成事项。", NEW, READING, OLD, "context-review/pack-02/protocol.md")
    put("PACK-03", "汇总记录", "超窗恢复 130 项，摘要故障 12 组。原始草稿、附件与失败轨迹缺失。", RUN, COMMANDS)
    put("CTX-02", "汇总记录", "预览 26 项、过期拒绝 9 次。静置读取和乱序细节需原件。", RUN, REPORTS, RECEIPTS)
    put("CTX-03", "部分证据", "传输与范围各 18 例、组合 12 例。逐条回执摘要可核，媒体与子任务组合仍欠。", RECEIPTS, RUN)
    put("CTX-04", "汇总记录", "压缩包持久化和生命周期入口有通过记录。原始损坏、清理失败与跨会话隔离样本未交接。", REPORTS, HISTORY + "required.csv")
    put("CORE-QA", "专项记录", "首轮 5 组超时已保留。核心入口首次 SIGTERM，完整复跑退出 0。必要入口 16/16，默认 67 组、核心 21 组有复用。82 条命令中 81 条退出 0。", RETRY, UI_RETRY, HISTORY + "required.csv", COMMANDS, RUN)
    put("SES-01", "汇总记录", "重启与侧栏入口可追溯，完整复跑保留。两窗的原始状态和追问日志待补。", UI_RETRY, REPORTS, QA, RUN)
    put("APR-01", "汇总记录", "13 种审批场景，28 次单次效果检查。双窗与失效轨迹只留摘要。", RUN, COMMANDS)
    put("ROUTE-01", "汇总记录", "本机服务复查 25 组，主备回环解包样本 12 次。真实供应商与账号轮换仍需验收。", REPORTS, RUN, CROSS)
    put("REL-01", "汇总记录", "发布门禁有报告摘要，身份登记和并发冲突要补原始证据。", REPORTS, COMMANDS)
    put("REL-02", "发布阻断", "本地候选未签名，缺安装后实物、发布者、信任链与可信时间戳。", PACK, CROSS, UPDATE)
    put("QA-01", "部分证据", "复验说明记载 150 行中 26 行复用。124 个独立命令与断言组合，55 个有旧反例，69 个缺具名反例。逐条对照未交接。", QA, UI_RETRY, "ui-probes/r403/subcommands.csv")
    put("KEY-01", "部分证据", "身份轮换、配置重启和服务回环有记录，系统保管库故障、实账和撤权未联验。", REPORTS, RUN)
    put("AUD-01", "汇总记录", "原生工具审计与效果入口清单有报告记录，决定回环 42 例。未核对全部实际效果原文。", RUN, REPORTS, COMMANDS)
    put("QA-02", "发布阻断", "未签名解包功能 25/25，安装、升级、恢复、回退与卸载未执行。原更新清单校验失败。", UPDATE, PACK, CROSS, RETRY, "field-kit/README.md")
    put("UI-04", "部分证据", "任务图检查 118 项，语言、平台键名、输入法和读屏仍需实机逐页核对。", RUN, "ui-probes/r403/summary.json", PACK)
    put("DS-01", "部分证据", "登记 570 处，含旧按钮类名 270 处。缺原登记差异与 68 处下拉样本重测。", CONTROLS, DS, RUN)
    put("DS-02", "部分证据", "无基础外观按钮 70 处。桌面键盘专项另有记录，文件、Office 与冲突页仍欠。", CONTROLS, DS)
    put("DS-03", "部分证据", "表单 29 项、168 次探测。状态和通知入口仍需逐项核对。", RUN, CONTROLS, DS)
    put("DS-04", "部分证据", "审批等待、操作中接管与未知写入有记录。首轮撤权未进入审批，系统框与业务框的逐项对照不全。", FIRST, DS, RUN)
    put("DS-05", "汇总记录", "原说明记载 203 行登记没有余量，已归档 570 处标记。原 limits 和合并结果文件缺失。", CONTROLS, DS, RUN)
    put("E2E-01", "部分证据", "已有四项界面抽样，六个设置页的操作轨迹、截图、持久化前后值未齐。", UI, DS, RUN)
    put("E2E-02", "发现失败", "桌面首轮 86/87，接管 28/29、单步 30/30、教学 28/28。Chrome 冷启动首读 0/3，重开 3/3。撤权单独复跑不覆盖首次失败，实体触摸与读屏仍待实机。", FIRST, "desktop/r403/cold-review.json", "desktop/r403/scenario-review.json", "desktop/r403/复验结论.md")
    put("E2E-03", "部分证据", "原本机模型 7 套 41 例、165 次请求。另有长对话新题失败。真实厂商、费用及真实中断未验证。", RUN, HISTORY + "model-cases.csv", NEW, TEAM)
    put("E2E-04", "发现失败", "原 Office 缺 Git 历史，独立副本 44 项通过。Windows 原生文件链接两次 EPERM，38 个补充场景通过，原入口仍未通过。", TREE, COMMANDS, RUN, REPORTS)
    put("E2E-05", "发布阻断", "437 件载荷、184 个编译输出。解包计时与功能检查不覆盖安装升级，原始更新清单仍失败。", UPDATE, PACK, CROSS, "packaging/r403-launch.csv")
    put("NEXT-01", "发现失败", "库存 61/61。画布 78/134，第三个文件未完成。新盲题 2721/3080，三个文件均写入并读回，选择逻辑仍错误。", *CODING)
    put("NEXT-02", "部分证据", "本机无头评审命令退出正常，实际 CI、分支保护和人工放行仍待验证。", COMMANDS)
    put("NEXT-03", "部分证据", "效果入口有清单记录。跨工作区重新授权、撤权和缓存清理未全验。", REPORTS)
    put("NEXT-04", "发现失败", "固定长对话旧题 4/4，新题 1/4。多模态真实输入、模型容量与外发范围另验。", NEW, OLD, READING)
    put("IDEA-01", "部分证据", "已有简化工作区回归记录，资料入口及设置分组的范围待定。", REPORTS, UI)
    put("IDEA-02", "部分证据", "知识库 4 组 97 项为模拟检查。另有 24 题开发对照，两种检索在无答案题中都误召回 2/6。最终回答未验证。", KB, "ui-probes/knowledge/r403/review.json")
    put("IDEA-03", "部分证据", "Office 独立 Git 副本与研究报告回环分开验证，跨工具原文到成稿仍需串联。", COMMANDS, REPORTS, RUN)
    put("IDEA-04", "部分证据", "本机推理、团队调度和协作会话有独立记录。未证明多后端、外部协作平台可用。", RUN, HISTORY + "model-cases.csv", TEAM)
    return entries


def build_rows(a, missing):
    base, mapping = a.rows("current.csv"), a.rows("board-map.csv")
    require([r["编号"] for r in base] == [r["编号"] for r in mapping], "看板顺序错配")
    notes = findings(a)
    ids = {r["编号"] for r in base}
    require(ids == set(notes) and len(ids) == len(base) == 43, "条目缺失或重复")
    require({k for k, v in notes.items() if v[0] == "发布阻断"} == BLOCKERS, "不可更改发布阻断")
    require({r["编号"] for r in a.rows("next.csv")} == {r["编号"] for r in base
            if r["原状态"] not in ("后续", "待定")}, "本期范围错配")
    separate = {
        "PACK-02": {B1: "B1 独立版本 3/4，字段 21/28，收悉 12/12。"},
        "E2E-02": {"desktop/r403/repeat-review.json": "后续追试单列，首轮不变。"},
        "IDEA-02": {LAB + "baseline/measurement.json": "R403 开发对照，非正式验收。",
                    LAB + "coverage/measurement.json": "coverage-v1 独立改动。"},
    }
    result = []
    for r, spec in zip(base, mapping):
        key = r["编号"]
        grade, note, selected = notes[key]
        kept = list(selected)
        absent = {}
        for raw in spec["候选证据相对路径模板"].split("|"):
            if not raw:
                continue
            path = raw.format(tag="r403")
            if ARCHIVE + HISTORY + path in a.hashes:
                kept.append(HISTORY + path)
            elif ARCHIVE + path in a.hashes:
                kept.append(path)
            elif path in missing:
                absent[HISTORY + path] = missing[path]
            else:
                absent[path] = None
        for name in [*kept, *separate.get(key, {})]:
            a.read(ARCHIVE + name)
        scope = r["原状态"] if r["原状态"] in ("后续", "待定") else "本期"
        result.append(dict(id=key, title=r["目标"], priority=r["优先级"], scope=scope, grade=grade, note=note,
                           original=r["原验收条件"], exit=r["退出依据"], owner=r["建议负责方向"],
                           files={name: a.sources[ARCHIVE + name] for name in dict.fromkeys(kept)},
                           separate=separate.get(key, {}), absent=absent))
    require(Counter(row["scope"] for row in result) == {"本期": 35, "后续": 4, "待定": 4}, "分组数量错误")
    return result
