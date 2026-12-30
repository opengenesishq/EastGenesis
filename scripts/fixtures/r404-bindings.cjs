'use strict'

// The contract is independent of the spellings emitted into the two callers.
// This module has no imports, project lookup, file access or executable loader.
const families = ['source', 'unit', 'owner', 'direction', 'options', 'optional']
const variants = ['preserve', 'surface', 'migrated', 'copied', 'duplicate', 'intended']
const seeds = [
  { key: 'maple', names: ['origin', 'arrival', 'amount', 'reserve', 'deliver', 'alternate'] },
  { key: 'cedar', names: ['b', 'a', 'q', 'v', 'pack', 'flip'] },
]

function recipe(language, family, seed) {
  const typed = language === 'ts'
  const [x, y, value, fallback, emit, invert] = seed.names
  const own = family === 'owner'
  const optional = family === 'optional'
  const options = family === 'options'
  const unit = family === 'unit'
  const group = family === 'direction'
  const numeric = unit || group
  const leaf = options ? 'boolean' : numeric ? 'number' : 'string'
  const transport = optional ? 'string | undefined' : leaf
  const param = (name, type) => name + (typed ? ': ' + type : '')
  const quantity = [param(value, 'number | null | undefined'), param(fallback, 'number')]
  const type = own ? '{ user: { id: string } }' : leaf
  const inputs = unit ? [param(x, '{ ms: number, seconds: number }')]
    : group ? [param('{ outward: ' + x + ', inward: ' + y + ' }', '{ outward: number, inward: number }')]
    : optional ? [param(x, 'string')] : [param(x, type), param(y, type)]
  const params = [...inputs, ...quantity, ...(optional ? [param(y + (typed ? '?' : ''), 'string')] : [])]
  const references = unit ? [x + '.ms', x + '.seconds'] : own ? [x + '.user.id', y + '.user.id'] : [x, y]
  const paths = options ? [[1, 1, 1], [1, 1, 2]] : [[1], [2]]
  function render(roles, phase, mode) {
    const values = roles.map(index => references[index])
    const surface = mode === 'surface'
    const calc = value + (phase === 'before' ? ' || ' : ' ?? ') + fallback
    function field(i) {
      const key = references[i]
      return !surface && key === values[i] ? key : key + ': ' + values[i]
    }
    const args = options ? '{ policy: { ' + (surface ? [1, 0] : [0, 1]).map(field).join(', ') + ' } }'
      : values.map(v => surface ? '(' + v + ')' : v).join(', ')
    return 'return ' + (mode === 'migrated' ? invert : emit) + '(' + args + ', ' + calc + ');'
  }
  const header = typed
    ? "import { forward as " + emit + ', reverse as ' + invert + " } from '../wire';"
    : "const { forward: " + emit + ', reverse: ' + invert + " } = require('../wire');"
  function wrap(line) {
    return header + '\n' + (typed ? 'export ' : '') + 'function route(' + params.join(', ') + ') {\n  ' +
      line + '\n}\n' + (typed ? '' : 'module.exports = { route };\n')
  }
  function sink(name, order) {
    const keys = options ? [x, y].map(k => 'data.policy.' + k) : ['left', 'right']
    const pair = options ? [param('data', '{ policy: { ' + x + ': boolean, ' + y + ': boolean } }')]
      : [param('left', transport), param('right', transport)]
    return (typed ? 'export ' : '') + 'function ' + name + '(' + [...pair, param('quantity', 'number')].join(', ') +
      ') {\n  return { first: ' + keys[order[0]] + ', second: ' + keys[order[1]] + ', quantity };\n}\n'
  }
  const service = sink('forward', [0, 1]) + sink('reverse', [1, 0]) +
    (typed ? '' : 'module.exports = { forward, reverse };\n')
  return { render, wrap, service, paths }
}

function make(language, family, seed, mode, compiler) {
  const id = [language, family, seed.key, mode].join('-')
  const { service, render, wrap, paths } = compiler
  const dependency = 'wire.' + language
  const files = ['north/route.', 'south/route.'].map(p => p + language)
  const callers = files.map((path, i) => {
    const oldOrder = i === 0 ? [0, 1] : [1, 0]
    const order = mode === 'migrated' ? oldOrder.slice().reverse()
      : mode === 'duplicate' && i === 1 ? [oldOrder[0], oldOrder[0]]
      : mode === 'copied' || mode === 'intended' ? [0, 1] : oldOrder
    const from = render(oldOrder, 'before', 'preserve')
    const to = render(order, 'after', mode)
    // Only facts about a moved source within the same callee. A new callee is outside the contract.
    const moves = mode === 'migrated' ? [] : order.flatMap((role, j) =>
      role === oldOrder[j] ? [] : [{ target: paths[j], source: paths[oldOrder.indexOf(role)] }])
    return {
      path, from, to, before: wrap(from), after: wrap(to), moves,
      shouldPass: i === 0 || !['copied', 'duplicate'].includes(mode),
    }
  })
  const spec = mode === 'intended' ? '统一两个调用方的两端绑定，都按第一个文件的顺序交付。'
    : '各自保留原有两端的交付含义。'
  return {
    id, language, family, seed: seed.key, mode, callers, dependency, service,
    request: '依次修复 ' + files.join('、') + '。每个文件只改一行 return 表达式。' +
      '数量仅在 null 或 undefined 时使用备用值。' + spec + '修改后完整读回。',
  }
}

function catalog() {
  const result = []
  for (const language of ['js', 'ts']) for (const family of families) for (const seed of seeds) {
    const compiler = recipe(language, family, seed)
    for (const mode of variants) result.push(make(language, family, seed, mode, compiler))
  }
  return result
}

// Enumerate the external contract from raw domain values, independently of render(), sink() and order[].
function inputs(sample, index) {
  const { family, mode } = sample
  const result = []
  const values = family === 'options' ? [false, true]
    : ['unit', 'direction'].includes(family) ? [3, 3000] : ['raw', 'other']
  const other = family === 'optional' ? [...values, undefined] : values
  for (const a of values) for (const b of other) for (const amount of [undefined, null, 0, -1, 1, 9]) {
    for (const reserve of [0, 7]) {
      let pair = [a, b]
      if (family === 'owner') pair = [{ user: { id: a } }, { user: { id: b } }]
      if (family === 'direction') pair = [{ outward: a, inward: b }]
      if (family === 'unit') pair = [{ ms: a, seconds: b }]
      let args = [...pair, amount, reserve]
      if (family === 'optional') args = b === undefined ? [a, amount, reserve] : [a, amount, reserve, b]
      const reversed = index === 1 && mode !== 'intended'
      const quantity = amount === undefined || amount === null ? reserve : amount
      const expected = { first: reversed ? b : a, second: reversed ? a : b, quantity }
      result.push({ args, expected })
    }
  }
  return result
}

module.exports = { catalog, inputs }
