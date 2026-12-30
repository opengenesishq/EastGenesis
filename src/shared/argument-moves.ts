/** One-based static call positions. The first number is the argument, then
 * property positions in the original literal. No names, paths or source. */
export type ArgumentMove = { target: number[]; source: number[] }
export const MAX_ARGUMENT_POSITIONS = 12
export const MAX_ARGUMENT_DEPTH = 4
export const MAX_ARGUMENT_MOVES = 6

function position(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_ARGUMENT_DEPTH) return
  const result: number[] = []
  for (let i = 0; i < value.length; i++) {
    const index: unknown = value[i]
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 1 || index > MAX_ARGUMENT_POSITIONS) return
    result.push(index)
  }
  return result
}

/** Copy only bounded positions. Malformed or old history cannot add arbitrary
 * strings to replayed tool output or make a renderer crash. */
export function checkedArgumentMoves(value: unknown): ArgumentMove[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_ARGUMENT_MOVES) return
  const moves: ArgumentMove[] = []
  const targets = new Set<string>()
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return
    const target = position(row.target)
    const source = position(row.source)
    if (!target || !source || target.join('.') === source.join('.') || targets.has(target.join('.'))) return
    targets.add(target.join('.'))
    moves.push({ target, source })
  }
  return moves
}

export function argumentMoveNotice(value: unknown, zh: boolean): string | undefined {
  const moves = checkedArgumentMoves(value)
  if (!moves) return
  const decimal = (path: number[]) => path.join('.')
  const pairs = moves.map(({ target, source }) => zh
    ? decimal(target) + ' 现使用原 ' + decimal(source) + ' 的表达式'
    : decimal(target) + ' now uses the expression from ' + decimal(source)).join(zh ? '，' : ', ')
  return zh ? '参数来源有变化。' + pairs + '。按修改前的实参及嵌套字段顺序编号。' +
    '仅比较写法，未验证业务含义。请核对是否符合预期，可经授权用不同输入值测试。'
    : 'Argument sources changed. ' + pairs + '. Positions follow the original argument and nested field order. ' +
      'This compares expressions only. Check the intended behavior, optionally with an authorized test using distinct inputs.'
}
