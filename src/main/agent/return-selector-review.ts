import ts from 'typescript'

// A bounded, data-only check for a proposed fix that merely rewrites a
// selector. Unknown syntax is not evidence that the repair worked or failed.
// Keep this independent of execution, project configuration and test cases.
type Value = string | number | boolean | null | undefined | { truthy: boolean }
type Select = (args: readonly Value[]) => Value
const truthy = (value: Value): boolean =>
  value !== null && typeof value === 'object' ? value.truthy : Boolean(value)
const K = ts.SyntaxKind

function plainParameters(expr: ts.Expression): string[] | undefined {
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
    if (param.initializer || param.dotDotDotToken || param.modifiers || !ts.isIdentifier(param.name) ||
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

function selector(expr: ts.Expression, names: string[], values: Set<Value>): Select | undefined {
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
      return operand && (args => !truthy(operand(args)))
    }
    if (ts.isConditionalExpression(node)) {
      const test = child(node.condition), yes = child(node.whenTrue), no = child(node.whenFalse)
      return test && yes && no && (args => truthy(test(args)) ? yes(args) : no(args))
    }
    if (!ts.isBinaryExpression(node)) return
    const op = node.operatorToken.kind
    if (logical(op)) {
      if (mixedNullishOperators(node)) return
    } else {
      if (op !== K.EqualsEqualsEqualsToken && op !== K.ExclamationEqualsEqualsToken) return
      // Input-input equality needs alias analysis. Only compare with literals.
      if (![node.left, node.right].some(side => ts.isStringLiteral(side) || ts.isNumericLiteral(side) ||
          side.kind === K.NullKeyword || side.kind === K.TrueKeyword || side.kind === K.FalseKeyword)) return
    }
    const left = child(node.left), right = child(node.right)
    if (!left || !right) return
    return args => {
      const value = left(args)
      switch (op) {
        case K.AmpersandAmpersandToken: return truthy(value) ? right(args) : value
        case K.BarBarToken: return truthy(value) ? value : right(args)
        case K.QuestionQuestionToken: return value ?? right(args)
        case K.EqualsEqualsEqualsToken: return value === right(args)
        case K.ExclamationEqualsEqualsToken: return value !== right(args)
      }
    }
  }
  return visit(expr, 0)
}

/** Only pure selections over unmixed, immutable inputs qualify. Branches can
 * observe truthiness, nullishness or strict equality to a known literal.
 * Other values need one distinct representative per parameter and truth
 * class. Keep negative zero distinct at the output. Never evaluate code. */
export function sameReturnSelection(before: ts.Expression, after: ts.Expression): boolean {
  const names = plainParameters(before), updated = plainParameters(after)
  if (!names || !updated || names.length !== updated.length || names.some((name, i) => name !== updated[i])) return false
  const values = new Set<Value>([false, true, null, undefined, 0, ''])
  const left = selector(before, names, values), right = selector(after, names, values)
  if (!left || !right || (values.size + 3) ** names.length > 4096) return false
  const partitions = names.map(() => [...values, -0, { truthy: false }, { truthy: true }])
  const args: Value[] = []
  const compare = (index: number): boolean => {
    if (index === partitions.length) return Object.is(left(args), right(args))
    for (const value of partitions[index]) {
      args[index] = value
      if (!compare(index + 1)) return false
    }
    return true
  }
  return compare(0)
}
