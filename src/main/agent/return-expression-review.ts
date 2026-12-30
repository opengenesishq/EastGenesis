import ts from 'typescript'
import { createHash } from 'node:crypto'
import { planSearchReplace, searchReplacementArgs } from './tools/search-replace'
import { formatSelectionExample, mixedNullishOperators, reviewReturnSelection, type SelectionExample } from './return-selector-review'
import { returnSyntaxIssue, type ReturnSyntaxIssue } from './return-js-syntax'
import { directArgumentSources, reviewReturnArguments } from './return-argument-review'
import { inlineAssertionDifference, type InlineAssertions } from './return-assertions'
import type { ArgumentMove } from '../../shared/argument-moves'
import type { AssertionMismatch } from '../../shared/file-turn-receipt'

// A small glossary for common no-argument calls, conditional on the receiver
// being an ordinary string. Method names alone do not prove runtime types.
const stringMethods = new Map([
  ['trim', 'removes all whitespace at both ends and preserves the entire interior'],
  ['trimStart', 'removes all leading whitespace and preserves the rest'],
  ['trimEnd', 'removes all trailing whitespace and preserves the rest'],
  ['toLowerCase', 'convert to lowercase'],
  ['toUpperCase', 'convert to uppercase'],
  ['normalize', 'normalize Unicode to NFC']
])

// Describe the current function in the existing, untrusted read result only.
// No source snippets in the system prompt, tool schema, or persistent state.
// A read never raises authority or removes the normal digest precondition.
function localFacts(statement: ts.ReturnStatement) {
  const owner = ts.findAncestor(statement.parent, ts.isFunctionLike)
  if (!owner || !ts.isFunctionLike(owner) || owner.parameters.length > 10) return
  const parameters: string[] = []
  for (const p of owner.parameters) {
    if (!ts.isIdentifier(p.name) || p.name.getText() !== p.name.text ||
        !/^[A-Za-z_$][A-Za-z_$0-9]{0,39}$/.test(p.name.text) ||
        p.name.text === 'this' || parameters.includes(p.name.text)) return
    parameters.push(p.name.text)
  }
  // An identifier with the same spelling is not sufficient. A local block or
  // catch can shadow the argument, and earlier statements (or a default
  // initializer) can overwrite its value. A primitive literal default has
  // no side effects. Never include the literal in the derived facts.
  const block = statement.parent
  if (!ts.isBlock(block) || block.parent !== owner || block.statements.length !== 1 ||
      block.statements[0] !== statement || owner.parameters.some(p => p.dotDotDotToken ||
        p.initializer && !ts.isStringLiteral(p.initializer) && !ts.isNumericLiteral(p.initializer) &&
        p.initializer.kind !== ts.SyntaxKind.TrueKeyword && p.initializer.kind !== ts.SyntaxKind.FalseKeyword &&
        p.initializer.kind !== ts.SyntaxKind.NullKeyword)) {
    return { parameters }
  }
  let node = statement.expression
  if (node && ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && ts.isIdentifier(node.right) &&
      node.left.text !== node.right.text && node.left.text === node.left.getText() && node.right.text === node.right.getText() &&
      parameters.includes(node.left.text) && parameters.includes(node.right.text)) {
    const op = node.operatorToken.kind
    const condition = op === ts.SyntaxKind.BarBarToken ? 'falsy, including false, zero and empty text'
      : op === ts.SyntaxKind.AmpersandAmpersandToken ? 'truthy'
      : op === ts.SyntaxKind.QuestionQuestionToken ? 'null or undefined' : undefined
    if (condition) return { parameters, originalCondition: node.right.text + ' is selected when ' + node.left.text + ' is ' + condition }
  }
  const methods: string[] = []
  let hasCaseMapping = false
  while (node && ts.isCallExpression(node) && !node.questionDotToken && node.arguments.length === 0 &&
      !node.typeArguments && ts.isPropertyAccessExpression(node.expression) && !node.expression.questionDotToken &&
      methods.length < 4) {
    const method = node.expression.name.text
    const meaning = stringMethods.get(method)
    if (!meaning || node.expression.name.getText() !== method) break
    if (method === 'toUpperCase' || method === 'toLowerCase') {
      if (hasCaseMapping) return { parameters }
      hasCaseMapping = true
    }
    methods.unshift(method + '() = ' + meaning)
    node = node.expression.expression
  }
  if (!methods.length || !node || !ts.isIdentifier(node) || !parameters.includes(node.text) ||
      node.getText() !== node.text) return { parameters }
  return { parameters, receiver: node.text, alreadyAppliedIfString: methods }
}

/** Only a complete, digest-verified, single-line source can provide edit facts.
 * An unrecognized expression retains the standard single-line path. */
export function returnLineReview(file: string, output: string, digest: string,
  step?: { verified: number; total: number }, assertions?: InlineAssertions):
  { output: string; assertionMismatch?: AssertionMismatch } | undefined {
  try {
    const page = JSON.parse(output)
    const text = page.material
    if (page.source !== file || page.pages !== undefined || typeof text !== 'string' ||
        text.length > 6000 || createHash('sha256').update(text).digest('hex') !== digest ||
        /[\u2028\u2029]|\r(?!\n)/.test(text) || Object.hasOwn(page, 'currentFunction') ||
        Object.hasOwn(page, 'fileProgress') || Object.hasOwn(page, 'assertionReview')) return
    const lines = text.split(/\r?\n/)
    if (lines.filter(line => line.trim()).length < 3 ||
        lines.filter(line => /^[ \t]*return\b/.test(line)).length !== 1) return
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
    if ((ast as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) return
    const found: ts.ReturnStatement[] = []
    function visit(node: ts.Node): void {
      if (ts.isReturnStatement(node)) found.push(node)
      ts.forEachChild(node, visit)
    }
    visit(ast)
    if (found.length !== 1 || !found[0].expression) return
    const start = ast.getLineAndCharacterOfPosition(found[0].getStart(ast))
    const line = lines[start.line]
    if (start.line !== ast.getLineAndCharacterOfPosition(found[0].end).line ||
        !/^[ \t]*return[ \t]+\S/.test(line) || line.length > 4096 ||
        !/^[ \t]*$/.test(line.slice(0, start.character))) return
    const assertionReview = assertions && inlineAssertionDifference(found[0], file, assertions)
    if (assertions?.phase === 'after') {
      if (!assertionReview) return
      const checked = JSON.stringify({ ...page, assertionReview })
      if (Buffer.byteLength(checked) - Buffer.byteLength(output) > 400) return
      const { assertion, outputSlot, fromParameter, expectedValueMatchesParameter } = assertionReview
      return { output: checked, assertionMismatch: { assertion, outputSlot, fromParameter,
        ...(expectedValueMatchesParameter ? { expectedValueMatchesParameter } : {}) } }
    }
    const currentFunction = localFacts(found[0])
    const fileProgress = step && Number.isSafeInteger(step.verified) && Number.isSafeInteger(step.total) &&
      step.total >= 2 && step.total <= 8 && step.verified >= 0 && step.verified < step.total
        ? { current: step.verified + 1, total: step.total, verified: step.verified } : undefined
    if (assertionReview) {
      const checked = JSON.stringify({ ...page, fileProgress, currentFunction, assertionReview })
      if (Buffer.byteLength(checked) - Buffer.byteLength(output) <= 400) return { output: checked }
      // Names and the original expression are already in the authorized
      // source. Prefer the concrete counterexample and ordered progress.
      const compact = JSON.stringify({ ...page, fileProgress, assertionReview })
      if (Buffer.byteLength(compact) - Buffer.byteLength(output) <= 400) return { output: compact }
    }
    const argumentSources = directArgumentSources(found[0].expression)
    if (argumentSources) {
      const mapped = JSON.stringify({ ...page, fileProgress, currentFunction: {
        ...currentFunction, argumentSources, argumentScope: 'Original direct references only. Positions start at 1. Check intent.'
      } })
      if (Buffer.byteLength(mapped) - Buffer.byteLength(output) <= 400) return { output: mapped }
    }
    const enriched = currentFunction && JSON.stringify({ ...page, fileProgress, currentFunction })
    return { output: enriched && Buffer.byteLength(enriched) - Buffer.byteLength(output) <= 400 ? enriched : output }
  } catch { return }
}

export function hasUniqueReturnLine(file: string, output: string, digest: string): boolean {
  return !!returnLineReview(file, output, digest)
}

// Parse source as data. The full-file diff must consist only of replacing one
// return expression. A string, template literal or comment can mimic a return
// line, so a line-shaped replacement alone is insufficient.
function expressionRange(file: string, content: string, offset: number) {
  const ast = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true)
  if ((ast as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length) return
  function locate(node: ts.Node): ts.Expression | undefined {
    if (offset < node.pos || offset >= node.end) return
    if (ts.isReturnStatement(node) && node.expression) {
      const start = node.expression.getStart(ast)
      const end = node.expression.end
      if (offset < start || offset >= end || /[\r\n\u2028\u2029]/.test(content.slice(node.getStart(ast), end))) return
      return node.expression
    }
    return ts.forEachChild(node, locate)
  }
  return locate(ast)
}

function changedExpression(file: string, original: string, updated: string) {
  if (original === updated) return false
  const before = original.split('\n'), after = updated.split('\n')
  if (before.length !== after.length) return false
  let position = 0, originalOffset = -1, updatedOffset = -1
  for (let i = 0; i < before.length; i++) {
    if (before[i] !== after[i]) {
      if (originalOffset !== -1) return false
      const prefix = /^[ \t]*return[ \t]+/
      const a = prefix.exec(before[i]), b = prefix.exec(after[i])
      if (!a || !b || a[0] !== b[0]) return false
      originalOffset = position + a[0].length
      updatedOffset = position + b[0].length
    }
    position += before[i].length + 1
  }
  const left = expressionRange(file, original, originalOffset)
  const right = expressionRange(file, updated, updatedOffset)
  return !!left && !!right && original.slice(0, left.getStart()) === updated.slice(0, right.getStart()) &&
    original.slice(left.end) === updated.slice(right.end) && { before: left, after: right }
}

export function onlyReturnExpressionChanged(file: string, original: string, updated: string): boolean {
  return !!changedExpression(file, original, updated)
}

/** Resolve value references in just the edited expression. Only the verified
 * source is available to the compiler, with no library, imports or file I/O.
 * A nested callback can bind its own locals and capture the input parameters. */
function expressionProblem(expression: ts.Expression, parametersOnly: boolean): ReturnReview | undefined {
  const source = expression.getSourceFile()
  const owner = ts.findAncestor(expression.parent, ts.isFunctionLike)
  if (parametersOnly && (!owner || !ts.isFunctionLike(owner))) return { kind: 'scope', position: 1 }
  const parameters = owner && ts.isFunctionLike(owner) ? owner.parameters : []
  const file = source.fileName
  const host: ts.CompilerHost = {
    getSourceFile: name => name === file ? source : undefined, fileExists: name => name === file,
    readFile: name => name === file ? source.text : undefined, writeFile: () => { throw Error('No emit') },
    getDefaultLibFileName: () => '', getCurrentDirectory: () => '', getDirectories: () => [],
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n'
  }
  const program = ts.createProgram([file], {
    noEmit: true, noLib: true, noResolve: true, types: [], allowJs: true, checkJs: true
  }, host)
  // A TypeScript assertion can parse in a .js file but still be illegal there.
  // Do not fail a repair because of diagnostics elsewhere in the same file.
  if (program.getSyntacticDiagnostics(source).some(d => d.start !== undefined &&
      d.start >= expression.getStart() && d.start < expression.end)) return { kind: 'syntax' }
  function invalidMix(node: ts.Node): boolean {
    return ts.isBinaryExpression(node) && mixedNullishOperators(node) || !!ts.forEachChild(node, invalidMix)
  }
  if (invalidMix(expression)) return { kind: 'syntax' }
  const issue = returnSyntaxIssue(expression)
  if (issue) return { kind: 'syntax', issue }
  if (!parametersOnly) return
  const checker = program.getTypeChecker()
  function foreign(node: ts.Node): ts.Node | undefined {
    if (ts.isTypeNode(node)) return
    if (node.kind === ts.SyntaxKind.SuperKeyword || node.kind === ts.SyntaxKind.ImportKeyword || ts.isMetaProperty(node)) return node
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      // Nested arrows retain the receiver, ordinary functions and classes do not.
      const receiver = ts.findAncestor(node.parent, ancestor =>
        ts.isClassLike(ancestor) || (ts.isFunctionLike(ancestor) && !ts.isArrowFunction(ancestor)))
      return receiver === owner && parameters.some(p => ts.isIdentifier(p.name) && p.name.text === 'this') ? undefined : node
    }
    if (ts.isPrivateIdentifier(node)) {
      // Private names must exist in a lexically enclosing class even when
      // the receiver is untyped and symbol lookup has no member information.
      return ts.findAncestor(node.parent, parent => ts.isClassLike(parent) &&
        parent.members.some(m => m.name && ts.isPrivateIdentifier(m.name) && m.name.text === node.text)) ? undefined : node
    }
    if (!ts.isIdentifier(node)) return ts.forEachChild(node, foreign)
    const parent = node.parent
    if ((ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isBindingElement(parent) && parent.propertyName === node) ||
        (ts.isJsxAttribute(parent) && parent.name === node) ||
        ((ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent)) && /^[a-z]/.test(node.text))) return
    const binding = ts.isShorthandPropertyAssignment(parent) && parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node)
    const local = binding?.declarations?.some(decl =>
      (decl.pos >= expression.pos && decl.end <= expression.end) ||
      parameters.some(param => decl === param || (decl.pos >= param.name.pos && decl.end <= param.name.end)))
    return local ? undefined : node
  }
  const outside = foreign(expression)
  if (outside) return { kind: 'scope', position: outside.getStart() - expression.getStart() + 1 }
}

type ReturnReview =
  | { kind: 'valid'; line: number; sameSelection?: boolean; example?: SelectionExample; argumentMoves?: ArgumentMove[] }
  | { kind: 'syntax'; issue?: ReturnSyntaxIssue }
  | { kind: 'shape' | 'unverified' }
  | { kind: 'scope'; position: number }

const syntaxAdvice: Record<ReturnSyntaxIssue, [string, string]> = {
  target: ['可选链、运算结果或字面量不能作为赋值或自增自减的目标。', 'An optional chain, operation result or literal is not a valid write target.'],
  parameters: ['嵌套函数的形参不能重名。', 'This nested function cannot have duplicate parameter names.'],
  strict: ['带默认值、剩余参数或解构的函数体内不能声明严格模式。', 'A function with defaults, rest or destructuring cannot declare strict mode in its body.'],
  redeclaration: ['嵌套函数体中的局部声明与形参重名。', 'A local declaration in the nested function conflicts with a parameter.'],
  prototype: ['对象字面量中不能重复设置原型。', 'An object literal cannot have two prototype setters.']
}

/** No identifier, source text or model-supplied path is copied into the
 * rejection, which is also recorded in the local permission audit. */
export function returnReviewProblem(result: ReturnReview, zh: boolean, retry: boolean): string | undefined {
  switch (result.kind) {
    case 'valid': {
      if (!result.sameSelection || !retry) return
      const example = result.example && formatSelectionExample(result.example)
      return zh
        ? '本次未写入。静态核对未发现新旧表达式的返回选择有变化。' +
          (example ? '按形参顺序举例，两者均为 ' + example + '。' : '') + '请逐项检查空值、布尔值、零和空字符串，' +
          '按用户要求在同一文件重试一次。若确实需要保持行为不变，可保留原提案。未执行代码或测试。'
        : 'No write. Static comparison found the same value selection. ' +
          (example ? 'For example, in parameter order both give ' + example + '. ' : '') +
          'Check null, undefined, booleans, zero and empty text. ' +
          'Retry once on this file. Repeat the proposal if keeping that behavior is intentional. No code or tests ran.'
    }
    case 'unverified':
      return zh ? '无法核对当前版本的替换范围，未写入。请核对原文和文件版本。'
        : 'No write. The target could not be verified against the current file. Check the original lines and file version.'
    case 'syntax':
      if (!retry) return zh ? '新表达式仍有语法问题，未写入，本轮停止。' : 'Syntax is still invalid. Stopped without writing.'
      if (result.issue) return zh
        ? '未写入。新表达式有语法问题。' + syntaxAdvice[result.issue][0] + '请在同一文件重试一次。'
        : 'No write. Invalid syntax. ' + syntaxAdvice[result.issue][1] + ' Retry once on this file.'
      return zh ? '未写入。新表达式不符合当前文件的语法。请核对文件语言，混合空值和逻辑运算时加括号，在同一文件重试一次。'
        : 'No write. Check the file language and expression syntax. Parenthesize any mix of ?? with && or ||. Retry once on this file.'
    case 'scope':
      if (!retry) return zh ? '第二次修改仍超出当前函数形参范围，未写入，本轮停止。'
        : 'The second edit still references an external value. Stopped without writing.'
      return zh ? '未写入。新表达式第 ' + result.position + ' 个位置（从 1 开始按 UTF-16 计）引用了当前函数形参之外的值。' +
        '请对照刚读到的函数签名，去掉依赖外部变量的整段计算，按当前函数的职责在同一文件重试一次。'
        : 'No write. Position ' + result.position + ' (1-based UTF-16) in the new expression refers to an external value. ' +
          'Check the current signature, remove calculations that rely on other inputs and retry once on this file.'
    case 'shape':
      if (!retry) return zh ? '第二次修改仍超出单行 return 表达式范围，未写入，本轮停止。'
        : 'The second edit still exceeds the single return expression. Stopped without writing.'
      return zh ? '未写入。用户限定只改一行 return 表达式。请在同一文件重试一次，只提供一对 old_str 和 new_str，保留缩进、return 和行尾。'
        : 'No write. Change only one return expression. Retry once on this file with one old_str and new_str pair. Keep indentation, return and line endings.'
  }
}

/** Use the normal read-digest guarded planner. An invalid proposal never
 * prepares a write, creates a backup, or exposes file details in feedback. */
export async function inspectSingleReturn(
  cwd: string, input: Record<string, unknown>, readDigest?: string, uniqueLine = false,
  parametersOnly = false, repair = false
): Promise<ReturnReview> {
  if (!readDigest || typeof input.file_path !== 'string') return { kind: 'unverified' }
  try {
    // Generic replacement parsing drops unknown keys. This narrower tool
    // offers exactly one pair, never a second target or replacement mode.
    if (!Array.isArray(input.replacements) || input.replacements.length !== 1) return { kind: 'shape' }
    const pair = input.replacements[0]
    if (!pair || typeof pair !== 'object' || Array.isArray(pair) ||
        !Object.hasOwn(pair, 'old_str') || !Object.hasOwn(pair, 'new_str') ||
        Object.keys(pair).some(key => key !== 'old_str' && key !== 'new_str') ||
        'replace_all' in pair || 'preceding_line' in pair ||
        typeof pair.old_str !== 'string' || typeof pair.new_str !== 'string') return { kind: 'shape' }
    const replacements = searchReplacementArgs(input.replacements)
    // Reject expansion before the generic matcher asks for more context.
    // Context lines may be present on both sides of a legitimate proposal.
    const lineBreaks = (text: string) => text.match(/\r\n|[\n\r\u2028\u2029]/g)?.length ?? 0
    if (lineBreaks(replacements[0].old_str) !== lineBreaks(replacements[0].new_str)) return { kind: 'shape' }
    // Two-line fragments and trailing line breaks cannot be anchored as a
    // single line and also lack the planner's three lines of context.
    if (uniqueLine && lineBreaks(replacements[0].old_str) === 1) return { kind: 'shape' }
    const plan = await planSearchReplace(cwd, { file_path: input.file_path, replacements, readDigest })
    // In a multi-function file even one near match may be a sibling. A
    // single line may use the normal exact anchor, or the model may include
    // identical context on both sides to disambiguate repeated return lines.
    if (!plan.ok || plan.replacements.length !== 1 || plan.replacements[0].matches !== 1 ||
        plan.replacements[0].matchType !== 'exact') return { kind: 'unverified' }
    const change = changedExpression(plan.relativePath.replaceAll('\\', '/'), plan.originalContent, plan.nextContent)
    if (!change) return { kind: 'shape' }
    const line = change.after.getSourceFile().getLineAndCharacterOfPosition(change.after.getStart()).line + 1
    // uniqueLine controls the optional read hint, not the user's restriction.
    // A paged or multi-function file still has one digest-bound edited node.
    const problem = expressionProblem(change.after, parametersOnly)
    if (problem) return problem
    if (parametersOnly && repair) {
      const selection = reviewReturnSelection(change.before, change.after)
      if (selection) return { kind: 'valid', line, sameSelection: true, ...selection }
    }
    const argumentMoves = reviewReturnArguments(change.before, change.after)
    return argumentMoves ? { kind: 'valid', line, argumentMoves } : { kind: 'valid', line }
  } catch { return { kind: 'unverified' } }
}

/** Compatibility for callers that only need a verdict, without diagnostics. */
export async function reviewSingleReturn(
  cwd: string, input: Record<string, unknown>, readDigest?: string, uniqueLine = false, parametersOnly = false
): Promise<ReturnReview['kind']> {
  return (await inspectSingleReturn(cwd, input, readDigest, uniqueLine, parametersOnly)).kind
}
