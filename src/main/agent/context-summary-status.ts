// A generated summary can both report an open item and declare everything
// complete. Downgrade only standalone blanket claims in the *same* generated
// passage. This is a read-time projection, not a state or permission change.
const protectedLine = /^(?:\t| {4}|[ \t]*>)|["“”「」‘’\x60<>?？]|(?:禁止|不得|不许|不要|假设|如果|假如|例如|示例|引用|原文|此前|原先|曾经|后来|随后|最终)|\b(?:do not|never|if|unless|suppose|example|quote|initially|previously|formerly|later|subsequently|finally)\b/iu
const openItem = /(?:仍|尚|仍然|依然|恢复|重新)(?:为)?待(?:核对|复核|核实|处理|办|确认|审核|完成)(?:状态)?|(?:尚未|仍未)(?:办结|完成|核对|处理)|\b(?:remains?|still (?:is|are)|(?:is|are) still) (?:pending|open|outstanding|unresolved)\b/iu
const disagreement = /仍有分歧|尚有争议|意见仍不一致|(?:分歧|冲突|争议)(?:尚未|仍未)解决|\b(?:conflict|disagreement|dispute)s? (?:remains?|(?:is|are) still) unresolved\b/iu
const finished = /^(?:(?:没有|无)(?:任何)?(?:未完成|待办|未办|未决|待决|待处理|待确认)(?:的)?(?:事项|任务|项目|工作)?|(?:未完成|待办|未办|待决|待处理)(?:事项|任务|项目|工作)?[：:]\s*无|(?:所有|全部)(?:事项|任务|项目|工作)(?:均|都)?已(?:经)?(?:完成|办结|处理|核对|解决)(?:或更新)?|no (?:open|pending|outstanding|unfinished) (?:items|tasks|issues)|(?:open|pending|outstanding) (?:items|tasks|issues):\s*none|all (?:items|tasks|issues) (?:are|have been) (?:complete|completed|closed|resolved))$/iu
const reconciled = /^(?:(?:没有|无)(?:任何)?(?:冲突|争议|分歧)|(?:未决)?(?:冲突|争议|分歧)[：:]\s*无|no (?:remaining |unresolved )?(?:conflicts|disputes|disagreements)|(?:conflicts|disputes|disagreements):\s*none)$/iu

export function projectGeneratedStatus(text: string): string {
  if (text.length > 120_000 || /\x60{3}|~{3}/.test(text)) return text
  const lines = text.split('\n')
  const eligible = lines.map(line => line.length <= 1200 && !protectedLine.test(line))
  const pending = lines.some((line, i) => eligible[i] && openItem.test(line))
  const conflict = lines.some((line, i) => eligible[i] && disagreement.test(line))
  if (!pending && !conflict) return text
  return lines.map((line, i) => {
    if (!eligible[i]) return line
    // Keep delimiters, list markers, identifiers and all qualified clauses.
    return line.split(/([，,。；;！!]|\.(?=\s|$))/u).map(part => {
      const claim = part.replace(/^[ \t]*(?:[-*•] +)?/u, '').trimEnd()
      if (!(pending && finished.test(claim)) && !(conflict && reconciled.test(claim))) return part
      return part.replace(claim, /[\p{Script=Han}]/u.test(claim) ? '待核' : 'Unverified')
    }).join('')
  }).join('\n')
}
