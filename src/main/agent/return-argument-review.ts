import ts from 'typescript'
import {
  MAX_ARGUMENT_DEPTH, MAX_ARGUMENT_POSITIONS, checkedArgumentMoves, type ArgumentMove
} from '../../shared/argument-moves'

// Compare spellings of parameter references inside the same direct call.
// No inference about runtime values, getters, overloads, units or intent.
function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node)) node = node.expression
  return node
}

function name(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) && node.text.length <= 96 && node.getText() === node.text) return node.text
}

function literal(node: ts.Expression): boolean {
  return ts.isNumericLiteral(node) || ts.isStringLiteral(node) || node.kind === ts.SyntaxKind.NullKeyword ||
    node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword
}

type Binding = { parameter: number; bindingFields?: number[] }
type Bindings = Map<string, Binding>
type DirectSource = Binding & { argument: number; literalFields?: number[]; member?: true }

/** Only a single return directly in the function body. This excludes locals,
 * shadowing blocks, catch bindings and intervening assignments. */
function parameters(expression: ts.Expression): Bindings | undefined {
  const statement = expression.parent
  if (!ts.isReturnStatement(statement) || !ts.isBlock(statement.parent)) return
  const block = statement.parent
  const owner = block.parent
  if (!ts.isFunctionLike(owner) || block.statements.length !== 1 ||
      owner.parameters.length > MAX_ARGUMENT_POSITIONS) return
  const names: Bindings = new Map()
  function bind(binding: ts.BindingName, parameter: number, fields: number[]): boolean {
    if (fields.length >= MAX_ARGUMENT_DEPTH) return false
    if (ts.isObjectBindingPattern(binding)) {
      return binding.elements.length <= MAX_ARGUMENT_POSITIONS && binding.elements.every((item, i) =>
        !item.dotDotDotToken && (!item.propertyName || !!name(item.propertyName)) &&
        (!item.initializer || literal(item.initializer)) && bind(item.name, parameter, [...fields, i + 1]))
    }
    const id = name(binding)
    if (!id || id === 'this' || names.has(id) || names.size >= MAX_ARGUMENT_POSITIONS) return false
    names.set(id, fields.length ? { parameter, bindingFields: fields } : { parameter })
    return true
  }
  return owner.parameters.every((p, i) => !p.dotDotDotToken && (!p.initializer || literal(p.initializer)) &&
    bind(p.name, i + 1, [])) ? names : undefined
}

function reference(node: ts.Expression, names?: Bindings): string | undefined {
  const path: string[] = []
  node = unwrap(node)
  while (ts.isPropertyAccessExpression(node)) {
    const key = name(node.name)
    if (node.questionDotToken || !key || path.length >= MAX_ARGUMENT_DEPTH) return
    path.unshift(key)
    node = unwrap(node.expression)
  }
  const root = name(node)
  if (root && (!names || names.has(root))) return [root, ...path].join('.')
}

function fields(node: ts.ObjectLiteralExpression): Map<string, ts.Expression> | undefined {
  if (!node.properties.length || node.properties.length > MAX_ARGUMENT_POSITIONS) return
  const items = new Map<string, ts.Expression>()
  for (const property of node.properties) {
    if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return
    const key = name(property.name)
    if (!key || key === '__proto__' || items.has(key)) return
    if (ts.isShorthandPropertyAssignment(property) && property.objectAssignmentInitializer) return
    items.set(key, ts.isPropertyAssignment(property) ? property.initializer : property.name)
  }
  return items
}

// A literal or a simple fallback may be repaired alongside the copied inputs.
// Never treat the value of a conditional expression as a single source.
function independent(node: ts.Expression, names: Bindings): boolean {
  if (literal(node)) return true
  if (!ts.isBinaryExpression(node) || ![ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind)) return false
  return [node.left, node.right].every(item => literal(unwrap(item)) || !!reference(item, names))
}

type Slot = { position: number[]; before: string; after: string }

// A separate top-level scaling expression is opaque. We can still compare
// other arguments when only its numeric literal changes. Never infer type,
// coercion behavior, evaluation order or equivalence from this syntax.
function scale(node: ts.Expression, names: Bindings) {
  if (!ts.isBinaryExpression(node)) return
  const operator = node.operatorToken.kind
  if (operator !== ts.SyntaxKind.AsteriskToken && operator !== ts.SyntaxKind.SlashToken &&
      operator !== ts.SyntaxKind.MinusToken && operator !== ts.SyntaxKind.PercentToken) return
  const left = unwrap(node.left), right = unwrap(node.right)
  const first = ts.isNumericLiteral(left)
  const parameter = name(first ? right : left)
  if (parameter && names.has(parameter) && (first || ts.isNumericLiteral(right))) {
    return { operator, parameter, first }
  }
}

function slots(left: ts.CallExpression, right: ts.CallExpression, names: Bindings): Slot[] | undefined {
  const leaves: Slot[] = []
  let scaled: string | undefined
  let fallback = false
  let remaining = 64
  function pair(a: ts.Expression, b: ts.Expression, position: number[]): boolean {
    if (--remaining < 0 || position.length > MAX_ARGUMENT_DEPTH) return false
    a = unwrap(a)
    b = unwrap(b)
    if (ts.isObjectLiteralExpression(a) && ts.isObjectLiteralExpression(b)) {
      const before = fields(a), after = fields(b)
      if (!before || !after || before.size !== after.size) return false
      let ordinal = 0
      for (const [key, old] of before) {
        const updated = after.get(key)
        if (!updated || !pair(old, updated, [...position, ++ordinal])) return false
      }
      return true
    }
    const before = reference(a, names), after = reference(b, names)
    if (!before || !after) {
      if (independent(a, names) && independent(b, names)) {
        if (!literal(a) || !literal(b)) fallback = true
        return true
      }
      if (scaled || position.length !== 1) return false
      const x = scale(a, names), y = scale(b, names)
      if (!x || !y || x.operator !== y.operator || x.first !== y.first || x.parameter !== y.parameter) return false
      scaled = x.parameter
      return true
    }
    leaves.push({ position, before, after })
    return true
  }
  if (!left.arguments.every((item, i) => pair(item, right.arguments[i], [i + 1]))) return
  if (scaled && (fallback || leaves.some(row =>
    row.before.split('.')[0] === scaled || row.after.split('.')[0] === scaled))) return
  return leaves
}

/** Original read only. The two field paths count properties in distinct
 * patterns, never formal parameters. Member access says nothing about the
 * property's name, value or identity. No literals or user identifiers. */
export function directArgumentSources(expression?: ts.Expression): DirectSource[] | undefined {
  try {
    if (!expression || expression.end - expression.pos > 4096) return
    const call = unwrap(expression)
    if (!ts.isCallExpression(call) || call.questionDotToken || call.typeArguments ||
        !reference(call.expression) || call.arguments.length > MAX_ARGUMENT_POSITIONS) return
    const names = parameters(expression)
    if (!names) return
    const rows = slots(call, call, names)
    if (!rows || rows.length < 2 || rows.length > 4) return
    return rows.map(({ position: [argument, ...fields], before }) => {
      const [root, member] = before.split('.')
      return { argument, ...names.get(root)!, ...(fields.length ? { literalFields: fields } : {}),
        ...(member ? { member: true as const } : {}) }
    })
  } catch { return }
}

/** Called only after an exact, version-bound one-expression edit has passed
 * the ordinary checks. An unsupported shape must not affect its verdict. */
export function reviewReturnArguments(before: ts.Expression, after: ts.Expression): ArgumentMove[] | undefined {
  try {
    if (before.end - before.pos > 4096 || after.end - after.pos > 4096) return
    const left = unwrap(before), right = unwrap(after)
    if (!ts.isCallExpression(left) || !ts.isCallExpression(right) || left.questionDotToken || right.questionDotToken ||
        left.typeArguments || right.typeArguments || left.arguments.length !== right.arguments.length ||
        left.arguments.length > MAX_ARGUMENT_POSITIONS) return
    const callee = reference(left.expression)
    if (!callee || callee !== reference(right.expression)) return
    const names = parameters(before)
    if (!names) return
    const rows = slots(left, right, names)
    if (!rows) return
    const previous = new Map<string, number[] | undefined>()
    for (const { before, position } of rows) previous.set(before, previous.has(before) ? undefined : position)
    const moves = rows.flatMap(({ position, before, after }) => {
      const source = previous.get(after)
      return before !== after && source ? [{ target: position, source }] : []
    })
    return checkedArgumentMoves(moves)
  } catch { return }
}
