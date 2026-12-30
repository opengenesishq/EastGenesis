"""Reproduce the GitHub basename transformation offline. Never write to dist."""
import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from journeys import check, digest, isolated, load, Rejected
from verify import HERE, ASAR, verify_manifest, save

PROBE = r"""
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const {pathToFileURL} = require('node:url')
const base = process.argv[2], work = process.argv[3]
const req = require('node:module').createRequire(path.join(base, 'package.json'))
const source = p => import(pathToFileURL(path.join(base, p)).href)
const read = p => fs.readFileSync(path.join(base,p))
const yaml = p => req('js-yaml').load(fs.readFileSync(p,'utf8'))
const {Platform} = req('app-builder-lib')
const {computeSafeArtifactNameIfNeeded} = req('app-builder-lib/out/platformPackager')
const {createUpdateInfoTasks} = req('app-builder-lib/out/publish/updateInfoBuilder')
const {GitHubProvider} = req('electron-updater/out/providers/GitHubProvider')
;(async () => {
  const {installerFor,sha512Base64File} = await source('scripts/lib/update-manifest-common.mjs')
  const {releasePlatformArtifactNames} = await source('scripts/lib/release-platform-matrix.mjs')
  const {version,build} = req('./package.json')
  const releaseName = installerFor(version)
  const releaseFiles = releasePlatformArtifactNames(version,'windows-x64')
  assert.deepEqual(releaseFiles,[releaseName,releaseName+'.blockmap','latest.yml'])
  const actual = yaml(path.join(base,'dist/latest.yml'))
  const control = yaml(path.join(work,'latest.yml'))
  const file = path.join(work,releaseName)
  const sha512 = sha512Base64File(file), size = fs.statSync(file).size
  const safe = computeSafeArtifactNameIfNeeded(releaseName, () => {throw Error('Unexpected fallback')})
  assert.equal(safe, actual.path)
  assert.equal(sha512, actual.sha512)
  assert.equal(size, actual.files[0].size)
  assert.equal(computeSafeArtifactNameIfNeeded(safe,()=>{throw Error('Unexpected fallback')}), null)
  assert.deepEqual(control,{...actual,path:releaseName,files:[{...actual.files[0],url:releaseName}]})
  assert.deepEqual(build.publish.map(p=>p.provider),['github'])
  const event = {packager:{platform:Platform.WINDOWS,appInfo:{version},
      config:{},platformSpecificBuildOptions:{},getResource:async()=>null},
    target:{outDir:work},file,safeArtifactName:safe,updateInfo:{size,sha512},arch:null}
  const providerOptions = {provider:'github',host:'example.invalid',owner:'test',repo:'test'}
  async function simulate(provider,expected) {
    const tasks = await createUpdateInfoTasks(event,[provider])
    assert.equal(tasks.length,1)
    assert.equal(path.basename(tasks[0].file),'latest.yml')
    const doc = tasks[0].info
    assert.deepEqual({...doc,releaseDate:expected.releaseDate},expected)
    return {provider:provider.provider, path:doc.path, url:doc.files[0].url, sizeAndSha512Match:true}
  }
  const github = await simulate(providerOptions,actual)
  const generic = await simulate({provider:'generic',url:'https://example.invalid/'},control)
  // This provider receives no executor. Only resolve in-memory URL paths.
  const resolver = new GitHubProvider(providerOptions,{}, {executor:null,platform:'win32'})
  function resolve(doc) {
    const [f] = resolver.resolveFiles({...doc,tag:'v'+version})
    assert.equal(f.url.hostname,'example.invalid')
    const [,current] = resolver.getBlockMapFiles(f.url,'0.0.0',version)
    assert.equal(path.posix.basename(f.url.pathname),safe)
    assert.equal(path.posix.basename(current.pathname),safe+'.blockmap')
    return {installer:path.posix.basename(f.url.pathname),blockmap:path.posix.basename(current.pathname)}
  }
  const asar = await import(pathToFileURL(req.resolve('@electron/asar')).href)
  const archive = path.join(base,'dist/win-unpacked/resources/app.asar')
  const packaged = []
  for (const mod of ['providers/GitHubProvider.js','providers/Provider.js','util.js']) {
    const name = 'node_modules/electron-updater/out/'+mod
    assert.ok(asar.extractFile(archive,path.normalize(name)).equals(read(name)))
    packaged.push(name)
  }
  process.stdout.write(JSON.stringify({releaseName,releaseFiles,safe,github,generic,packaged,
    resolver:{original:resolve(actual),localControl:resolve(control)}}))
})().catch(e=>{console.error('PROBE',e.name,e.stack.split('\n').filter(l=>l.includes('[stdin]:')).slice(0,1)); process.exitCode=1})
"""

def inspect(base,tag,sha):
    identity_file=HERE/(tag+'-identity.json')
    identity=load(identity_file)
    manifest=load(base/'manifest.json')
    verify_manifest(base,manifest)
    check(identity['status']=='identity-verified-update-manifest-failed' and
          identity['manifestSHA256']==digest(base/'manifest.json') and
          identity['scriptSHA256']==digest(HERE/'identity.py') and
          identity['installer']==sha,'IDENTITY')
    names=identity['updateManifest']
    version=identity['version']
    check(re.fullmatch(r'\d+\.\d+\.\d+',version) and
          names['actual']=='EastGenesis Setup '+version+'.exe' and
          names['declared']==names['actual'].replace(' ','-'),'LOCAL_NAME')
    check(names['actualDirectory']['code']==1 and names['isolatedExactNameCopy']['code']==0,'HISTORY')
    installer=base/'dist'/names['actual']
    latest=base/'dist/latest.yml'
    blockmap=installer.with_name(installer.name+'.blockmap')
    paths=[installer,latest,blockmap,base/'dist/win-unpacked'/ASAR]
    check(all(p.resolve(strict=True)==p for p in paths),'DIST_PATHS')
    artifacts={p.relative_to(base).as_posix():digest(p) for p in paths}
    check(all(artifacts[p]==v for p,v in identity['artifactHashes'].items() if p in artifacts) and
          artifacts['dist/'+installer.name]==sha and not (base/'dist'/names['declared']).exists(),'DIST_PIN')
    sources=['scripts/validate-windows-update-manifest.mjs','scripts/lib/update-manifest-common.mjs',
             'scripts/validate-windows-signing.mjs','scripts/lib/release-platform-matrix.mjs',
             'scripts/lib/release-packaging-policy.mjs','package.json','package-lock.json']
    pins={p:manifest['files'][p] for p in sources}
    signing=(base/sources[2]).read_text('utf8')
    check(all(t in signing for t in ['yaml.path !== installer','entry?.url !== installer',
        'chosenSetup === expectedSetup','matching[0].artifact !== installer',
        'const installer = '+chr(96)+'EastGenesis Setup $'+'{pkg.version}.exe'+chr(96)]),'SIGNING_DECLARATION')
    modules=['app-builder-lib/out/'+n+'.js' for n in ['platformPackager','publish/updateInfoBuilder',
        'targets/nsis/NsisTarget','targets/differentialUpdateInfoBuilder']]
    modules+=['electron-updater/out/'+n+'.js' for n in ['providers/GitHubProvider','providers/Provider','util']]
    depfiles=[base/'node_modules'/rel for rel in modules]
    dependencies={p.relative_to(base).as_posix():digest(p) for p in depfiles}
    lock=load(base/'package-lock.json')['packages']
    versions={}
    for lib in ['app-builder-lib','electron-updater']:
        key='node_modules/'+lib
        versions[lib]=load(base/key/'package.json')['version']
        check(versions[lib]==lock[key]['version'],'DEPENDENCY_VERSION')
    with tempfile.TemporaryDirectory(prefix='egnames-') as tmp:
        root=Path(tmp)
        env=isolated(root,base)
        folder=root/'control'
        folder.mkdir()
        node=shutil.which('node.exe')
        for name in sources[:2]:
            target=root/name
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(base/name,target)
            check(digest(target)==pins[name],'GUARD_COPY')
        shutil.copytree(base/'node_modules/js-yaml',root/'node_modules/js-yaml')
        control=folder/installer.name
        shutil.copyfile(installer,control)
        original=latest.read_bytes()
        before=names['declared'].encode('ascii')
        after=installer.name.encode('ascii')
        check(original.count(before)==2,'REFERENCES')
        (folder/latest.name).write_bytes(original.replace(before,after))
        check(digest(control)==sha,'CONTROL_EXE')
        job=subprocess.run([node,str(root/sources[0]),'--dist',str(folder)],cwd=root,env=env,
            capture_output=True,timeout=100,creationflags=subprocess.CREATE_NO_WINDOW)
        guard=load(root/'test-results/windows-update-manifest/latest.json')
        check(job.returncode==0 and guard['consistent'] and guard['filesChecked']==1 and
              guard['version']==version and Path(guard['manifest'])==folder/latest.name,'CONTROL_GUARD')
        probe=subprocess.run([node,'-',str(base),str(folder)],input=PROBE.encode(),cwd=root,env=env,
            capture_output=True,timeout=100,creationflags=subprocess.CREATE_NO_WINDOW)
        if probe.returncode:
            locations=re.findall(rb'\[stdin\]:[0-9]+:[0-9]+',probe.stderr)
            print('Offline module check stopped',locations[:1])
            raise Rejected('OFFLINE_MODULES')
        resolved=json.loads(probe.stdout)
        check(resolved['releaseName']==installer.name and resolved['safe']==names['declared'] and
              all(p in dependencies for p in resolved['packaged']),'EXPECTED_NAMES')
        check(digest(control)==sha and (folder/latest.name).read_bytes()==original.replace(before,after),
              'UNCHANGED_CONTROL')
        local=dict(code=job.returncode,consistent=guard['consistent'],installer=installer.name,
              manifestSHA256=digest(folder/latest.name),changedFields=['path','files[0].url'],installerSHA256=sha)
    check(artifacts=={p.relative_to(base).as_posix():digest(p) for p in paths} and
          dependencies=={p.relative_to(base).as_posix():digest(p) for p in depfiles},'UNCHANGED_ORIGINAL')
    verify_manifest(base,manifest)
    return dict(status='reproduced-original-manifest-still-fails',generatedAt=datetime.now(timezone.utc).isoformat(),
        scope='Offline name-only controls. Original manifest failure retained. No signing, upload, install or network update.',
        scriptSHA256=digest(Path(__file__)),identitySHA256=digest(identity_file),manifestSHA256=identity['manifestSHA256'],
        source=identity['source'],output=identity['output'],installer=sha,artifacts=artifacts,
        sources=pins,moduleSHA256=dependencies,versions=versions,offline=resolved,
        originalGuardCode=names['actualDirectory']['code'],renamedExeGuardCode=names['isolatedExactNameCopy']['code'],
        localManifestControl=local,signingNameChecks='static only, signing never run',
        qaBuildLogPresent=(base/'dist/build-log.json').exists(),originalUnchanged=True)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--frozen',required=True,type=Path)
    for key in ['tag','name','installer-sha256']:p.add_argument('--'+key,required=True)
    a=p.parse_args()
    if not all(re.fullmatch(r'[a-z0-9-]{1,50}',s) for s in (a.name,a.tag)):p.error('Invalid evidence name')
    target=HERE/(a.name+'.json')
    if target.exists():p.error('Fresh name required')
    try:
        record=inspect(a.frozen.resolve(strict=True),a.tag,a.installer_sha256)
        save(target,record)
        print(record['status'],record['offline'])
        sys.exit(2)
    except Rejected as exc:
        print('Incomplete offline control',str(exc))
        sys.exit(1)
