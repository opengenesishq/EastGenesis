"""Read-only access to the original handoff tree, even after development resumes."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = "35bf3d6bed863d156edeca05fb42afaf7f6540ac"
SOURCE = "5897e1b514145de3dfc1803baa0709a9b1fd89d9"
ARCHIVE = "handoff/eastgenesis-r4-20261230/"
REPORT = ROOT / "docs/r404"
HISTORY = "history/r403/"
MANIFEST = "d527432623cf9256c04fa61ca100dbc7ffb95fc5017f0888ecd3607532bfcc59"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def git(*args, **kwargs):
    return subprocess.check_output(["git", *args], cwd=ROOT, **kwargs)


def tree_digests():
    """Use Git objects, not edited sources, and keep binary data out of the report."""
    require(git("rev-parse", BASE + "^").decode().strip() == SOURCE, "交接父提交不符")
    return git_file_digests(BASE, 4393)


def git_file_digests(commit, expected):
    entries = git("ls-tree", "-rz", "--full-tree", commit).split(b"\0")
    files = {}
    for entry in filter(None, entries):
        meta, name = entry.split(b"\t", 1)
        mode, kind, oid = meta.split()
        require(kind == b"blob" and mode in (b"100644", b"100755"), "非普通文件")
        files[name.decode()] = oid
    require(len(files) == expected, "Git 树文件数不符")
    hashes = {}
    with subprocess.Popen(["git", "cat-file", "--batch"], cwd=ROOT, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as proc:
        for oid in dict.fromkeys(files.values()):
            proc.stdin.write(oid + b"\n")
            proc.stdin.flush()
            blob, kind, size = proc.stdout.readline().split()
            require((blob, kind) == (oid, b"blob"), "Git 文件身份不符")
            h = hashlib.sha256()
            remaining = int(size)
            while remaining:
                chunk = proc.stdout.read(min(remaining, 1024 * 1024))
                require(chunk, "Git 对象截断")
                h.update(chunk)
                remaining -= len(chunk)
            require(proc.stdout.read(1) == b"\n", "Git 对象边界错误")
            hashes[oid] = h.hexdigest()
        proc.stdin.close()
        require(proc.wait() == 0, "Git 对象读取失败")
    return {name: hashes[oid] for name, oid in files.items()}


class Archive:
    def __init__(self):
        self.hashes = tree_digests()
        self.sources = {}

    def read(self, name):
        path = ROOT / name
        require(name in self.hashes and path.resolve().is_relative_to(ROOT), "未交接的文件 " + name)
        data = path.read_bytes()
        require(digest(data) == self.hashes[name], "文件与 35bf3d6 不同 " + name)
        self.sources[name] = self.hashes[name]
        return data

    def load(self, relative):
        return json.loads(self.read(ARCHIVE + relative))

    def rows(self, relative):
        data = self.read(ARCHIVE + relative).decode("utf-8-sig")
        return list(csv.DictReader(io.StringIO(data)))

    def verify(self, build=None):
        filename = HISTORY + "verified/manifest.json"
        manifest = self.load(filename)
        index = self.load(HISTORY + "verified/index.json")
        run = self.load(HISTORY + "verified/run.json")
        require(self.sources[ARCHIVE + filename] == MANIFEST == run["manifestSha256"], "清单错配")
        require(run["candidate"] == "r403" and run["preview"] is False and not run["pending"]
                and not run["unexpected"], "正式复验记录错配")
        for group, key, count in (("files", "inputGroupDigest", 2238), ("outputs", "outputGroupDigest", 184),
                                  ("support", "supportDigest", 75)):
            entries = manifest[group]
            data = json.dumps(entries, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
            require(digest(data) == manifest[key] and len(entries) == count, group + " 组摘要或数量错误")
        require(run["source"] == manifest["inputGroupDigest"] and run["output"] == manifest["outputGroupDigest"],
                "输入或输出版本不符")
        for name, expected in manifest["files"].items():
            require(self.hashes.get(name) == expected, "源文件错配 " + name)
        missing_support = []
        for name, expected in manifest["support"].items():
            if name not in self.hashes:
                missing_support.append(name)
            else:
                require(self.hashes[name] == expected, "支持文件错配 " + name)
        require(missing_support == ["tsconfig.check-spec.json"], "支持文件缺口改变")
        if build is not None:
            for group in ("files", "outputs"):
                for name, expected in manifest[group].items():
                    require(digest((build / name).read_bytes()) == expected, "复建内容不符 " + name)
            actual = {p.relative_to(build).as_posix() for p in (build / "out").rglob("*") if p.is_file()}
            require(actual == set(manifest["outputs"]), "构建包含多余或缺失文件")
        missing = {}
        for name, expected in index.items():
            full = ARCHIVE + HISTORY + name
            if full in self.hashes:
                require(digest(self.read(full)) == expected, "归档摘要不符 " + name)
            else:
                missing[name] = expected
        require((len(index), len(missing)) == (526, 501), "归档缺口与交接清点不符")
        for file, field, size, sha in (("required", "日志", 16, "归档日志 SHA-256"),
                                       ("commands", "日志", 82, "归档日志 SHA-256"),
                                       ("reports", "证据", 73, "归档 SHA-256")):
            rows = self.rows(HISTORY + file + ".csv")
            require(len(rows) == size and all(index.get(r[field]) == r[sha] for r in rows), file + " 摘要不符")
            if file == "required":
                require(all(r["退出码"] == "0" for r in rows), "原必要入口记录变更")
            if file == "commands":
                require([r["套件"] for r in rows if r["退出码"] != "0"] == ["office"], "Office 原失败记录不符")
        return manifest, run, missing


def output(file, content, write):
    path = REPORT / file
    data = (content.rstrip() + "\n").encode()
    if write:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    else:
        require(path.read_bytes() == data, "报告与复算结果不同 " + file)
