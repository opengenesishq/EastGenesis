"""Only read an exported cohort, previous static result and frozen build, then save a single cross-check."""
import argparse
import csv
from pathlib import Path
import re
import sys
from collections import Counter

sys.dont_write_bytecode = True
from journeys import digest, check, load, profile_version, Rejected
from measure import stats
from series import aggregate
from verify import HERE, inventory, save, verify_manifest


def run(args):
    frozen = args.frozen.resolve(strict=True)
    tag = args.tag
    manifest = load(frozen / 'manifest.json')
    verify_manifest(frozen, manifest)
    cohort = HERE / args.segment
    summary = aggregate([cohort], 12, args.installer_sha256)
    prior = load(HERE / (tag + '-static.json'))
    detail = load(cohort / 'summary.json')
    payload = load(cohort / 'verification.json')
    report = HERE / (tag + '-report.md')
    markdown = report.read_text(encoding='utf8')
    table = HERE / (tag + '-launch.csv')
    combined = HERE / (tag + '-combined.json')
    copied = HERE / (tag + '-package-result.json')
    timed = HERE / (tag + '-timing/report.json')
    check(summary == load(combined) and summary['passed'] == 25 and summary['rounds'] == 12, 'SERIES')
    check(summary['manifestSHA256'] == digest(frozen / 'manifest.json') and
          summary['source'] == manifest['inputGroupDigest'] and summary['output'] == manifest['outputGroupDigest'],
          'SOURCE_IDENTITY')
    check(prior['status'] == 'static-passed' and all(summary[k] == prior[k] for k in
          ('manifestSHA256','installer','source','output','fileCount','locales','payloadGroupDigest')), 'STATIC_IDENTITY')
    check(all(prior[k] == payload[k] for k in ('pe','asar','payloadOffset','archiveSize','payloadSHA256',
          'trailingBytes','extractExit','installer','fileCount','locales')), 'STATIC_PAYLOAD')
    check(prior['packageResultSHA256'] == digest(copied) == digest(frozen / 'package-result.json')
          == detail['packageResultSHA256'], 'BUILD_COPY')
    build = load(copied)
    check(build['status'] == 'passed' and build['launched'] is False and build['artifacts'] == summary['artifacts'],
          'PACKAGE_RECORD')
    for path, meta in build['artifacts'].items():
        check((frozen/path).stat().st_size == meta['size'] and digest(frozen/path) == meta['sha256'], 'ARTIFACT')
    check(inventory(frozen/'dist/win-unpacked') == payload['contents'], 'UNPACKED')
    policy = profile_version(manifest['files'])
    methods = ['GET /v1/models','POST /v1/chat/completions']
    attempts, passed = Counter(), Counter()
    for row in detail['runs']:
        kind = row['kind']
        passed[kind] += 1
        check(row['testSha256'] == manifest['files']['scripts/packaged-' + kind + '-required.mjs'], 'GATE_SOURCE')
        check(row['checksPassed'] >= {'ui-click': 8, 'task-loopback': 5, 'failover-loopback': 6}[kind], 'UI_COUNT')
        if kind == 'task-loopback':
            doc = row['officeArtifact']
            check(row['requestPaths'] == methods + [methods[-1]], 'TASK_ROUTE')
            check(doc['zipVerified'] is True and doc['bytes'] > 0 and re.fullmatch('[0-9a-f]{64}', doc['sha256']), 'DOC')
        if kind == 'failover-loopback':
            check(row['requestPaths'] == {'primary': methods, 'fallback': methods}, 'FAILOVER_ROUTES')
        if kind != 'ui-click' and policy == 'bounded':
            attempts[str(row['cleanupAttempts'])] += 1
    check(passed == {'ui-click':1,'task-loopback':12,'failover-loopback':12}, 'KIND_COUNT')
    controls = None
    if policy == 'bounded':
        retry = load(HERE / (tag + '-retry.json'))
        logic = load(HERE / (tag + '-policy.json'))
        check(retry['status'] == logic['status'] == 'passed' and len(retry['cases']) == 12 and
              logic['boundedAcceptedCases'] == 10 and logic['blockedAsExpected'] == len(logic['cases']) == 27,
              'CONTROLS')
        hashes = retry['sourceSHA256']
        check(hashes == logic['newFiles'] and len(hashes) == 3 and
              all(manifest['files'][k] == v for k,v in hashes.items()), 'CONTROLS_SOURCE')
        check(sum(attempts.values()) == 24 and summary['profileCleanup']['neededRetry'] == 24 - attempts['1'],
              'CLEANUP_COUNTS')
        controls = {'windowsFileLock':12, 'validMetadata':10, 'invalidMetadataRejected':27}
    timing = load(timed)
    check(timing['status'] == 'passed' and timing['unchanged'] is True and timing['passed'] == 12
          and timing['taskWindows'] == 8 and timing['verifiedSegment'] == summary['segments'][0], 'TIMING_SEGMENT')
    check(all(timing[k] == summary[k] for k in ('installer','manifestSHA256','output','source','artifacts',
          'payloadGroupDigest','version','fileCount')), 'TIMING_BUILD')
    check(stats(timing['samples']) == timing['metrics'], 'STATISTICS')
    with table.open(encoding='utf-8-sig', newline='') as stream:
        header, *rows = csv.reader(stream)
    check(len(header) == len(rows) == 12, 'CSV_DIMENSIONS')
    for sample, row in zip(timing['samples'], rows):
        expected = [sample['mode'],sample['scale'],sample['firstRunReadyMs'],sample['settingsMs'],sample['mainRssMiB'],
                    sample['layout']['overflow'],sample.get('windowMs',''),sample.get('independent',{}).get('overflow',''),
                    sample['exitMs'],sample['code'],sample['sameExeProcesses'],sample['sameExePrivateMiB']]
        check(row == list(map(str, expected)), 'CSV_FIELDS')
    check(all(summary[k] in markdown for k in ('installer','source','output')), 'REPORT_IDENTITY')
    links = re.findall(r'\]\(([^)]+)\)', markdown)
    check(all((HERE / p).is_file() for p in links) and {copied.name,combined.name,table.name,
          args.segment + '/summary.json',args.segment + '/verification.json',tag + '-timing/report.json'} <= set(links),
          'REPORT_LINKS')
    return {
        'status':'passed', 'scope':'Offline cross-check only. No application, service or installer executed.',
        'installer':args.installer_sha256, 'source':summary['source'], 'output':summary['output'],
        'staticFiles':len(payload['contents']), 'asarOutputs':payload['asar']['matchedOutputs'],
        'workers':detail['workers'], 'passedByKind':dict(passed), 'profilePolicy':policy,
        'cleanupAttemptsHistogram':dict(sorted(attempts.items())), 'controls':controls,
        'csvFields':sum(map(len,rows)), 'metricGroups':len(timing['metrics']), 'links':len(links),
        'digests':{p.relative_to(HERE).as_posix():digest(p) for p in
                   (Path(__file__).resolve(),HERE/(tag+'-static.json'),cohort/'verification.json',cohort/'summary.json',
                    combined,timed,copied,report,table)}
    }


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--frozen', type=Path, required=True)
    for opt in ('tag', 'segment', 'name', 'installer-sha256'):
        ap.add_argument('--' + opt, required=True)
    args = ap.parse_args()
    if not all(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', s) for s in (args.name,args.tag,args.segment)):
        ap.error('Use local result names.')
    output = HERE / (args.name + '.json')
    if output.exists():
        ap.error('Use a fresh name.')
    try:
        record = run(args)
        save(output, record)
        print(record['status'],record['passedByKind'],record['csvFields'],record['cleanupAttemptsHistogram'])
    except Rejected as exc:
        print('blocked', str(exc))
        sys.exit(1)
