import ts from 'typescript'

// TypeScript accepts some ECMAScript early errors in its recovery tree.
// Check only unambiguous JavaScript syntax in the proposed expression. Do
// not run the user's code, infer runtime types, or reject TS/JSX dialects.
export type ReturnSyntaxIssue = 'target' | 'parameters' | 'strict' | 'redeclaration' | 'prototype'
const K = ts.SyntaxKind

function invalidTarget(target: ts.Expression): boolean {
  while (ts.isParenthesizedExpression(target)) target = target.expression
  // An optional chain cannot receive a write. A fresh member access on
  // (obj?.part) can, and object/array literals can be assignment patterns.
  return ts.isOptionalChain(target) || ts.isBinaryExpression(target) ||
    ts.isConditionalExpression(target) || ts.isLiteralExpression(target)
}

function bindingNames(binding: ts.BindingName, visit: (name: string) => boolean): boolean {
  if (ts.isIdentifier(binding)) return visit(binding.text)
  return binding.elements.some(element => ts.isBindingElement(element) && bindingNames(element.name, visit))
}

function strictDirective(body: ts.Block | ts.SourceFile): boolean {
  for (const statement of body.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    // Escaped strings with the same decoded value are not strict directives.
    const raw = statement.expression.getText()
    if (raw === '"use strict"' || raw === "'use strict'") return true
  }
  return false
}

function inheritedStrict(fn: ts.FunctionLikeDeclaration): boolean {
  return !!ts.findAncestor(fn.parent, node => {
    if (ts.isClassLike(node)) return true
    if (ts.isBlock(node) && ts.isFunctionLike(node.parent)) return strictDirective(node)
    if (!ts.isSourceFile(node)) return false
    return /\.mjs$/i.test(node.fileName) || strictDirective(node) || node.statements.some(s =>
      ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s) ||
      ts.canHaveModifiers(s) && !!ts.getModifiers(s)?.some(m => m.kind === K.ExportKeyword))
  })
}

function parameterIssue(fn: ts.FunctionLikeDeclaration): ReturnSyntaxIssue | undefined {
  if (!fn.body || !fn.parameters.length) return
  // Duplicate plain parameters in an ordinary, non-strict function can
  // be valid. Arrows, methods and non-simple parameter lists are stricter.
  const complex = fn.parameters.some(p => p.initializer || p.dotDotDotToken || !ts.isIdentifier(p.name))
  const strict = ts.isBlock(fn.body) && strictDirective(fn.body)
  if (strict && complex) return 'strict'
  const unique = ts.isArrowFunction(fn) || ts.isMethodDeclaration(fn) || complex || strict
  const names = new Set<string>()
  for (const parameter of fn.parameters) {
    if (bindingNames(parameter.name, name => {
      if (names.has(name) && (unique || inheritedStrict(fn))) return true
      names.add(name)
      return false
    })) return 'parameters'
  }
  if (!ts.isBlock(fn.body)) return
  for (const statement of fn.body.statements) {
    // A var with a parameter's name and a nested block's let are both legal.
    if (ts.isClassDeclaration(statement) && statement.name && names.has(statement.name.text)) return 'redeclaration'
    if (ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.BlockScoped &&
        statement.declarationList.declarations.some(d => bindingNames(d.name, name => names.has(name)))) return 'redeclaration'
  }
}

function possiblePattern(node: ts.ObjectLiteralExpression): boolean {
  // Destructuring assignments can repeat even a __proto__ key. Conservatively
  // omit this check anywhere under a potential pattern.
  return !!ts.findAncestor(node, parent =>
    (ts.isBinaryExpression(parent) && parent.operatorToken.kind === K.EqualsToken && parent.left.end >= node.end) ||
    ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer.end >= node.end))
}

export function returnSyntaxIssue(expression: ts.Expression): ReturnSyntaxIssue | undefined {
  if (!/\.[cm]?js$/i.test(expression.getSourceFile().fileName)) return
  function visit(node: ts.Node): ReturnSyntaxIssue | undefined {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= K.FirstAssignment &&
        node.operatorToken.kind <= K.LastAssignment && invalidTarget(node.left)) return 'target'
    if ((ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
        (node.operator === K.PlusPlusToken || node.operator === K.MinusMinusToken) &&
        invalidTarget(node.operand)) return 'target'
    if (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isConstructorDeclaration(node)) {
      const issue = parameterIssue(node)
      if (issue) return issue
    }
    if (ts.isObjectLiteralExpression(node)) {
      let seen = false
      for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) ||
            !(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ||
            property.name.text !== '__proto__') continue
        if (seen && !possiblePattern(node)) return 'prototype'
        seen = true
      }
    }
    return ts.forEachChild(node, visit)
  }
  return visit(expression)
}
