"""Independently recheck one or more complete desktop suite records on the same build."""
import argparse
import hashlib
import json
from pathlib import Path

from frozen import HERE, digest, load, verify


def ensure(value, reason):
    if not value:
        raise ValueError(reason)


def check_mode(kind, key, data):
    if kind == 'desktop':
        # The two protocol variants run the normal approval flow. The suite
        # names their directories by protocol, while the child records both.
        protocol = key if key in ('responses', 'anthropic') else 'chat'
        mode = key if protocol == 'chat' else 'approve'
        ensure(data['protocol'] == protocol and data['mode'] == mode and data.get('key', key) == key, key)
        if mode == 'approve':
            ensure(data['saved'] == 1 and data['evidence']['decisions'] == ['allow'] * 3, key)
    elif kind == 'step':
        protocol, mode = key.split('-', 1)
        ensure(data['key'] == key and data['protocol'] == protocol and data['mode'] == mode, key)
    else:
        ensure(kind == 'lesson' and data['mode'] == key and data.get('key', key) == key, key)


def audit(root, runs, scope):
    manifest = load(root / 'manifest.json')
    verify(root, manifest)
    modes = load(HERE / 'modes.json')
    expected = {
        'offline': ['pure', 'audio', 'office'],
        'core': ['native', 'desktop', 'step', 'lesson'],
        'extra': ['desktop-extra', 'step-extra', 'lesson-extra'],
    }
    expected['front'] = expected['core'] + expected['extra']
    expected['all'] = expected['offline'] + expected['front']
    observed, units, cases, evidence = [], [], {}, []
    hashes = dict(manifest=digest(root / 'manifest.json'), source=manifest['inputGroupDigest'],
                  compiled=manifest['outputGroupDigest'], support=manifest['supportDigest'],
                  driver=digest(HERE / 'run.cjs'), wrapper=digest(HERE / 'frozen.py'))
    for run in runs:
        raw = run / 'raw'
        proof, report = load(run / 'proof.json'), load(raw / 'report.json')
        ensure(proof['status'] == report['status'] == 'passed' and proof['unchanged'] is True
               and report['entriesUnchanged'] is True, 'Unfinished or failed suite')
        for key, value in hashes.items():
            ensure(proof[key] == value, 'Mismatched ' + key)
        ensure(report['driverDigest'] == proof['driver'] and report['selected'] == proof['groups']
               and proof['result'] == digest(raw / 'report.json'), 'Mismatched raw report')
        observed.extend(proof['groups'])
        targets = []
        for group in proof['groups']:
            if group in modes['units']:
                targets.extend(item.split('.')[0] for item in modes['units'][group])
            else:
                ensure(group in modes['groups'], 'A partial selection cannot prove a full group')
                targets.append(group)
        ensure([r['name'] for r in report['results']] == targets, 'Mismatched script inventory')
        evidence.append(digest(run / 'proof.json'))
        for row in report['results']:
            name = row['name']
            ensure(row['passed'] is True and row['exitCode'] == 0, name)
            if name not in modes['groups']:
                units.append(name)
                stream = raw / (name + '.out.txt')
                evidence.append(digest(stream))
                if name == 'desktop-assist-native':
                    data = load(stream)
                    ensure(data['checks'] == 'passed' and data['saved'] == 1 and data['otherWindowWrites'] == 0
                           and data['passwordExcluded'] and data['renamedTargetRejected'] and data['staleRefRejected'], name)
                if name == 'desktop-assist-preview':
                    windows = [json.loads(line) for line in stream.read_text('utf-8').splitlines() if line]
                    ensure([w['app'] for w in windows] == ['WinForms', 'Chrome', 'Chrome']
                           and all(w['overlaidBeforeSerialization'] and w['modelReceivesNoChangesOrPixels']
                                   and w['scopedChange'] for w in windows[:2]), name)
                    last = windows[-1]
                    ensure(last['revertedByForm'] and last['unconfirmed'] and last['saves'] == 0
                           and last['writeAttempts'] == 1, name)
                continue
            keys = modes['groups'][name]
            kind = name.removesuffix('-extra')
            summary = load(raw / name / 'summary.json')
            ensure([r.get('key', r.get('mode')) for r in summary] == keys == row['args'][2:]
                   and row['completed'] == row['expected'] == row['passedCases'] == len(keys), name)
            evidence.append(digest(raw / name / 'summary.json'))
            for item, key in zip(summary, keys):
                path = raw / name / key / 'result.json'
                data = load(path)
                check_mode(kind, key, data)
                ensure(item['stage'] == data['stage'] == 'passed'
                       and item['ms'] == data['ms'] and item.get('passed', True) is True
                       and data['exits'] and all(code == 0 for code in data['exits']), key)
                ensure(data['requests' if kind == 'lesson' else 'unexpected'] == 0, key)
                if kind == 'desktop' and key in ['stop', 'midstop']:
                    ensure(data['indicator']['returnedToApproval'] and data['indicator']['unchangedRequest'], key)
                if kind == 'desktop' and key in ['approve', 'uncertain', 'midstop']:
                    ensure(data['historyVerified'], key)
                if kind == 'desktop' and key == 'media':
                    ensure(not data['posts'] and data['closedTrack'], key)
                if kind == 'desktop' and key == 'uncertain':
                    ensure(data['saved'] == 0 and data['followupBlocked'], key)
                group = cases.setdefault(kind, [])
                ensure(key not in group, 'Duplicate case ' + key)
                group.append(key)
                evidence.append(digest(path))
        if 'office' in proof['groups']:
            native = load(run / 'office-native.json')
            ensure(proof['nativeOfficeDriver'] == digest(HERE / 'office-native.cjs')
                   and proof['nativeOffice'] == digest(run / 'office-native.json')
                   and native['passed'] == native['total'] == len(native['rows']) == 12
                   and all(r['passed'] is True for r in native['rows']), 'Office permission checks')
            pair = raw / 'office-csv-pair'
            result = load(pair / 'summary.json')
            ensure(result['restored']['effects'] == 3 and result['humanDecision'] == 'pending'
                   and result['providerRequests'] == 0 and len(result['files']) == 4, 'Office evidence')
            ensure({row['file'] for row in result['files']} ==
                   {'weekly.csv', 'weekly.docx', 'review.pptx', 'review-v2.pptx'}, 'Office inventory')
            for row in result['files']:
                ensure(digest(pair / row['file']) == row['sha256'], 'Office output')
            evidence.extend([proof['nativeOffice'], digest(pair / 'summary.json')])
            units.append('office-native')
    ensure(sorted(observed) == sorted(expected[scope]), 'Missing, duplicate or unexpected groups')
    return dict(status='passed', scope=scope, **hashes, scripts=units, scenarios=cases,
                scenarioCounts={key: len(vals) for key, vals in cases.items()},
                inspected=len(evidence), evidence=hashlib.sha256(''.join(evidence).encode()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scope', choices=['offline', 'core', 'extra', 'front', 'all'])
    parser.add_argument('clone', type=Path)
    parser.add_argument('runs', nargs='+', type=Path)
    parser.add_argument('--save', type=Path)
    args = parser.parse_args()
    output = audit(args.clone, args.runs, args.scope)
    rendered = json.dumps(output, ensure_ascii=False, indent=2)
    if args.save:
        with args.save.open('x', encoding='utf-8') as file:
            file.write(rendered + '\n')
    print(rendered)
