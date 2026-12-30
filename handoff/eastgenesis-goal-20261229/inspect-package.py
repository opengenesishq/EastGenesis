"""Inspect this local NSIS payload as data. Never run the installer."""
from pathlib import Path
import json,struct,subprocess,hashlib,sys,os
root=Path(sys.argv[1]).resolve()
report=json.loads((root/'package-result.json').read_text('utf8'))
assert report['mode']=='local unsigned, no install, no publishing'
stage=root/'static-payload-final'
stage.mkdir(exist_ok=False)
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
setup=next((root/'dist').glob('*Setup*.exe'))
for name,record in report['artifacts'].items(): assert sha(root/name)==record['sha256']
archive=setup.read_bytes()
offset=archive.find(b'7z\xbc\xaf\x27\x1c')
assert offset>0
start,size=struct.unpack_from('<QQ',archive,offset+12)
end=offset+32+start+size
assert offset+10000000<end<=len(archive)
payload=stage/'embedded.7z'
payload.write_bytes(archive[offset:end])
seven=next((Path(os.environ['LOCALAPPDATA'])/'electron-builder/Cache').glob('7zip@*/7zip-win-x64-*/bin/7za.exe'))
out=stage/'extracted'
res=subprocess.run([seven,'x','-o'+str(out),payload],capture_output=True)
assert res.returncode==0,res.stderr
def inventory(path):
    return {p.relative_to(path).as_posix():sha(p) for p in sorted(path.rglob('*')) if p.is_file()}
orig=inventory(root/'dist/win-unpacked')
embedded=inventory(out)
mismatch=[p for p in orig.keys()|embedded.keys() if orig.get(p)!=embedded.get(p)]
ps="""
$ErrorActionPreference='Stop'
@(Get-ChildItem 'dist/*Setup*.exe','dist/win-unpacked/EastGenesis.exe','static-payload-final/extracted/EastGenesis.exe' -File |ForEach-Object {
  $s=Get-AuthenticodeSignature -LiteralPath $_.FullName
  $v=$_.VersionInfo
  [pscustomobject]@{file=(Resolve-Path -Relative $_.FullName);product=$v.ProductName;version=$v.ProductVersion;fileVersion=$v.FileVersion;company=$v.CompanyName;signature=[string]$s.Status;signer=[bool]$s.SignerCertificate;timestamp=[bool]$s.TimeStamperCertificate}
})|ConvertTo-Json -Compress
"""
sig=json.loads(subprocess.check_output([sys.argv[2] if len(sys.argv)>2 else 'pwsh.exe','-NoProfile','-Command',ps],cwd=root).decode('utf8','replace'))
assert len(sig)==3
detail={'scope':'Unsigned local packaging test. No installation. PE version resources and application package version are separate.','installer':sha(setup),'payloadOffset':offset,'archiveSize':end-offset,'trailingBytes':len(archive)-end,'payloadSHA256':sha(payload),'extractExit':res.returncode,'pe':sig,'fileCount':len(embedded),'unpackedCount':len(orig),'mismatches':sorted(mismatch),'contents':embedded}
detail['changedOrMissing']=[p for p,h in embedded.items() if orig.get(p)!=h]
detail['extraAfterLaunch']={p:orig[p] for p in orig if p not in embedded}
if 'debug.log' in detail['extraAfterLaunch']:
    log=root/'dist/win-unpacked/debug.log'
    lines=log.read_text('utf8').splitlines()
    detail['launchLog']={'lines':len(lines),'bytes':log.stat().st_size,'afterSetup':log.stat().st_mtime>setup.stat().st_mtime,'localeWarnings':sum('locale_file_path.empty()' in l for l in lines)}
    assert detail['launchLog']['afterSetup'] and detail['launchLog']['localeWarnings']>0
(stage/'verification.json').write_text(json.dumps(detail,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print(json.dumps({k:v for k,v in detail.items() if k!='contents'},ensure_ascii=False))
assert not detail['changedOrMissing'] and set(detail['extraAfterLaunch'])<= {'debug.log'} and len(embedded)>100
