import type { ToolDefinition } from './tools/tool-types'

// Only an explicit list of existing source files with a per-file readback
// instruction starts this sequence. It cannot grant access to any of them.
const source = /(?:^|[\s,，、:：])((?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,119}\.(?:[cm]?[jt]sx?|vue|java|py|go|rs|c|h|cc|cpp|hpp|rb|php|kt|cs|swift|scala|css|html))(?=$|[\s，,。；;、:：]|\.(?![\p{L}\p{N}_]))/giu
const conjunction = /^(?:\s*(?:和|及|与|、|，|,|以及|(?:,?\s*and))\s*)$/i
const moreFiles = /^\s*(?:以及|和|及|与|、|，|,|,?\s*and\b)\s*[^\s,，、。；;]+\.[a-z0-9]{1,12}(?=$|[\s,，、。；;.])/i

// Accept a quoted path token without turning a quoted instruction or sample
// into an editing request. A quoted sentence must never contribute a verb.
function unquotePath(quoted: string): string {
  const name = quoted.slice(1,-1)
  // Retain unsupported extensions too so a mixed list cannot be truncated.
  return /^[\p{L}\p{N}_./-]+\.[a-z0-9]{1,12}$/iu.test(name) ? ' ' + name + ' ' : ' '
}

export function codeReviewRequest(text: string): { files: string[]; repair: boolean } | undefined {
  if (!text || text.length > 24000 || /[\0\\]|https?:|\.{2}\/|(?:^|\s)\//i.test(text)) return
  const plain = text.replace(/(\x60{3}|~{3})[\s\S]*?(?:\1|$)/gu,' ').replace(/^\s*>[^\n]*/gmu,' ')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|(?<!\w)'[^']*'(?!\w)|\x60[^\x60]*\x60/gu,unquotePath)
  if (/(?:^|[\s,，、:：])(?:\.\/|\/)/.test(plain)) return
  const files = [...plain.matchAll(source)]
  if (files.length < 2 || files.length > 8) return
  const intent = plain.replace(source,' ')
    .replace(/(?:不要|不得|勿|禁止|别)(?:修改|更改|改动|写入|编辑)(?:其他|其余|别的)文件|\b(?:never|do not|don['’]t) (?:edit|modify|touch|change) (?:any )?other files?\b/giu,' ')
  if (/(?:如果|若|假如|除非|示例|例如|举例|假设|预览|先别|只读|演示|建议|等我|确认后|批准后|暂不|如何|怎么|是否|[?？]|(?:别|不要|不得|不能|不可|不准|勿|不许|禁止|无需|不用|不必).{0,8}(?:读|修改|更改|修复|写|改动|编辑|修正)|\b(?:if|unless|until|examples?|preview|suggest|simulate|dry[-_ ]?run|how to|without reading|read.only|instead of|except|wait for|(?:never|don['’]t|do not|cannot|must not) (?:\w+ ){0,2}(?:read|reread|edit|fix|update|correct|modify|change|write|touch))\b)/i.test(intent)) return
  if (!/(?:依次|逐个|逐一|分别|每个文件|每份代码|\b(?:each (?:one|file)|one (?:at a time|by one)|in order|sequentially)\b)/i.test(intent) ||
      !/(?:读回|回读|改后重读|修改后(?:再|重新)?读|\bre-?read\b|\bread (?:it|each(?: file)?|each one|them) back\b)/i.test(intent)) return
  const prefix = plain.slice(0, files[0].index)
  const directive = /(?:修复|修正|改动|更改|修改|编辑|\b(?:fix|edit|modify|update|correct|change))\s*(?:以下|这|这两个|这几个|文件|the|both|these|the following|files|in|[:：\s]){0,10}$/i.exec(prefix)
  if (!directive) return
  let end = 0
  for (const match of files) {
    const pos = match.index + match[0].length - match[1].length
    if (end && !conjunction.test(plain.slice(end, pos))) return
    if (match[1].length > 240 || match[1].includes('..')) return
    end = match.index + match[0].length
  }
  if (moreFiles.test(plain.slice(end))) return
  const paths = files.map(m => m[1])
  if (new Set(paths.map(file => file.toLowerCase())).size !== paths.length) return
  // Only ask about a behavior-preserving proposal when the user requested
  // a fix. Refactoring and ordinary edits may intentionally be equivalent.
  const repair = /^(?:修复|修正|fix|correct)/i.test(directive[0]) &&
    !/(?:重构|等价|(?:保留|保持|不改[变动]?|不影响).{0,12}(?:行为|语义|逻辑|功能)|(?:行为|语义|逻辑|功能).{0,8}不变|\b(?:refactor\w*|equivalent|preserve|unchanged|without changing|no behaviou?r(?:al)? changes?|(?:keep|retain) (?:\w+ ){0,3}behaviou?r)\b)/i.test(intent)
  return { files: paths, repair }
}

export function requestedCodeReviews(text: string): string[] | undefined {
  return codeReviewRequest(text)?.files
}

// Only a standalone affirmative acceptance heading and a single terminal
// JS/TS block in the current user's explicit edit request. No authority.
export function requestedAssertionBlock(text: string): string | undefined {
  if (text.length > 24000 || (text.match(/\x60{3}|~{3}/g)?.length ?? 0) !== 2) return
  const lines = text.trimEnd().split(/\r?\n/)
  const start = lines.findIndex(line => /^\x60{3}(?:js|ts|javascript|typescript)$/i.test(line))
  if (start < 2 || lines.at(-1) !== '\x60\x60\x60') return
  if (!/^(?:(?:必须满足|请确保通过|需要通过)(?:以下|下列|随附)断言|(?:must satisfy|must pass|please satisfy) the following assertions)[。.:：]?$/i
    .test(lines[start-1])) return
  const context = lines.slice(0, start-1).join('\n').replace(source,' ')
  if (/(?:过期|作废|历史|忽略|无视|仅供参考|示例|举例|引用|反例|旧断言|不必满足|无需通过)|\b(?:obsolete|historical|ignore|disregard|outdated|quoted?|sample|examples?|old (?:assertions|checks))\b/i
    .test(context)) return
  const block = lines.slice(start+1,-1).join('\n')
  return block && block.length <= 4096 ? block : undefined
}

/** This extra constraint never grants editing. The caller has independently
 * identified an ordered, user-requested code review. Ignore quoted examples. */
export function singleReturnRequested(text: string): boolean {
  if (!text || text.length > 24000) return false
  const instruction = text.replace(/(\x60{3}|~{3})[\s\S]*?(?:\1|$)/gu, ' ').replace(/^\s*>[^\n]*/gmu, ' ')
    .replace(/\x60return\x60/g, 'return')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|(?<!\w)'[^']*'(?!\w)|\x60[^\x60]*\x60/gu, ' ')
  if (/(?:不要|不能|无需|别|不必|不要求)\s*只|(?:do not|don't|never|not)\s+only\b|允许(?:改|写)?多行/i.test(instruction)) return false
  return /(?:每个文件|每份代码|各文件|逐文件)\s*(?:都|中)?\s*(?:只|仅)(?:能|允许)?(?:修改|更改|改动|改|替换)\s*(?:return\s*(?:后的?|语句中的?)?\s*(?:一行|单行)|(?:一行|单行)\s*return)\s*(?:的)?表达式/i.test(instruction) ||
    /\b(?:only\s+(?:change|edit|replace|modify)|(?:change|edit|replace|modify)\s+only)\s+(?:the\s+)?(?:single[- ]line|one[- ]line)\s+return\s+expression\s+(?:in|of|for)\s+each\s+file\b/i.test(instruction)
}

export type EditStep = {
  path: string
  action: 'inspect' | 'change' | 'verify'
  page: number
  singleReturn?: boolean
  uniqueLine?: boolean
  parametersOnly?: boolean
}

/** Select from the already permitted catalogue. No forced tool_choice, no
 * provider-specific fields and no path taken from a previous model call. */
export function codeReviewTools(tools: ToolDefinition[], step?: EditStep): ToolDefinition[] {
  if (!step) return []
  const read = step.action !== 'change'
  const name = read ? 'read_file' : 'search_replace'
  return tools.filter(tool => tool.function.name === name).map(tool => {
    const input = tool.function.parameters
    const key = read ? 'path' : 'file_path'
    const properties: Record<string, unknown> = read ? {} : Object.fromEntries(Object.entries(input.properties as Record<string, unknown>)
      .filter(([key]) => key !== 'dry_run'))
    const required = read ? ['path'] : (input.required as string[] ?? [])
    const file = JSON.stringify(step.path)
    const description = read
      ? (step.action === 'verify' ? 'The change succeeded. Read the saved file now to verify it: ' :
        'Read this source file now before changing it: ') + file +
        (step.page > 1 ? ' Continue with page ' + step.page + '.' : '') + ' Call read_file once. Do not give a final answer yet.'
      : step.singleReturn && step.uniqueLine && step.parametersOnly
      ? 'Edit one return line in ' + file + '. Use only this function’s parameters from the latest read. ' +
        'Treat earlier results as inputs. Check which condition or operator must change, including boundary cases. ' +
        'Preserve indentation, line ending and surrounding code. Then read back.'
      : step.singleReturn && step.uniqueLine
      ? 'Edit ' + file + ' now. Copy one return line exactly, without a newline or surrounding code. ' +
        'Check which requirements the original expression already meets. Keep those operations. ' +
        'Make the smallest correct edit. Add only the missing behavior, once. ' +
        'For strings, use just a chain of built-in methods without arguments when that suffices. ' +
        'Use substitution only when required. Then read back.'
      : step.singleReturn
      ? 'Call search_replace once on ' + file + '. Change one return line, only the expression. ' +
        'If the line repeats, copy enough identical context on both sides to identify its function (at least three nonblank lines total). ' +
        (step.parametersOnly ? 'Use only that function’s parameters. ' : '') + 'Then read back.'
      : 'Now edit ' + file + ' with search_replace. Only this file. Use the complete original and replacement lines. ' +
        'Make one real edit, then read it back. ' + tool.function.description
    if (step.singleReturn && !read) {
      const line = step.uniqueLine ? { pattern: '^[ \\t]*return[ \\t]+[^\\r\\n\\u2028\\u2029]+$' } : {}
      properties.replacements = { type: 'array', minItems: 1, maxItems: 1, items: {
        type: 'object', additionalProperties: false, required: ['old_str', 'new_str'], properties: {
          old_str: { type: 'string', ...line, description: '完整原行' },
          new_str: { type: 'string', ...line, description: step.parametersOnly
            ? '保留缩进的完整新行。只用当前函数的形参，检查条件和边界值是否符合用户要求。'
            : step.uniqueLine
            ? '保留缩进的完整新行。复用原式中正确的部分，只补缺失的操作。要求原样保留的字符无需处理，数量和顺序不变。'
            : '保留缩进的新行' }
        }
      } }
    }
    return { ...tool, function: { ...tool.function, description, parameters: {
      type: 'object', additionalProperties: false,
      properties: { ...properties, [key]: { type: 'string', enum: [step.path] },
        ...(read && step.page > 1 ? { page: { type: 'integer', enum: [step.page] } } : {}) },
      required: read && step.page > 1 ? [...required, 'page'] : required
    } } }
  })
}
