import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { execFileSyncInExecutionEnvironment as execFileSync } from '../wsl/process'
import { isolatedLocalGitEnv, unsafeMergeConfigKeys, withSafeLocalGitConfig } from './safe-git'

// Git compares the normalized text, then converts the result for checkout.
// Resolve attributes in the real repository (including nested and private
// overrides), but never copy its config or executable filters into a preview.
const conversionKeys = ['core.autocrlf', 'core.eol', 'core.safecrlf']
const attributes = ['text', 'crlf', 'eol', 'ident', 'working-tree-encoding', 'filter']

export interface HunkTextRules {
  config: string[]
  attributes: Record<string, string>
}

function gitRead(cwd: string, args: string[], input?: string): string {
  return execFileSync('git', withSafeLocalGitConfig(args), {
    cwd, input, encoding: 'utf8', env: isolatedLocalGitEnv(process.env),
    timeout: 10_000, maxBuffer: 20_000_000, stdio: ['pipe', 'pipe', 'pipe']
  })
}

export function hunkTextRules(repoRoot: string, paths: string[], knownConfig?: string): Map<string, HunkTextRules> {
  const results = new Map<string, HunkTextRules>()
  if (!paths.length) return results
  const data = knownConfig ?? gitRead(repoRoot, ['config', '--includes', '-z', '--list'])
  if (unsafeMergeConfigKeys(data).some(key => /^filter\..+\.(?:clean|smudge|process)$/i.test(key))) {
    throw new Error('仓库配置了可执行 Git filter，无法安全预演。')
  }
  const options = new Map<string, string>()
  for (const entry of data.split('\0')) {
    const separator = entry.indexOf('\n')
    const key = (separator < 0 ? entry : entry.slice(0, separator)).toLowerCase()
    if (conversionKeys.includes(key)) options.set(key, separator < 0 ? 'true' : entry.slice(separator + 1).toLowerCase())
  }
  const config = Array.from(options, ([key, value]) => key + '=' + value)
  // One Git invocation per diff, regardless of file count. The paths are
  // repository-relative and NUL-delimited so whitespace is never significant.
  const output = gitRead(repoRoot, ['check-attr', '-z', '--stdin', ...attributes], paths.join('\0') + '\0')
  const fields = output.split('\0')
  let i = 0
  for (const path of paths) {
    const values: Record<string, string> = {}
    for (const attr of attributes) {
      if (fields[i++] !== path || fields[i++] !== attr || !fields[i]) throw new Error('无法核对 Git 文件属性。')
      values[attr] = fields[i++]
    }
    results.set(path, { config, attributes: values })
  }
  if (i !== fields.length - 1 || fields[i] !== '') throw new Error('Git 文件属性结果不完整。')
  return results
}

export function scratchConversionArgs(root: string, rules: HunkTextRules): string[] {
  const args: string[] = []
  for (const setting of rules.config) {
    if (!/^core\.(?:autocrlf|safecrlf|eol)=(?:[a-z0-9]+)?$/.test(setting)) throw new Error('Git 换行配置无效。')
    args.push('-c', setting)
  }
  const flags: string[] = []
  for (const [key, value] of Object.entries(rules.attributes)) {
    if (value === 'unspecified' || value === 'unset') {
      if (value === 'unset') flags.push('-' + key)
      continue
    }
    if (!['text', 'crlf', 'eol'].includes(key)) throw new Error(`无法安全预演包含 Git ${key} 属性的文件。`)
    if (value === 'set') flags.push(key)
    else if (['auto', 'lf', 'crlf', 'input'].includes(value)) flags.push(key + '=' + value)
    else throw new Error('不支持的 Git 文本转换属性。')
  }
  if (flags.length) {
    const file = join(root, 'checkout-attributes')
    writeFileSync(file, '* ' + flags.join(' ') + '\n', { flag: 'wx', mode: 0o600 })
    args.push('-c', 'core.attributesFile=' + file)
  }
  return args
}
