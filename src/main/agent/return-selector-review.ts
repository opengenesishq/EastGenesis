import ts from 'typescript'

// A bounded, data-only check for a proposed fix that merely rewrites a
// selector. Unknown syntax is not evidence that the repair worked or failed.
// Keep this independent of execution, project configuration and test cases.
type Value = string | number | boolean | null | undefined | { truthy: boolean }
type Select = (args: readonly Value[], comparisons?: number) => Value
const truthy = (value: Value): boolean =>
  value !== null && typeof value === 'object' ? value.truthy : Boolean(value)
const K = ts.SyntaxKind

function primitiveLiteral(node: ts.Expression): boolean {
  return ts.isStringLiteral(node) || ts.isNumericLiteral(node) ||
    node.kind === K.TrueKeyword || node.kind === K.FalseKeyword || node.kind === K.NullKeyword
}

function plainParameters(expr: ts.Expression, allowLiteralDefaults: boolean): string[] | undefined {
  if (!/\.[cm]?[jt]sx?$/i.test(expr.getSourceFile().fileName)) return
  const statement = expr.parent
  if (!ts.isReturnStatement(statement)) return
  const block = statement.parent
  if (!ts.isBlock(block) || block.statements.length !== 1 || !ts.isFunctionLike(block.parent)) return
  const owner = block.parent
  if (!ts.isFunctionDeclaration(owner) && !ts.isFunctionExpression(owner) && !ts.isArrowFunction(owner) &&
      !ts.isMethodDeclaration(owner)) return
  if (owner.body !== block || owner.asteriskToken || owner.modifiers?.some(m => m.kind === K.AsyncKeyword) ||
      !owner.parameters.length || owner.parameters.length > 3) return
  const names: string[] = []
  for (const param of owner.parameters) {
    // In the same JS function a primitive default cannot mutate any other
    // binding. All possible post-default values are covered, even undefined.
    if (param.initializer && (!allowLiteralDefaults || !primitiveLiteral(param.initializer))) return
    if (param.dotDotDotToken || param.modifiers || !ts.isIdentifier(param.name) ||
        param.name.getText() !== param.name.text || !/^[A-Za-z_$][\w$]{0,39}$/.test(param.name.text) ||
        param.name.text === 'this' || names.includes(param.name.text)) return
    names.push(param.name.text)
  }
  return names
}

function logical(kind: ts.SyntaxKind): boolean {
  return kind === K.BarBarToken || kind === K.AmpersandAmpersandToken || kind === K.QuestionQuestionToken
}

/** Some ECMAScript grammar errors are deferred by the TypeScript parser. */
export function mixedNullishOperators(node: ts.BinaryExpression): boolean {
  const op = node.operatorToken.kind
  return logical(op) && [node.left, node.right].some(side =>
    ts.isBinaryExpression(side) && logical(side.operatorToken.kind) &&
    (op === K.QuestionQuestionToken) !== (side.operatorToken.kind === K.QuestionQuestionToken))
}

function selector(expr: ts.Expression, names: string[], values: Set<Value>, pairs?: Map<string, number>): Select | undefined {
  if (expr.getWidth() > 512) return
  let count = 0
  function visit(node: ts.Expression, depth: number): Select | undefined {
    if (++count > 64 || depth > 16) return
    const child = (part: ts.Expression) => visit(part, depth + 1)
    if (ts.isParenthesizedExpression(node)) return child(node.expression)
    if (ts.isIdentifier(node)) {
      const index = names.indexOf(node.text)
      if (index >= 0 && node.text === node.getText()) return args => args[index]
      return
    }
    if (node.kind === K.TrueKeyword) return () => true
    if (node.kind === K.FalseKeyword) return () => false
    if (node.kind === K.NullKeyword) return () => null
    if (ts.isStringLiteral(node) || ts.isNumericLiteral(node)) {
      if (ts.isNumericLiteral(node) && !/^(?:0|[1-9][0-9]{0,5})$/.test(node.getText())) return
      const literal = ts.isStringLiteral(node) ? node.text : Number(node.text)
      values.add(literal)
      return () => literal
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === K.ExclamationToken) {
      const operand = child(node.operand)
      return operand && ((args, comparisons) => !truthy(operand(args, comparisons)))
    }
    if (ts.isConditionalExpression(node)) {
      const test = child(node.condition), yes = child(node.whenTrue), no = child(node.whenFalse)
      return test && yes && no && ((args, comparisons) =>
        truthy(test(args, comparisons)) ? yes(args, comparisons) : no(args, comparisons))
    }
    if (!ts.isBinaryExpression(node)) return
    const op = node.operatorToken.kind
    if (logical(op)) {
      if (mixedNullishOperators(node)) return
    } else {
      if (op !== K.EqualsEqualsEqualsToken && op !== K.ExclamationEqualsEqualsToken) return
      if (pairs && ts.isIdentifier(node.left) && ts.isIdentifier(node.right)) {
        const left = child(node.left), right = child(node.right)
        if (!left || !right) return
        const a = names.indexOf(node.left.text), b = names.indexOf(node.right.text)
        const key = Math.min(a, b) + ',' + Math.max(a, b)
        // Every pair can be either equal or unequal, independently of all
        // other values. This includes NaN !== itself and +0 === -0. Never
        // substitute one operand for the other when returning the result.
        const bit = pairs.get(key) ?? (1 << pairs.size)
        pairs.set(key, bit)
        return (args, comparisons) => {
          const equal = comparisons === undefined ? args[a] === args[b] : !!(comparisons & bit)
          return op === K.EqualsEqualsEqualsToken ? equal : !equal
        }
      }
      if (!primitiveLiteral(node.left) && !primitiveLiteral(node.right)) return
    }
    const left = child(node.left), right = child(node.right)
    if (!left || !right) return
    return (args, comparisons) => {
      const value = left(args, comparisons)
      switch (op) {
        case K.AmpersandAmpersandToken: return truthy(value) ? right(args, comparisons) : value
        case K.BarBarToken: return truthy(value) ? value : right(args, comparisons)
        case K.QuestionQuestionToken: return value ?? right(args, comparisons)
        case K.EqualsEqualsEqualsToken: return value === right(args, comparisons)
        case K.ExclamationEqualsEqualsToken: return value !== right(args, comparisons)
      }
    }
  }
  return visit(expr, 0)
}

type Source = (args: readonly (number | string | boolean | null)[]) => number

/** For an explicit sample, trace which parameter would be returned, even
 * when two arguments have the same value. Validate both branches with the
 * existing bounded, pure grammar. Never infer a source by value equality. */
export function selectedParameter(expr: ts.Expression, names: string[]): Source | undefined {
  const checked = (part: ts.Expression) => selector(part, names, new Set(), new Map())
  if (!checked(expr)) return
  function source(node: ts.Expression): Source | undefined {
    if (ts.isParenthesizedExpression(node)) return source(node.expression)
    if (ts.isIdentifier(node)) {
      const index = names.indexOf(node.text)
      if (index >= 0) return () => index
    }
    if (ts.isConditionalExpression(node)) {
      const test = checked(node.condition), yes = source(node.whenTrue), no = source(node.whenFalse)
      if (test && yes && no) return args => truthy(test(args)) ? yes(args) : no(args)
    }
    if (!ts.isBinaryExpression(node) || !logical(node.operatorToken.kind)) return
    const left = source(node.left), right = source(node.right)
    if (!left || !right) return
    return args => {
      const index = left(args), value = args[index]
      const fallback = node.operatorToken.kind === K.QuestionQuestionToken ? value === null || value === undefined
        : node.operatorToken.kind === K.BarBarToken ? !value : Boolean(value)
      return fallback ? right(args) : index
    }
  }
  return source(expr)
}

/** Only pure selections over unmixed, immutable inputs qualify. Branches can
 * observe truthiness, nullishness, strict equality to a known literal or
 * a shared comparison bit for a pair of input variables.
 * Other values need one distinct representative per parameter and truth
 * class. Keep negative zero distinct at the output. Never evaluate code. */
function compareSelection(before: ts.Expression, after: ts.Expression, sameJsFunction: boolean) {
  if (before.getSourceFile().fileName !== after.getSourceFile().fileName) return
  const names = plainParameters(before, sameJsFunction), updated = plainParameters(after, sameJsFunction)
  if (!names || !updated || names.length !== updated.length || names.some((name, i) => name !== updated[i])) return
  const values = new Set<Value>([false, true, null, undefined, 0, ''])
  const pairs = sameJsFunction ? new Map<string, number>() : undefined
  const left = selector(before, names, values, pairs), right = selector(after, names, values, pairs)
  const combinations = 2 ** (pairs?.size ?? 0)
  if (!left || !right || (values.size + 3) ** names.length * combinations > 4096) return
  const partitions = names.map(() => [...values, -0, { truthy: false }, { truthy: true }])
  const args: Value[] = []
  const compare = (index: number): boolean => {
    if (index === partitions.length) {
      for (let i = 0; i < combinations; i++) {
        if (!Object.is(left(args, i), right(args, i))) return false
      }
      return true
    }
    for (const value of partitions[index]) {
      args[index] = value
      if (!compare(index + 1)) return false
    }
    return true
  }
  if (compare(0)) return { left, right, arity: names.length }
}

/** The standalone comparison has no guarantee of an identical enclosing function. */
export function sameReturnSelection(before: ts.Expression, after: ts.Expression): boolean {
  return !!compareSelection(before, after, false)
}

// No proposal bytes in the diagnostic. Only display a fixed set of concrete
// inputs and outputs, after checking the full partition. None of these
// arguments trigger defaults. Use real strict comparison for this example.
const edges = [false, 0, '', null, true, 1] as const
type Edge = typeof edges[number]
const edge = (v: unknown): v is Edge => edges.some(e => Object.is(v, e))
export type SelectionExample = { args: Edge[]; output: Edge }

export function formatSelectionExample(example: SelectionExample): string | undefined {
  if (!edge(example.output) || example.args.length < 1 || example.args.length > 3 || !example.args.every(edge)) return
  return '(' + example.args.map(v => JSON.stringify(v)).join(', ') + ') → ' + JSON.stringify(example.output)
}

/** The edited return is in the very same function. Only ordinary JavaScript
 * gets the extended comparison. The example illustrates an established
 * result, never establishes it or asserts what the user wanted. */
export function reviewReturnSelection(before: ts.Expression, after: ts.Expression): { example?: SelectionExample } | undefined {
  const a = before.getSourceFile(), b = after.getSourceFile()
  if (a.fileName !== b.fileName || a.text.slice(0, before.getStart()) !== b.text.slice(0, after.getStart()) ||
      a.text.slice(before.end) !== b.text.slice(after.end)) return
  const js = /\.[cm]?js$/i.test(a.fileName)
  const proof = compareSelection(before, after, js)
  if (!proof) return
  if (js) {
    for (const value of edges) {
      const args = Array.from({ length: proof.arity }, (_, j) => j === 0 ? value : true)
      const output = proof.left(args)
      if (edge(output) && Object.is(output, proof.right(args))) return { example: { args, output } }
    }
  }
  return {}
}
