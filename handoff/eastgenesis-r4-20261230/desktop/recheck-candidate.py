"""Read-only cross-check of a candidate's core records or its full desktop run.

Requires the original foreground and background clones. Does not start any UI.
"""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile

from audit import audit, ensure
from frozen import HERE, digest, load, verify
from matrix import checked, destination


def journal(folder, name, expected):
    data = load(folder / f'{name}-run.json')
    ensure(data['status'] == 'passed' and data['started'] < data['finished'], name + ': incomplete run')
    ensure([(r['job'], r['exitCode']) for r in data['results']] == [(key, 0) for key in expected],
           name + ': wrong job sequence or exit codes')
    return digest(folder / f'{name}-run.json')


def summarize(cases, full):
    saved, approved, history, returned, blocked = [], [], [], [], []
    stats = dict(lessonRequests=0, unexpectedRequests=0, scriptedPosts=0, postsWithPrivateDataOrAuth=0)
    for (group, key), data in cases.items():
        if group == 'lesson':
            stats['lessonRequests'] += data['requests']
            continue
        stats['unexpectedRequests'] += data['unexpected']
        for post in data.get('posts', []):
            stats['scriptedPosts'] += 1
            stats['postsWithPrivateDataOrAuth'] += int(post['privateData'] is not False or post['auth'] is not False)
        if group == 'step':
            ensure(not data.get('terminal', {}).get('misleading', False), key + ' misleading terminal')
            continue
        if data.get('saved'):
            ensure(data['saved'] == 1 and data['evidence']['decisions'] == ['allow'] * 3, key + ' save')
            saved.append(key)
            approved.append(data['protocol'])
        if data.get('historyVerified'):
            ensure(data['exits'] == [0, 0], key + ' restart')
            history.append(key)
        if data.get('indicator', {}).get('returnedToApproval'):
            ensure(data['indicator']['unchangedRequest'] and data['saved'] == 0 and data['followupBlocked'],
                   key + ' return')
            returned.append(key)
        if key == 'uncertain':
            ensure(data['saved'] == 0 and data['followupBlocked'] and
                   data['evidence']['tools'][0]['effect'] == 'waiting_reconciliation', key)
            blocked.append(key)
    ensure(set(history) == {'midstop', 'approve', 'uncertain'} and set(returned) == {'stop', 'midstop'}
           and blocked == ['uncertain'], 'Missing takeover or receipt proof')
    ensure(set(saved) == ({'approve', 'responses', 'anthropic'} if full else {'approve'}) and
           set(approved) == ({'chat', 'responses', 'anthropic'} if full else {'chat'}), 'Unaccounted saves')
    ensure(stats['lessonRequests'] == stats['unexpectedRequests'] == stats['postsWithPrivateDataOrAuth'] == 0
           and stats['scriptedPosts'] > 0, 'Unexpected model use or post metadata')
    return dict(**stats, historiesAfterRestart=history, originalApprovalReturned=returned,
                uncertainWriteBlocked=blocked, approvedSaves=saved, saveProtocols=approved)


def office_sample(folder, identity):
    source = folder / 'offline' / 'raw' / 'office-csv-pair'
    archive = folder / 'offline' / 'Office-同源交付样例.zip'
    with ZipFile(archive) as z:
        record = json.loads(z.read('checks.json'))
        expected = {'weekly.csv', 'weekly.docx', 'review.pptx', 'review-v2.pptx'}
        ensure(set(record['files']) == expected and len(z.namelist()) == 6 and
               set(z.namelist()) == expected | {'checks.json', '先读我.txt'} and z.testzip() is None, 'Sample inventory')
        for item in expected:
            ensure(z.read(item) == (source / item).read_bytes() and
                   hashlib.sha256(z.read(item)).hexdigest() == record['files'][item], 'Sample differs ' + item)
        ensure(record['source'] == identity['source'] and record['compiled'] == identity['build']
               and record['decision'] == 'pending', 'Sample build or acceptance')
    return digest(archive)


def check(tag, full):
    folder = HERE / checked(tag)
    front = destination(tag, 'desktop')
    back = destination(tag + '-bg', 'desktop')
    manifest = load(front / 'manifest.json')
    identity = load(folder / 'candidate.json')
    ensure(identity == dict(source=manifest['inputGroupDigest'], build=manifest['outputGroupDigest'],
                            support=manifest['supportDigest'], manifest=digest(front / 'manifest.json')),
           'Candidate mismatch')
    verify(back, manifest)
    jobs = ['cold-1', 'cold-2', 'cold-3', 'cold-check', 'core']
    journals = {'offline': journal(folder, 'offline', ['offline'])}
    if (folder / 'front-run.json').exists():
        ensure(not any((folder / (unit + '-run.json')).exists() for unit in ('core', 'extra')),
               'Mixed split and combined foreground journals')
        journals['front'] = journal(folder, 'front', jobs + ['extra'])
    else:
        journals['core'] = journal(folder, 'core', jobs)
        if full:
            journals['extra'] = journal(folder, 'extra', ['extra'])
    cmd = [sys.executable, '-B', '-S', '-X', 'utf8', str(HERE / 'check-first-read.py'),
           str(front), *(str(folder / key) for key in jobs[:3])]
    cold = json.loads(subprocess.check_output(cmd, cwd=HERE).decode('utf-8'))
    ensure(cold == load(folder / 'cold.json') and
           cold['trials'] == cold['firstReadWithoutRefresh'] == cold['reopenedWithoutRefresh'] == 3,
           'Cold-read evidence mismatch')
    units = ['offline', 'core'] + (['extra'] if full else [])
    groups, cases, scripts = {}, {}, []
    for unit in units:
        root = folder / unit
        own = audit(back if unit == 'offline' else front, [root], unit)
        ensure(own == load(root / 'share' / 'audit.json'), 'Audit mismatch ' + unit)
        groups[unit] = own['evidence']
        scripts.extend(own['scripts'])
        for group, keys in own['scenarios'].items():
            name = group + ('-extra' if unit == 'extra' else '')
            for key in keys:
                ensure((group, key) not in cases, 'Duplicate ' + key)
                cases[group, key] = load(root / 'raw' / name / key / 'result.json')
    counts = {group: sum(name == group for name, _ in cases) for group in ['desktop', 'step', 'lesson']}
    ensure(counts == (dict(desktop=29, step=30, lesson=28) if full else dict(desktop=8, step=6, lesson=7))
           and len(set(scripts)) == len(scripts) == 21, 'Wrong coverage')
    if full:
        proof = audit(front, [folder / unit for unit in units], 'all')
        proof.update(coldStartTrials=3, coldStartEvidence=digest(folder / 'cold.json'))
        ensure(proof == load(folder / 'full-proof.json'), 'Full audit mismatch')
    result = dict(status='passed', scope='desktop-all' if full else 'desktop-core-and-offline',
                  candidate=identity, journalChecksums=journals, groupEvidence=groups,
                  checks=counts, scripts=len(scripts), chromeFirstRead=3, chromeReopened=3,
                  chromeEvidence=digest(folder / 'cold.json'), **summarize(cases, full))
    if (folder / 'offline' / 'Office-同源交付样例.zip').exists():
        result['officeSample'] = office_sample(folder, identity)
    if full:
        result['fullProof'] = digest(folder / 'full-proof.json')
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('--full', action='store_true')
    parser.add_argument('--save', type=Path)
    args = parser.parse_args()
    report = json.dumps(check(args.tag, args.full), ensure_ascii=False, indent=2)
    if args.save:
        with args.save.open('x', encoding='utf-8') as out:
            out.write(report + '\n')
    print(report)
