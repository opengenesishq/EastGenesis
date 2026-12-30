"""Local Windows QA only. No signing, installer execution, upload or release."""
import argparse
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

sys.dont_write_bytecode = True
from candidate import assess
from journeys import Rejected, check, digest, load, profile_version
from series import aggregate
from verify import HERE, MODE, SHA, verify_manifest

sys.path.insert(0,str(HERE.parent))
from matrix import REPO, TEMP, destination, initialize


def run(script,*args):
    print('start',script,flush=True)
    job=subprocess.run([sys.executable,'-B','-S','-X','utf8',str(HERE/script),*map(str,args)],
        cwd=REPO,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW)
    print('exit',script,job.returncode,flush=True)
    check(job.returncode==0,'FAILED_'+script)


def checked(path):
    check(path.resolve(strict=True)==path,'UNEXPECTED_LINK')
    return path


def pinned_files(paths):
    return {name:digest(checked(HERE/name)) for name in paths}


def read_build(origin,manifest_sha):
    checked(origin)
    check(digest(checked(origin/'manifest.json'))==manifest_sha,'ORIGIN_MANIFEST')
    jobs=load(checked(origin/'stage-run.json'))
    check({'npm_build','npm_typecheck'}<={j['id'] for j in jobs} and
          all(j['code']==0 and not j.get('signal') for j in jobs),'BUILD_STAGE')
    manifest=load(origin/'manifest.json')
    verify_manifest(origin,manifest)
    check(profile_version(manifest['files'])=='bounded','PROFILE_GATES')
    return manifest


def prepare(tag,origin,base,manifest):
    targets=[HERE/(tag+'-'+n+'.json') for n in ('retry','policy','static')]
    check(not any(os.path.lexists(f) for f in [base,*targets]),'FRESH_PACKAGE_REQUIRED')
    check(digest(REPO/'package-lock.json')==manifest['files']['package-lock.json'] and
          (origin/'node_modules').resolve(strict=True)==(REPO/'node_modules').resolve(strict=True),
          'DEPENDENCY_ORIGIN')
    check(initialize(tag+'qa','package',origin)==base,'PHYSICAL_DESTINATION')
    check(digest(base/'manifest.json')==digest(origin/'manifest.json'),'COPIED_MANIFEST')
    run('package-only.py','--frozen',base,'--manifest',base/'manifest.json','--pack')
    sha=load(base/'package-result.json')['installer']
    check(SHA.fullmatch(sha),'INSTALLER_DIGEST')
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs=[pool.submit(run,'static-check.py','--frozen',base,'--installer-sha256',sha,'--name',tag+'-static'),
            pool.submit(run,'retry-controls.py','--frozen',base,'--name',tag+'-retry'),
            pool.submit(run,'policy-controls.py','--frozen',base,'--name',tag+'-policy')]
        for job in jobs:job.result()
    return sha


def validate_static(tag,base,manifest,manifest_sha,sha):
    checked(base)
    check(digest(checked(base/'manifest.json'))==manifest_sha and load(base/'manifest.json')==manifest,
          'PACKAGE_MANIFEST')
    verify_manifest(base,manifest)
    record=load(checked(base/'package-result.json'))
    static=load(checked(HERE/(tag+'-static.json')))
    check(static['status']=='static-passed' and static['manifestSHA256']==manifest_sha and
          static['installer']==record['installer']==sha and
          static['packageResultSHA256']==digest(base/'package-result.json') and
          static['source']==record['source']==manifest['inputGroupDigest'] and
          static['output']==record['output']==manifest['outputGroupDigest'] and
          static['asar']['matchedOutputs']==len(manifest['outputs']) and static['extractExit']==0 and
          len(static['pe'])==3 and all(item['signature']=='NotSigned' and not item['timestamp'] and
          not item['signer'] for item in static['pe']),'STATIC_IDENTITY')
    expected=pinned_files(['static-check.py','verify.py','journeys.py','verify-asar.cjs'])
    check(static['scriptSHA256']==expected and record['scriptSHA256']==digest(HERE/'package-only.py') and
          record['status']=='passed' and record['mode']==MODE and record['manifestSHA256']==manifest_sha and
          record['launched'] is False and (record['arch'],record['platform'])==('x64','win32'),'BUILD_IDENTITY')
    setup='dist/EastGenesis Setup '+record['version']+'.exe'
    check(set(record['artifacts'])=={setup,'dist/win-unpacked/EastGenesis.exe',
          'dist/win-unpacked/resources/app.asar'} and record['artifacts'][setup]['sha256']==sha,'ARTIFACT_NAMES')
    for name,meta in record['artifacts'].items():
        f=checked(base/name)
        check(f.stat().st_size==meta['size'] and digest(f)==meta['sha256'],'ARTIFACT_STALE')
    retry=load(checked(HERE/(tag+'-retry.json')))
    policy=load(checked(HERE/(tag+'-policy.json')))
    check(retry['status']==policy['status']=='passed' and
          retry['scriptSHA256']==digest(HERE/'retry-controls.py') and len(retry['cases'])==12 and
          policy['auditorSHA256']==pinned_files(['journeys.py','series.py','policy-controls.py']) and
          len(policy['cases'])==policy['blockedAsExpected']==27 and policy['boundedAcceptedCases']==10 and
          retry['sourceSHA256']==policy['newFiles'] and len(retry['sourceSHA256'])==3 and all(
          manifest['files'][k]==v for k,v in retry['sourceSHA256'].items()),'CONTROL_IDENTITY')
    print('static and control records verified',tag,sha,flush=True)


def campaign(tag,base,sha,stage,workers,cohort):
    segment=tag+'-'+cohort
    common=('--frozen',base,'--manifest',base/'manifest.json','--dist',base/'dist','--installer-sha256',sha)
    combined=tag+'-combined'
    timing=tag+'-timing'
    audit=tag+'-cross-check'
    folder=HERE/segment
    launch=stage in ['desktop','resume']
    exported=[HERE/(tag+'-'+name) for name in ['package-result.json','report.md','launch.csv']]
    if stage=='desktop':
        check(not any(os.path.lexists(f) for f in [folder,HERE/timing,HERE/(combined+'.json'),
              HERE/(audit+'.json'),*exported]),'EXISTING_CAMPAIGN')
        run('verify.py',*common,'--package-result',base/'package-result.json','--name',segment,
            '--rounds',12,'--workers',workers)
    checked(folder)
    summary=aggregate([folder],12,sha)
    check(summary['manifestSHA256']==digest(base/'manifest.json') and
          summary['scriptSHA256']==pinned_files(['verify.py','verify-asar.cjs','journeys.py','local-launch.cjs']) and
          load(checked(folder/'summary.json'))['packageResultSHA256']==digest(base/'package-result.json'),
          'STALE_FUNCTIONAL_RESULT')
    if launch and not os.path.lexists(HERE/(combined+'.json')):
        run('series.py','--name',combined,'--installer-sha256',sha,'--rounds',12,segment)
    check(summary==load(checked(HERE/(combined+'.json'))),'COMBINED_RESULT')
    if launch and not os.path.lexists(HERE/timing):
        check(not any(os.path.lexists(f) for f in [HERE/(audit+'.json'),*exported]),'TIMING_NOT_RESUMABLE')
        run('measure.py',*common,'--segment',segment)
        run('measure.py',*common,'--segment',segment,'--measure','--name',timing)
    checked(HERE/timing)
    case=SimpleNamespace(frozen=base,segments=[segment],installer_sha256=sha,combined=combined,
                         timing=timing,earlier=[])
    _,timed,*_=assess(case)
    if launch and not any(os.path.lexists(f) for f in exported):
        run('candidate.py','--frozen',base,'--installer-sha256',sha,'--name',tag,'--combined',combined,
            '--timing',timing,segment)
    for f in exported:checked(f)
    if launch and not os.path.lexists(HERE/(audit+'.json')):
        run('audit-export.py','--frozen',base,'--installer-sha256',sha,'--tag',tag,'--segment',segment,'--name',audit)
    audit_file=checked(HERE/(audit+'.json'))
    spec=importlib.util.spec_from_file_location('audit_export',HERE/'audit-export.py')
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    check(module.run(SimpleNamespace(frozen=base,tag=tag,segment=segment,installer_sha256=sha))==load(audit_file),
          'CROSS_CHECK_STALE')
    print('cohort verified',segment,summary['passed'],timed['passed'],timed['taskWindows'],
          timed['metrics']['firstRunReadyMs']['median'],timed['metrics']['windowMs']['median'],flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('stage',choices=['preflight','prepare','static','desktop','resume','audit'])
    parser.add_argument('--manifest-sha256',required=True)
    parser.add_argument('--installer-sha256')
    parser.add_argument('--workers',type=int,choices=[1,2],default=2)
    parser.add_argument('--cohort',choices=['all','serial'],default='all')
    a=parser.parse_args()
    tag=a.tag
    check(sys.platform=='win32' and re.fullmatch(r'r[4-9]\d{2,4}',tag) and SHA.fullmatch(a.manifest_sha256),
          'WINDOWS_FROZEN_BUILD_ONLY')
    origin=destination(tag,'build')
    base=destination(tag+'qa','package')
    check(origin.parent==base.parent==TEMP and not TEMP.is_relative_to(REPO),'PHYSICAL_TEMP')
    sha=a.installer_sha256
    check((a.stage in ['prepare','preflight'] and sha is None) or
          (a.stage not in ['prepare','preflight'] and SHA.fullmatch(sha or '')),'NEED_INDEPENDENT_INSTALLER_PIN')
    if a.stage=='desktop' and a.cohort=='serial':check(a.workers==1,'SERIAL_REQUIRES_ONE_WORKER')
    manifest=read_build(origin,a.manifest_sha256)
    print('build verified',tag,len(manifest['files']),len(manifest['outputs']),flush=True)
    if a.stage=='preflight':return
    if a.stage=='prepare':sha=prepare(tag,origin,base,manifest)
    validate_static(tag,base,manifest,a.manifest_sha256,sha)
    if a.stage in ['desktop','resume','audit']:
        campaign(tag,base,sha,a.stage,a.workers,a.cohort)
    check(digest(origin/'manifest.json')==digest(base/'manifest.json')==a.manifest_sha256,'MANIFEST_DRIFT')
    print('QA stage complete',tag,a.stage,'No release acceptance.',flush=True)


if __name__=='__main__':
    try:
        main()
    except Rejected as err:
        print('blocked',str(err))
        sys.exit(1)
    except Exception as err:
        print('blocked',type(err).__name__,getattr(err,'winerror',''))
        sys.exit(1)
