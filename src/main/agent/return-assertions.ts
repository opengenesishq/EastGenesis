import ts from 'typescript'
import { selectedParameter } from './return-selector-review'

export type InlineAssertions = { block: string; files: readonly string[]; phase: 'before' | 'after' }
type Ref = { path: string; exported: string }
type Layout<T> = { kind: 'item' | 'array' | 'object'; values: Map<string, T> }
type Literal = number | string | boolean | null
type Sample = { args: Literal[]; expected: Layout<Literal>; ordinal: number }
type Source = number | ((args: readonly Literal[]) => number)
type LayoutReader<T> = (expr: ts.Expression) => T | undefined

// This is a counterexample only. Nothing is imported, executed, persisted as
// test evidence, or treated as a request to access a path.
const reservedBindings = new Set(['await', 'yield', 'let', 'static',
  'implements', 'interface', 'package', 'private', 'protected', 'public'])

function identifier(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) && /^[A-Za-z_$][\w$]{0,47}$/.test(node.text) &&
      !['__proto__', 'arguments', 'eval', 'this'].includes(node.text) && node.text === node.getText()) return node.text
}

// Strict-mode binding restrictions do not apply to ordinary record keys.
function binding(node: ts.Node): string | undefined {
  const name = identifier(node)
  return name && !reservedBindings.has(name) ? name : undefined
}

function unwrap(expr: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression
  return expr
}

function integer(input: ts.Expression): number | undefined {
  const expr = unwrap(input)
  const negated = ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.MinusToken
  const literal = negated ? expr.operand : expr
  if (!ts.isNumericLiteral(literal) || !/^(?:0|[1-9]\d{0,5})$/.test(literal.getText())) return
  return (negated ? -1 : 1) * Number(literal.text)
}

function primitive(input: ts.Expression): Literal | undefined {
  const expr = unwrap(input)
  if (expr.kind === ts.SyntaxKind.TrueKeyword) return true
  if (expr.kind === ts.SyntaxKind.FalseKeyword) return false
  if (expr.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isStringLiteral(expr) && expr.text.length <= 128 && !expr.getText().includes('\\')) return expr.text
  return integer(expr)
}

// Do not treat arbitrary TS type names or JS annotations as evidence.
function accepts(type: ts.TypeNode | undefined, value: Literal): boolean {
  if (!type) return true
  const options = ts.isUnionTypeNode(type) ? type.types : [type]
  if (options.length > 5) return false
  let matched = false
  for (const option of options) {
    const kind = option.kind === ts.SyntaxKind.NumberKeyword ? 'number'
      : option.kind === ts.SyntaxKind.BooleanKeyword ? 'boolean'
      : option.kind === ts.SyntaxKind.StringKeyword ? 'string'
      : option.kind === ts.SyntaxKind.UndefinedKeyword ? 'undefined'
      : ts.isLiteralTypeNode(option) && option.literal.kind === ts.SyntaxKind.NullKeyword ? 'null' : undefined
    if (!kind) return false
    if (kind === (value === null ? 'null' : typeof value)) matched = true
  }
  return matched
}

function layout<T>(input: ts.Expression, read: LayoutReader<T>): Layout<T> | undefined {
  const expr = unwrap(input)
  const values = new Map<string, T>()
  if (ts.isArrayLiteralExpression(expr)) {
    if (!expr.elements.length || expr.elements.length > 8) return
    for (const [i, item] of expr.elements.entries()) {
      const value = read(item)
      if (value === undefined) return
      values.set(String(i), value)
    }
    return { kind: 'array', values }
  }
  if (ts.isObjectLiteralExpression(expr)) {
    if (!expr.properties.length || expr.properties.length > 8) return
    for (const entry of expr.properties) {
      if (!ts.isPropertyAssignment(entry) && !ts.isShorthandPropertyAssignment(entry)) return
      if (ts.isShorthandPropertyAssignment(entry) && entry.objectAssignmentInitializer) return
      const key = ts.isStringLiteral(entry.name) ? entry.name.text : identifier(entry.name)
      if (!key || key === '__proto__' || !/^[A-Za-z_$][\w$]{0,47}$/.test(key) || values.has(key)) return
      const value = read(ts.isPropertyAssignment(entry) ? entry.initializer : entry.name)
      if (value === undefined) return
      values.set(key, value)
    }
    return { kind: 'object', values }
  }
  const single = read(expr)
  if (single !== undefined) return { kind: 'item', values: new Map([['0', single]]) }
}

function declaration(statement: ts.ReturnStatement) {
  if (!statement.expression || !ts.isBlock(statement.parent) || statement.parent.statements.length !== 1) return
  const owner = statement.parent.parent
  if (!ts.isFunctionDeclaration(owner) || !ts.isSourceFile(owner.parent) || owner.parent.statements.length !== 1 ||
      !owner.name || owner.asteriskToken || owner.typeParameters || owner.modifiers?.length !== 1 ||
      owner.modifiers[0].kind !== ts.SyntaxKind.ExportKeyword || !owner.parameters.length || owner.parameters.length > 8) return
  const exported = binding(owner.name)
  if (!exported || (owner.type && /\.m?js$/i.test(owner.parent.fileName))) return
  const parameters = new Map<string, number>()
  for (const p of owner.parameters) {
    const name = binding(p.name)
    if (!name || parameters.has(name) || p.initializer || p.questionToken || p.dotDotDotToken || p.modifiers ||
        p.type && /\.[cm]?jsx?$/i.test(owner.parent.fileName)) return
    parameters.set(name, parameters.size)
  }
  const expression = statement.expression
  const scalar = unwrap(expression)
  const actual = layout<Source>(scalar, expr => {
    const name = identifier(unwrap(expr))
    if (name) return parameters.get(name)
    if (expr === scalar) return selectedParameter(expression, [...parameters.keys()])
  })
  if (actual) return { exported, parameters: owner.parameters, actual }
}

function ordinaryCall(expr: ts.Expression): expr is ts.CallExpression {
  return ts.isCallExpression(expr) && !expr.typeArguments && !expr.questionDotToken && expr.arguments.length <= 8
}

function collect(input: InlineAssertions, file: string, fn: NonNullable<ReturnType<typeof declaration>>) {
  if (!input.block || input.block.length > 4096 || !input.files.includes(file)) return
  const ast = ts.createSourceFile('provided.js', input.block, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  if ((ast as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.length ||
      ast.statements.length > 25) return
  let checker: string | undefined
  const bindings = new Map<string, Ref>()
  const samples: Sample[] = []
  let ordinal = 0
  for (const item of ast.statements) {
    if (ts.isImportDeclaration(item)) {
      if (ordinal || item.attributes || !ts.isStringLiteral(item.moduleSpecifier) || item.modifiers) return
      const path = item.moduleSpecifier.text
      const clause = item.importClause
      if (!clause || clause.isTypeOnly) return
      if (path === 'node:assert/strict') {
        if (checker || !clause.name || clause.namedBindings) return
        checker = binding(clause.name)
        if (!checker || bindings.has(checker)) return
        continue
      }
      const names = clause.namedBindings
      if (clause.name || !names || !ts.isNamedImports(names) || names.elements.length !== 1 ||
          !path.startsWith('./') || !input.files.includes(path.slice(2))) return
      const entry = names.elements[0]
      const alias = binding(entry.name), exported = identifier(entry.propertyName ?? entry.name)
      if (entry.isTypeOnly || !alias || !exported || alias === checker || bindings.has(alias)) return
      bindings.set(alias, { path: path.slice(2), exported })
      continue
    }
    if (!checker || !ts.isExpressionStatement(item) || !ordinaryCall(item.expression) || ++ordinal > 16) return
    const { expression: method, arguments: args } = item.expression
    if (args.length !== 2 || !ts.isPropertyAccessExpression(method) || method.questionDotToken ||
        identifier(method.expression) !== checker || !ordinaryCall(args[0])) return
    const call = args[0]
    const subject = bindings.get(identifier(call.expression) ?? '')
    const read = identifier(method.name) === 'strictEqual' ? primitive : integer
    const expected = layout(args[1], read)
    if (!subject || !expected || identifier(method.name) !== (expected.kind === 'item' ? 'strictEqual' : 'deepStrictEqual')) return
    const values: Literal[] = []
    for (const argument of call.arguments) {
      const value = read(argument)
      if (value === undefined) return
      values.push(value)
    }
    if (subject.path !== file) continue
    if (subject.exported !== fn.exported || values.length !== fn.parameters.length ||
        values.some((value,i)=>!accepts(fn.parameters[i].type, value)) || expected.kind !== fn.actual.kind ||
        expected.values.size !== fn.actual.values.size || [...fn.actual.values.keys()].some(key=>!expected.values.has(key))) return
    for (const previous of samples) {
      if (previous.args.every((n,i)=>Object.is(n, values[i])) &&
          [...expected.values].some(([key,n])=>!Object.is(n,previous.expected.values.get(key)))) return
    }
    samples.push({args:values, expected, ordinal})
  }
  return samples
}

/** One concrete mismatch. Slots are positions in this return's source,
 * independent of object property order in the supplied assertion. */
export function inlineAssertionDifference(statement: ts.ReturnStatement, file: string, input: InlineAssertions) {
  try {
    if (!/\.m?[jt]s$/i.test(file)) return
    const fn = declaration(statement)
    if (!fn) return
    const samples = collect(input, file, fn)
    if (!samples) return
    for (const sample of samples) {
      let slot = 0
      for (const [key,source] of fn.actual.values) {
        const index = typeof source === 'number' ? source : source(sample.args)
        slot++
        const wanted = sample.expected.values.get(key)
        if (Object.is(sample.args[index], wanted)) continue
        const matches = sample.args.flatMap((n,i)=>Object.is(n,wanted) ? [i+1] : [])
        return { kind: 'mismatch', phase: input.phase, assertion: sample.ordinal, outputSlot: slot,
          fromParameter: index+1, ...(matches.length===1 ? { expectedValueMatchesParameter: matches[0] } : {}),
          basis: 'Static comparison only. 1-based positions. Not executed.' }
      }
    }
  } catch { return }
}
