"""Recompute the handoff inventory and the read-only R403 evidence board."""
import argparse
import json
from collections import Counter
from html import escape
from pathlib import Path
from urllib.parse import quote

from development import development
from evidence import build_rows, crosscheck
from identity import ARCHIVE, BASE, MANIFEST, Archive, output
from patches import inventory, render_patches


def link(path, sha=None):
    tag = f'<a href="../../{ARCHIVE}{quote(path)}"><code>{escape(path)}</code></a>'
    return tag + (f'<code class="hash" title="SHA-256 {sha}">{sha[:12]}</code>' if sha else "")


def render(row):
    key = row["id"]
    grade = row["grade"]
    refs = row["reports"]
    progress = "有专项记录" if refs else "待专项复验"
    links = "　".join(f'<a href="{ref}.md">{escape(title)}</a>' for ref, title in refs.items())
    originals = "有原件缺口" if row["absent"] else "原映射未列缺件"
    tone = "bad" if grade in ("发布阻断", "发现失败") else "good" if grade == "专项记录" else ""
    lines = [
        f'<article id="{key}" data-scope="{row["scope"]}" data-grade="{grade}" data-progress="{progress}" data-originals="{originals}">',
        f'<div class="tags"><b class="{tone}">{grade}</b><span>{row["scope"]}'
        + (" · " + row["priority"] if row["priority"] in ("P0", "P1") else "")
        + f'</span><span>{escape(row["owner"])}</span></div>',
        f'<h2><a href="#{key}">{key}</a>{escape(row["title"])}</h2>',
        f'<p><b>R403</b>　{escape(row["note"])}</p>',
        f'<div class="progress"><b>R404 · {progress}</b>　{escape(row["progress"])}'
        + (f'<div class="records">{links}</div>' if links else '') + '</div>',
        f'<details><summary>原条件与 {len(row["files"])} 份依据'
        + (f'　·　{len(row["absent"])} 个原件缺口' if row["absent"] else "") + '</summary><dl>',
        f'<dt>原验收条件</dt><dd>{escape(row["original"])}</dd>',
        f'<dt>退出依据</dt><dd>{escape(row["exit"])}</dd>',
        '<dt>仓库内依据</dt><dd><ul>',
        *(f'<li>{link(name, sha)}</li>' for name, sha in row["files"].items()), '</ul></dd>',
    ]
    if row["separate"]:
        lines += ['<dt>独立试验或追试，不计入首轮</dt><dd><ul>']
        lines += [f'<li>{link(name)}　{escape(note)}</li>' for name, note in row["separate"].items()]
        lines += ['</ul></dd>']
    if row["absent"]:
        lines += ['<dt>原映射中未交接的原件</dt><dd class="gaps"><ul>']
        for name, sha in row["absent"].items():
            label = '仅有索引摘要 ' + sha if sha else '原模板路径缺件'
            lines.append(f'<li><code>{escape(name)}</code>　{label}</li>')
        lines.append('</ul></dd>')
    return "\n".join([*lines, "</dl></details></article>"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="Refresh only the two generated reports in docs/r404")
    parser.add_argument("--baseline", type=Path, help="Optionally compare an isolated, built R403 source directory")
    parser.add_argument("--json", action="store_true", help="Print the full evidence map to stdout")
    args = parser.parse_args()
    archive = Archive()
    manifest, run, missing = archive.verify(args.baseline)
    crosscheck(archive, manifest, run)
    rows = list(development(build_rows(archive, missing)))
    patches = inventory(archive)
    template = Path(__file__).with_name("board.template.html").read_text("utf8")
    developed = sum(bool(row["reports"]) for row in rows)
    html = template.replace("@BASE@", "../../" + ARCHIVE).replace("@ROWS@", "\n".join(map(render, rows)))
    html = html.replace("@DEVELOPED@", str(developed)).replace("@PENDING@", str(len(rows) - developed))
    output("board.html", html, args.write)
    output("patches.md", render_patches(patches), args.write)
    record = dict(base=BASE, manifest=MANIFEST, files=len(archive.hashes), inputs=len(manifest["files"]),
                  rebuiltOutputs=len(manifest["outputs"]) if args.baseline else None,
                  missingSupport=["tsconfig.check-spec.json"], indexed=526, indexOnly=len(missing),
                  rows=len(rows), states=Counter(r["grade"] for r in rows),
                  r404Related=developed, patches=Counter(p[1] for p in patches), releaseBlocked=True)
    if args.json:
        record.update(checks=rows, archiveHashes=archive.sources, missingOriginals=missing)
    print(json.dumps(record, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
