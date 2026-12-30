import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 })
}

// The verifier runs outside the exported directory. Pin one commit even if
// HEAD moves while dependencies are restored or a long test is running.
export function readTree(repo) {
  const commit = git(repo, 'rev-parse', '--verify', 'HEAD^{commit}').trim()
  const tree = git(repo, 'rev-parse', commit + '^{tree}').trim()
  const entries = git(repo, 'ls-tree', '-rz', '--full-tree', commit).split('\0').filter(Boolean)
  const files = new Map()
  for (const entry of entries) {
    const [metadata, ...rest] = entry.split('\t')
    const path = rest.join('\t')
    const [mode, type, oid] = metadata.split(' ')
    if (type !== 'blob' || !['100644', '100755'].includes(mode) || !path ||
        !resolve(repo, path).startsWith(repo + sep)) throw new Error('Unsupported tree entry: ' + path)
    files.set(path, oid)
  }
  return { commit, tree, files }
}

export function exportSource(repo, commit, folder, env) {
  const python = env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  // Stream the archive, no checkout or modification of the developer's index.
  execFileSync(python, ['-I', '-S', '-B', '-X', 'utf8', '-c',
    'import subprocess,sys,tarfile\n' +
    'with subprocess.Popen(["git","archive","--format=tar",sys.argv[1]], stdout=subprocess.PIPE) as child:\n' +
    ' with tarfile.open(fileobj=child.stdout,mode="r|",encoding="utf-8") as stream:\n' +
    '  stream.extractall(sys.argv[2],filter="data")\n' +
    ' if child.wait(): raise RuntimeError("git archive failed")\n', commit, folder],
  { cwd: repo, env, windowsHide: true, timeout: 240_000 })
}

export function fingerprint(folder, tree) {
  const digest = createHash('sha256')
  const changed = []
  for (const [path, oid] of tree.files) {
    const full = join(folder, path)
    if (!lstatSync(full, { throwIfNoEntry: false })?.isFile()) { changed.push(path); continue }
    const bytes = readFileSync(full)
    const blob = createHash(oid.length === 40 ? 'sha1' : 'sha256')
      .update('blob ' + bytes.length + '\0').update(bytes).digest('hex')
    if (blob !== oid) changed.push(path)
    digest.update(path).update('\0').update(sha256(bytes)).update('\n')
  }
  // Untracked code in these directories could change resolution in a test.
  for (const prefix of ['src', 'scripts']) {
    const visit = dir => {
      for (const item of readdirSync(join(folder, dir), { withFileTypes: true })) {
        const key = dir + '/' + item.name
        if (item.isDirectory()) visit(key)
        else if (!tree.files.has(key)) changed.push(key)
      }
    }
    visit(prefix)
  }
  if (changed.length) throw new Error('Source mismatch (' + changed.length + '): ' + changed.slice(0, 5).join(', '))
  return { commit: tree.commit, tree: tree.tree, files: tree.files.size, sha256: digest.digest('hex') }
}
