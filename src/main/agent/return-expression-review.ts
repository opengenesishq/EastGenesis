import ts from 'typescript'
import { createHash } from 'node:crypto'
import { planSearchReplace, searchReplacementArgs } from './tools/search-replace'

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
  // initializer) can overwrite its value. Keep just the signature in doubt.
  const block = statement.parent
  if (!ts.isBlock(block) || block.parent !== owner || block.statements.length !== 1 ||
      block.statements[0] !== statement || owner.parameters.some(p => p.initializer || p.dotDotDotToken)) {
    return { parameters }
  }
  let node = statement.expression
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
  step?: { verified: number; total: number }): { output: string } | undefined {
  try {
    const page = JSON.parse(output)
    const text = page.material
    if (page.source !== file || page.pages !== undefined || typeof text !== 'string' ||
        text.length > 6000 || createHash('sha256').update(text).digest('hex') !== digest ||
        /[\u2028\u2029]|\r(?!\n)/.test(text) || Object.hasOwn(page, 'currentFunction') ||
        Object.hasOwn(page, 'fileProgress')) return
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
    const currentFunction = localFacts(found[0])
    const fileProgress = step && Number.isSafeInteger(step.verified) && Number.isSafeInteger(step.total) &&
      step.total >= 2 && step.total <= 8 && step.verified >= 0 && step.verified < step.total
        ? { current: step.verified + 1, total: step.total, verified: step.verified } : undefined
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

function changedExpression(file: string, original: string, updated: string): ts.Expression | false {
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
    original.slice(left.end) === updated.slice(right.end) && right
}

export function onlyReturnExpressionChanged(file: string, original: string, updated: string): boolean {
  return !!changedExpression(file, original, updated)
}

/** Resolve value references in just the edited expression. Only the verified
 * source is available to the compiler, with no library, imports or file I/O.
 * A nested callback can bind its own locals and capture the input parameters. */
function usesForeignInput(expression: ts.Expression): boolean {
  const source = expression.getSourceFile()
  const owner = ts.findAncestor(expression.parent, ts.isFunctionLike)
  if (!owner || !ts.isFunctionLike(owner)) return true
  const parameters = owner.parameters
  const file = source.fileName
  const host: ts.CompilerHost = {
    getSourceFile: name => name === file ? source : undefined, fileExists: name => name === file,
    readFile: name => name === file ? source.text : undefined, writeFile: () => { throw Error('No emit') },
    getDefaultLibFileName: () => '', getCurrentDirectory: () => '', getDirectories: () => [],
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n'
  }
  const checker = ts.createProgram([file], {
    noEmit: true, noLib: true, noResolve: true, types: [], allowJs: true, checkJs: true
  }, host).getTypeChecker()
  function foreign(node: ts.Node): boolean | undefined {
    if (ts.isTypeNode(node)) return
    if (node.kind === ts.SyntaxKind.SuperKeyword) return true
    if (node.kind === ts.SyntaxKind.ThisKeyword)
      return !parameters.some(p => ts.isIdentifier(p.name) && p.name.text === 'this')
    if (ts.isPrivateIdentifier(node)) {
      // Private names must exist in a lexically enclosing class even when
      // the receiver is untyped and symbol lookup has no member information.
      return !ts.findAncestor(node.parent, parent => ts.isClassLike(parent) &&
        parent.members.some(m => m.name && ts.isPrivateIdentifier(m.name) && m.name.text === node.text))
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
    return !binding?.declarations?.some(decl =>
      (decl.pos >= expression.pos && decl.end <= expression.end) ||
      parameters.some(param => decl === param || (decl.pos >= param.name.pos && decl.end <= param.name.end)))
  }
  return !!foreign(expression)
}

/** Use the normal read-digest guarded planner. An invalid proposal never
 * prepares a write, creates a backup, or exposes file details in feedback. */
export async function reviewSingleReturn(
  cwd: string, input: Record<string, unknown>, readDigest?: string, uniqueLine = false, parametersOnly = false
): Promise<'valid' | 'shape' | 'scope' | 'unverified'> {
  if (!readDigest || typeof input.file_path !== 'string') return 'unverified'
  try {
    const replacements = searchReplacementArgs(input.replacements)
    if (replacements.length !== 1 || replacements[0].replace_all) return 'shape'
    // Reject expansion before the generic matcher asks for more context.
    // Context lines may be present on both sides of a legitimate proposal.
    const lineBreaks = (text: string) => text.match(/\r\n|[\n\r\u2028\u2029]/g)?.length ?? 0
    if (lineBreaks(replacements[0].old_str) !== lineBreaks(replacements[0].new_str)) return 'shape'
    // Two-line fragments and trailing line breaks cannot be anchored as a
    // single line and also lack the planner's three lines of context.
    if (uniqueLine && lineBreaks(replacements[0].old_str) === 1) return 'shape'
    const plan = await planSearchReplace(cwd, { file_path: input.file_path, replacements, readDigest })
    if (!plan.ok) return 'unverified'
    const expression = changedExpression(plan.relativePath.replaceAll('\\', '/'), plan.originalContent, plan.nextContent)
    if (!expression) return 'shape'
    if (parametersOnly && uniqueLine && usesForeignInput(expression)) return 'scope'
    return 'valid'
  } catch { return 'unverified' }
}
