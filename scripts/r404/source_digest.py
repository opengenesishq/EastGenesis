"""Independently recompute the snapshot digest from Git objects, without checkout."""
import hashlib
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "r403"))
from identity import git_file_digests, require


def source_digest(commit, expected):
    require(re.fullmatch("[a-f0-9]{40}", commit), "提交标识错误")
    digest = hashlib.sha256()
    for name, sha in git_file_digests(commit, expected).items():
        digest.update(f"{name}\0{sha}\n".encode("utf8"))
    return digest.hexdigest()


if __name__ == "__main__":
    print(source_digest(sys.argv[1], int(sys.argv[2])))
