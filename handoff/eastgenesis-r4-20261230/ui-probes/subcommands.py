"""Read only. Validate the two original npm entries, their nested commands and exit records."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
R3 = ROOT / 'test-results' / 'eastgenesis-goal-20261229'
ENTRIES = {'test': ('full', 67), 'test:agent-core:required': ('core', 21)}


def ensure(test, reason):
    if not test:
        raise ValueError(reason)


def read(p):
    return p.read_text(encoding='utf-8-sig')


def obj(p):
    return json.loads(read(p))


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def inspect_entry(pkg, entry, log, code):
    """Check exact npm banners and bodies. A missing or duplicated start cannot pass."""
    ensure(type(code) is int and code == 0, entry + ' did not exit normally')
    scripts = pkg['scripts']
    direct = scripts[entry].split(' && ')
    ensure(len(direct) == ENTRIES[entry][1], entry + ' group count changed')
    expected, leaves = [], []

    def walk(name, active):
        ensure(name not in active, 'cyclic npm entry')
        expected.append((name, scripts[name]))
        for part in scripts[name].split(' && '):
            if part.startswith('npm run '):
                walk(part[8:], active + [name])
            else:
                ensure(part.startswith(('node ', 'tsx ')), 'unexpected subcommand type')
                leaves.append(part)

    walk(entry, [])
    prefix = '> ' + pkg['name'] + '@' + pkg['version'] + ' '
    lines = log.splitlines()
    emitted = [(v[len(prefix):], lines[i+1][2:] if i+1 < len(lines) and lines[i+1].startswith('> ') else None)
               for i, v in enumerate(lines) if v.startswith(prefix)]
    ensure(emitted == expected, entry + ' npm start order or body changed')
    old = [r['命令'] for r in csv.DictReader(read(R3 / 'subcommands.csv').splitlines()) if r['入口'] == entry]
    ensure(old == direct, entry + ' direct groups differ from R3')
    rows = [{'入口': entry, '顺序': i, '命令': cmd, '启动日志': '有', '判定': '通过',
             '依据': 'npm 原入口、嵌套启动、命令正文和顺序一致，&& 串联，总退出码 0'}
            for i, cmd in enumerate(direct, 1)]
    return rows, leaves, len(expected)


def inspect_lane(folder, entry):
    """Bind to matrix.py archives. Return rows only after checking trace and log integrity."""
    pkg = obj(folder / 'package.json')
    manifest = obj(folder / 'manifest.json')
    checked = obj(folder / 'checked.json')
    trace = obj(folder / 'results-index.json')
    ensure(manifest['files']['package.json'] == digest(folder / 'package.json'), 'package changed')
    ensure(checked['trace'] == digest(folder / 'results-index.json'), 'trace changed')
    ensure(checked['input'] == digest(folder / 'manifest.json'), 'manifest changed')
    ensure(type(checked['jobs']) is int and checked['jobs'] == len(trace) == 1
           and checked['nonzero'] == [], 'expected a complete standalone original npm run')
    selected = [t for t in trace if t['command'] == 'npm run ' + entry]
    ensure(len(selected) == 1, 'missing or repeated parent process')
    record = selected[0]
    ensure(record['signal'] is None and record['id'] == 'npm_'+entry.replace(':','_'), 'unexpected process status')
    log = folder / 'logs' / (record['id'] + '.txt')
    ensure(digest(log) == record['rawLogDigest'], 'log changed')
    return inspect_entry(pkg, entry, read(log), record['code'])


def inspect_pair(full, core, identity):
    """Only the original, successful, same-build matrix entries can produce 88 accepted groups."""
    results, evidence = [], {}
    for entry, (lane, count) in ENTRIES.items():
        folder = {'full': full, 'core': core}[lane]
        ensure(digest(folder / 'manifest.json') == identity, lane + ' belongs to another build')
        rows, leaves, starts = inspect_lane(folder, entry)
        record, = obj(folder / 'results-index.json')
        ensure(len(rows) == count and starts == {'full': 70, 'core': 23}[lane],
               lane + ' npm run structure changed')
        evidence[lane] = dict(entry=entry, groups=count, starts=starts, expanded=len(leaves),
                              code=record['code'], signal=record['signal'],
                              packageSha256=digest(folder / 'package.json'),
                              checkedSha256=digest(folder / 'checked.json'),
                              traceSha256=digest(folder / 'results-index.json'),
                              rawLogSha256=record['rawLogDigest'])
        results.append((rows, leaves, starts))
    return results, evidence


def self_test():
    pkg = obj(ROOT / 'package.json')
    checks, results = 0, []
    for entry, (lane, _) in ENTRIES.items():
        meta = next(r for r in csv.DictReader(read(R3 / 'required.csv').splitlines()) if r['套件'] == lane)
        p = R3 / meta['日志']
        ensure(meta['归档日志 SHA-256'] == digest(p), 'R3 log changed')
        text = read(p)
        results.append(inspect_entry(pkg, entry, text, int(meta['退出码'])))
        nested = 'test:project-goal-start:required' if lane == 'core' else 'test:packaged-preview:policy'
        banner = '> ' + pkg['name'] + '@' + pkg['version'] + ' ' + nested
        body = '> ' + pkg['scripts'][nested]
        for sample, code in [(text, 1), (text, None), (text.replace(banner, ''), 0),
                             (text.replace(body, '> node substituted.cjs'), 0),
                             (text + '\n' + banner + '\n' + body, 0), (text[:len(text)//3], 0)]:
            try:
                inspect_entry(pkg, entry, sample, code)
            except ValueError:
                checks += 1
            else:
                raise ValueError('negative case passed')
    return results, checks


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('--full', type=Path)
    parser.add_argument('--core', type=Path)
    args = parser.parse_args()
    if args.self_test:
        results, negative = self_test()
    else:
        if not (args.full and args.core):
            parser.error('provide --full and --core lane directories')
        results, _ = inspect_pair(args.full, args.core, digest(args.full/'manifest.json'))
        negative = 0
    groups = [r for rows, _, _ in results for r in rows]
    leaves = [cmd for _, parts, _ in results for cmd in parts]
    print(json.dumps(dict(scope='R3-self-test' if args.self_test else 'matrix', rejected=negative,
                          groups=len(groups), starts=[n for _, _, n in results],
                          expanded=len(leaves), distinct=len(set(leaves)),
                          rows=[] if args.self_test else groups), ensure_ascii=False))

