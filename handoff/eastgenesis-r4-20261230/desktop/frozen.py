"""Run the local desktop checks on an existing isolated matrix clone.
Only the files under share/ are intended as a portable status summary.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from matrix import digest, load, process_env, save, verify_files


def verify(root: Path, manifest: dict):
    for key, field in (("files", "inputGroupDigest"), ("outputs", "outputGroupDigest"), ("support", "supportDigest")):
        data = json.dumps(manifest[key], ensure_ascii=False, separators=(",", ":")).encode()
        if hashlib.sha256(data).hexdigest() != manifest[field]:
            raise ValueError("Group digest differs for " + key)
    if load(root / "manifest.json") != manifest:
        raise ValueError("Candidate manifest differs")
    verify_files(root, manifest)


def share(out: Path, report: dict, proof: dict):
    directory = out / "share"
    directory.mkdir()
    labels = {
        "desktop": "协作、接管与回执",
        "step": "单步交接",
        "lesson": "教学与语音",
        "desktop-assist-native": "Windows 双窗口操作",
        "desktop-assist-preview": "窗口预览与隐私",
        "desktop-assist-speech": "指令识别与听写",
        "desktop-practice-audio": "语音练习",
        "desktop-takeover": "接管时序与撤权",
        "desktop-practice-handoff": "单步复核",
        "desktop-checklist": "清单状态",
        "desktop-practice-plan": "本地教学计划",
        "desktop-practice-frames": "音频帧处理",
        "desktop-assist-evidence": "历史回执",
        "office-csv-pair": "周报与演示文稿同源汇总",
        "office-delivery": "四格式交付与恢复",
        "office-native": "周报与演示文稿读写权限",
        "csv-summary": "分组汇总与数值精度",
        "office-layout": "可编辑区域与版式边界",
        "office-revision-lifecycle": "版本与证据",
        "office-delivery-requirements": "Office 交付要求",
        "office-requirements-audit": "原始要求审计",
        "preparation-office": "受限准备区",
        "office-local-revision": "指定位置修订",
        "file-turn-receipt": "文件回执",
        "file-continuation": "跨轮续接",
    }
    rows = []
    for row in report["results"]:
        key = row["name"].removesuffix("-extra")
        title = labels[key] + ("（补充）" if key != row["name"] else "")
        scope = "场景" if key in ("desktop", "step", "lesson") else "脚本"
        amount = len(row["args"]) - 2 if scope == "场景" else 1
        passed = row.get("passedCases", 0) if scope == "场景" else int(row["passed"])
        rows.append({"name":title, "unit":scope, "passed":passed, "total":amount, "verified":row["passed"]})
    summary = {
        "status":proof["status"], "date":proof["finished"][:10], "version":report["build"],
        "source":proof["source"], "compiled":proof["compiled"], "verifiedFiles":proof["counts"],
        "results":rows,
        "limits":"内部工程验证。使用自建窗口、隔离档案、合成输入或脚本化回环服务。未验证真人麦克风、真实模型自主决策、实际客户验收或公开排名。"
    }
    save(directory / "summary.json", summary)
    verdict = "所选检查全部通过" if proof["status"] == "passed" else "有项目需要复核"
    lines = ["# EastGenesis 工程复验", "", f'{summary["date"]} · {summary["version"]} · {verdict}', "",
             "| 验证项 | 计量 | 通过 / 计划 | 结论 |", "| --- | --- | --- | --- |"]
    for item in rows:
        state = "通过" if item["verified"] else "待复核"
        lines.append(f'| {item["name"]} | {item["unit"]} | {item["passed"]} / {item["total"]} | {state} |')
    lines.extend(["", "检查前后均核对源码、构建产物及配套文件。只有两次核对一致的结果才记为整体验证通过。",
                  "", f'源码摘要 `{summary["source"][:16]}`，构建摘要 `{summary["compiled"][:16]}`。', "",
                  summary["limits"], ""])
    (directory / "摘要.md").write_text("\n".join(lines), encoding="utf-8")


def main():
    if len(sys.argv) < 3:
        raise ValueError("python -B -S -X utf8 frozen.py <matrix clone> <new output directory> <group> [groups]")
    root = Path(sys.argv[1]).resolve(strict=True)
    manifest = load(root / "manifest.json")
    verify(root, manifest)
    if sys.argv[2] == "--verify-only":
        print(manifest["inputGroupDigest"], manifest["outputGroupDigest"])
        return
    if len(sys.argv) < 4:
        raise ValueError("Choose at least one group")
    out = Path(sys.argv[2]).resolve()
    out.mkdir(parents=True)
    keys = sys.argv[3:]
    env = process_env(root)
    options = dict(cwd=root, env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    runner = HERE / "run.cjs"
    proof = {"status":"running", "started":datetime.now(timezone.utc).isoformat(),
             "manifest":digest(root / "manifest.json"), "source":manifest["inputGroupDigest"],
             "compiled":manifest["outputGroupDigest"], "support":manifest["supportDigest"],
             "counts":{key:len(manifest[key]) for key in ("files","outputs","support")},
             "driver":digest(runner), "wrapper":digest(Path(__file__)), "groups":keys}
    save(out / "proof.json", proof)
    result = subprocess.run(["node", str(runner), str(root), str(out / "raw"), *keys], **options)
    report = load(out / "raw" / "report.json")
    ok = result.returncode == 0 and report["status"] == "passed" and report["driverDigest"] == proof["driver"]
    if "office" in keys:
        native = HERE / "office-native.cjs"
        native_result = subprocess.run(["node",str(native),str(root),str(out / "office-native.json")], **options)
        info = load(out / "office-native.json")
        valid = native_result.returncode == 0 and info["passed"] == info["total"] == 12
        report["results"].append({"name":"office-native", "passed":valid})
        proof["nativeOffice"] = digest(out / "office-native.json")
        proof["nativeOfficeDriver"] = digest(native)
        ok &= valid
    try:
        verify(root, manifest)
        proof["unchanged"] = True
    except Exception:
        proof["unchanged"] = False
        ok = False
    proof.update(status="passed" if ok else "failed", finished=datetime.now(timezone.utc).isoformat(),
                 result=digest(out / "raw" / "report.json"))
    save(out / "proof.json", proof)
    share(out, report, proof)
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
