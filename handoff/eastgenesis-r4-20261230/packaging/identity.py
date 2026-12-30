"""Compare local QA identity to build declarations, with read-only dist inspection."""
import argparse, base64, hashlib, json, re, shutil, subprocess, sys, tempfile
from pathlib import Path
from datetime import datetime, timezone

from journeys import check, digest, isolated, load, Rejected
from verify import HERE, ASAR, APP, verify_manifest, save

INSPECT = r"""
const fs=require('node:fs'), path=require('node:path'), {createRequire}=require('node:module')
const {pathToFileURL}=require('node:url')
const frozen=process.argv[2], dist=path.join(frozen,'dist')
const req=createRequire(path.join(frozen,'package.json'))
const parse=p=>req('js-yaml').load(fs.readFileSync(path.join(dist,p),'utf8'))
;(async()=>{
  const asar=await import(pathToFileURL(req.resolve('@electron/asar')).href)
  const file=path.join(dist,'win-unpacked/resources/app.asar')
  const read=p=>asar.extractFile(file,path.normalize(p)).toString('utf8')
  const meta=JSON.parse(read('package.json')), desktop=read('out/main/desktop.js')
  const {name,productName,version,main}=meta
  const yaml=parse('latest.yml'), updates=parse('win-unpacked/resources/app-update.yml')
  process.stdout.write(JSON.stringify({
    archive:{name,productName,version,main,
      buildAppId:meta.build?.appId??null,
      newProvenance:Object.hasOwn(meta,'eastgenesisReleaseProvenance'),
      legacyProvenance:Object.hasOwn(meta,'caogenReleaseProvenance'),
      runtimeName:desktop.includes('app.setName("EastGenesis")'),
      runtimeData:desktop.includes('app.setPath("userData", process.env.CAOGEN_USER_DATA_DIR || path.join(electron.app.getPath("appData"), "CaoGen"))')},
    updater:{provider:updates.provider,cache:updates.updaterCacheDirName},
    localManifest:{version:yaml.version,path:yaml.path,sha512:yaml.sha512,files:yaml.files}
  }))
})().catch(()=>process.exitCode=1)
"""
PE = r"""
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new()
$rows=foreach($file in ($env:QA_METADATA_FILES | ConvertFrom-Json)){
  $data=(Get-Item -LiteralPath $file).VersionInfo
  [PSCustomObject]@{product=$data.ProductName;productVersion=$data.ProductVersion;fileVersion=$data.FileVersion;
   description=$data.FileDescription;internalName=$data.InternalName}
}
$rows|ConvertTo-Json -Compress
"""

def capture(command, work, env, payload=None):
    job=subprocess.run(command,cwd=work,env=env,input=payload,capture_output=True,timeout=100,
                       creationflags=subprocess.CREATE_NO_WINDOW)
    check(job.returncode==0,'STATIC_INSPECTION')
    return json.loads(job.stdout.decode('utf-8-sig'))

def inspect(base,tag,sha):
    dist=base/'dist'
    manifest=load(base/'manifest.json')
    verify_manifest(base,manifest)
    static=load(HERE/(tag+'-static.json'))
    build=load(base/'package-result.json')
    check(static['status']=='static-passed' and build['status']=='passed' and not build['launched'],'CANDIDATE')
    check(digest(base/'manifest.json')==static['manifestSHA256']==build['manifestSHA256'] and
          digest(base/'package-result.json')==static['packageResultSHA256'],'BUILD_PIN')
    pkg=load(base/'package.json')
    version=pkg['version']
    check(re.fullmatch(r'\d+\.\d+\.\d+',version) and pkg['productName']=='EastGenesis','PRODUCT')
    installer=dist/('EastGenesis Setup '+version+'.exe')
    app=dist/'win-unpacked'/APP
    archive=dist/'win-unpacked'/ASAR
    latest=dist/'latest.yml'
    update=dist/'win-unpacked/resources/app-update.yml'
    paths=[installer,app,archive,latest,update]
    check(all(p.resolve(strict=True)==p for p in paths),'RESOLVED_PATHS')
    footprint={p.relative_to(base).as_posix():digest(p) for p in paths}
    check(sha==static['installer']==build['installer']==footprint[installer.relative_to(base).as_posix()],'INSTALLER')
    check(all(footprint[p]==item['sha256'] for p,item in build['artifacts'].items()),'PACKAGE')
    sources=['package.json','resources/installer.nsh','src/main/app-runtime-paths.ts','electron-builder.release.cjs',
             'electron-builder.windows-preview.cjs','electron-builder.macos-preview.cjs',
             'scripts/validate-windows-update-manifest.mjs','scripts/lib/update-manifest-common.mjs']
    pins={name:digest(base/name) for name in sources}
    check(all(manifest['files'].get(k,manifest['support'].get(k))==v for k,v in pins.items()),'SOURCE_PINS')
    release,win,mac=[(base/name).read_text('utf8') for name in sources[3:6]]
    check(release.count('forceCodeSigning: true')==2 and all(x in release for x in
        ["minimumSystemVersion: '14.0'","target: ['dmg', 'zip']","target: ['nsis']",
         "hardenedRuntime: true","notarize: true"]),'RELEASE_DECLARATIONS')
    check(all('publish: null' in cfg and 'forceCodeSigning: false' in cfg for cfg in [win,mac]) and
          'notarize: false' in mac,'PREVIEW_DECLARATIONS')
    macCfg=pkg['build']['mac']
    check(macCfg['identity'] is None and macCfg['minimumSystemVersion']=='14.0' and
          macCfg['target']==[dict(target=kind,arch=['x64']) for kind in ['dmg','zip']],'BASE_MAC')
    for arch in ['arm64','x64']:
        command=pkg['scripts']['dist:mac:release:'+arch]
        check('electron-builder.release.cjs --mac --'+arch in command,'MAC_ENTRY')
    check(not any(p.suffix.lower() in ('.app','.dmg','.zip') for p in dist.iterdir()),'NO_MAC_IN_THIS_DIST')
    with tempfile.TemporaryDirectory(prefix='egid-',dir=Path(tempfile.gettempdir()).resolve()) as tmp:
        root=Path(tmp)
        env=isolated(root,base)
        node=shutil.which('node.exe')
        pe=capture([shutil.which('pwsh.exe') or 'powershell.exe','-NoProfile','-NonInteractive','-Command',PE],
            root,{**env,'QA_METADATA_FILES':json.dumps([str(p) for p in (installer,app)])})
        info=capture([node,'-',str(base)],root,env,INSPECT.encode('utf8'))
        check(all(p['product']=='EastGenesis' and p['fileVersion']==version for p in pe) and
              [p['productVersion'] for p in pe]==[version,version+'.0'],'PE_VERSION')
        check(all(data['signature']=='NotSigned' and not data['timestamp'] for data in static['pe']),'SIGNATURE')
        a=info['archive']
        check(all(a[key]==pkg[key] for key in ('main','name','productName','version')) and
              a['runtimeName'] and a['runtimeData'] and not a['newProvenance'] and not a['legacyProvenance'],'ARCHIVE')
        y=info['localManifest']
        check(y['version']==version and len(y['files'])==1,'UPDATE_VERSION')
        item=y['files'][0]
        with installer.open('rb') as stream:
            sha512=base64.b64encode(hashlib.file_digest(stream,'sha512').digest()).decode('ascii')
        check(item['url']==y['path']==installer.name.replace(' ','-') and
              item['sha512']==y['sha512']==sha512 and item['size']==installer.stat().st_size,'DECLARED_FILE')
        check(not (dist/y['path']).exists(),'EXPECTED_DIAGNOSTIC_NAME_DRIFT')
        # Run an unmodified copy of the project guard. Its own latest.json goes
        # to a fresh private directory, including when scanning the real dist.
        scripts=[Path(k) for k in sources[-2:]]
        for rel in scripts:
            (root/rel).parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(base/rel,root/rel)
            check(digest(root/rel)==pins[rel.as_posix()],'GUARD_COPY')
        shutil.copytree(base/'node_modules/js-yaml',root/'node_modules/js-yaml')
        def probe(folder,expected):
            job=subprocess.run([node,str(root/scripts[0]),'--dist',str(folder)],cwd=root,env=env,
                capture_output=True,timeout=100,creationflags=subprocess.CREATE_NO_WINDOW)
            result=load(root/'test-results/windows-update-manifest/latest.json')
            diagnostic=job.stderr.decode('utf8')
            check(job.returncode==expected and result['filesChecked']==1 and result['version']==version and
                result['consistent']==(expected==0) and Path(result['manifest'])==folder/'latest.yml','UPDATE_GATE')
            if expected:
                check('no such artifact exists in dist' in diagnostic and 'not found on disk' in diagnostic and
                      y['path'] in diagnostic,'FILENAME_DIAGNOSTIC')
            return dict(code=job.returncode,consistent=result['consistent'],filesChecked=result['filesChecked'])
        original=probe(dist,1)
        comparison=root/'control'
        comparison.mkdir()
        shutil.copyfile(latest,comparison/latest.name)
        shutil.copyfile(installer,comparison/y['path'])
        check(digest(comparison/latest.name)==digest(latest) and digest(comparison/y['path'])==sha,'CONTROL_BYTES')
        control=probe(comparison,0)
    check(footprint=={p.relative_to(base).as_posix():digest(p) for p in paths},'UNCHANGED')
    verify_manifest(base,manifest)
    return {'status':'identity-verified-update-manifest-failed','generatedAt':datetime.now(timezone.utc).isoformat(),
        'scope':'Only QA dist inspected. No app, installer, update, release workflow or Mac build executed. Original dist unchanged.',
        'scriptSHA256':digest(Path(__file__)),'source':static['source'],'output':static['output'],
        'manifestSHA256':static['manifestSHA256'],'installer':sha,'artifactHashes':footprint,'inputs':pins,
        'product':pkg['productName'],'packageName':pkg['name'],'appIdDeclaration':pkg['build']['appId'],
        'version':version,'flags':build['flags'],'pe':[dict(x,**{'machine':s['machine'],'signature':s['signature']})
            for x,s in zip(pe,static['pe'][:2])],'archive':info['archive'],'updater':info['updater'],
        'updateManifest':dict(actual=installer.name,declared=y['path'],size=item['size'],sizeMatches=True,
            sha512Matches=True,actualDirectory=original,isolatedExactNameCopy=control,originalUnchanged=True),
        'declaredOnly':dict(win=pkg['build']['win']['target'],
           windowsPreviewPattern=re.search(r"artifactName: '([^']+)'",win).group(1),
           macPreviewPattern=re.search(r"artifactName: '([^']+)'",mac).group(1),
           baseMacTargets=macCfg['target'],minimumMacVersion=macCfg['minimumSystemVersion'],
           macReleaseArchitectures=['x64','arm64'],macReleaseNotarization=True,
           releaseCodeSigningRequired=True,nsis=pkg['build']['nsis'])}

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--frozen',required=True,type=Path)
    for field in ['tag','name','installer-sha256']:p.add_argument('--'+field,required=True)
    a=p.parse_args()
    if not all(re.fullmatch(r'[a-z0-9-]{1,50}',x) for x in (a.name,a.tag)):p.error('Invalid evidence name')
    target=HERE/(a.name+'.json')
    if target.exists():p.error('Fresh name required')
    try:
        record=inspect(a.frozen.resolve(strict=True),a.tag,a.installer_sha256)
        save(target,record)
        print(record['status'],record['updateManifest'])
        # Preserve the real release-gate failure in the process status.
        sys.exit(2)
    except Rejected as exc:
        print('Identity check interrupted',str(exc))
        sys.exit(1)
