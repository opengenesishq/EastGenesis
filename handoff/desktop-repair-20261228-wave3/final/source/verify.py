"""Read-only validation for either snapshot. Run at the project root."""
import hashlib, json, sys
from pathlib import Path
if len(sys.argv) != 2 or sys.argv[1] not in ('before', 'candidate'):
    raise SystemExit('Usage: python -S <patches>/verify.py before|candidate')
state = sys.argv[1]
base = Path(__file__).resolve().parent
manifest = json.loads((base/'manifest.json').read_bytes())
def sha(data):
    return hashlib.sha256(data).hexdigest()
def check_name(k):
    if Path(k).is_absolute() or '..' in Path(k).parts or ':' in k:
        raise SystemExit('Unexpected bundle path')
for line in (base/'SHA256SUMS.txt').read_text(encoding='utf-8').splitlines():
    expected, relative = line.split('  ', 1)
    check_name(relative)
    if sha((base/relative).read_bytes()) != expected:
        raise SystemExit('Bundle content mismatch: '+relative)
files = {}
def scan(path):
    if path.is_symlink() or (hasattr(path, 'is_junction') and path.is_junction()):
        raise SystemExit('Unexpected link: '+str(path))
    if path.is_dir():
        for f in path.iterdir():
            scan(f)
    elif path.is_file():
        files[path.as_posix()] = sha(path.read_bytes())
    else:
        raise SystemExit('Unexpected missing file or directory: '+str(path))
for area in ('src', 'scripts'):
    scan(Path(area))
digest = sha(''.join(f'{k}\t{files[k]}\n' for k in sorted(files)).encode('utf-8'))
print(state, len(files), digest)
wrong = [entry['path'] for entry in manifest['files'] if files.get(entry['path']) != entry[state]]
if digest != manifest[state+'Digest'] or len(files) != manifest[state+'Inputs'] or wrong:
    print('Affected paths differing from snapshot:', len(wrong), *wrong[:10], sep='\n')
    raise SystemExit('Input mismatch. Check local edits, extra files, line endings and project root.')
print('OK: bundle and src/scripts match')
