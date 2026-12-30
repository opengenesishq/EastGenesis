/** A partial inventory, a date offset and a list of identifiers are not
 * evidence for a total, a calendar conversion or a continuous range.
 * This is a one-way downgrade of model prose, never a fact verifier. */
const figure = /(?<![\w./$€£¥￥-])(?<!\d,)(?<!第[ \t]{0,4})(?:(?<date>\d{4}(?:[ \t]*年[ \t]*\d{1,2}[ \t]*月[ \t]*\d{1,2}[ \t]*日|[-/]\d{1,2}[-/]\d{1,2})(?![\d/-]))|(?<range>\d{1,9}[ \t]*(?:[~～–—至到]|\bto\b)[ \t]*\d{1,9})(?![\w%/-]|\.\d)|(?<count>\d{1,9})[ \t]*(?<unit>个(?![ \t]*(?:月|小时|工作日|星期|季度|礼拜))|[件份页张项名台辆箱袋批套座本条组家场册]|(?:units?|items?|rows?|records?|files?|entries|pages?|cases?|people|users?)\b))/giu

function key(hit: RegExpMatchArray, text: string): string {
  const { date, range, count, unit } = hit.groups!
  if (date) return 'date:' + date.match(/\d+/g)!.map(Number).join('-')
  if (range) return 'range:' + range.match(/\d+/g)!.join('-')
  // A classifier can refer to different objects. Keep a short object name
  // when present, so that e.g. three items of stock cannot support three jobs.
  const index = hit.index!
  const after = text.slice(index + hit[0].length, index + hit[0].length + 6)
  const name = after.match(/^[ \t]*([\p{Script=Han}]{1,2})/u)?.[1]
  const before = text.slice(Math.max(0,index - 16),index).replace(/[ \t:：]*(?:共计|共有|总计|合计|共)?[ \t:：]*$/u,'')
  const subject = /[\p{Script=Han}]/u.test(unit)
    ? name ?? before.match(/[\p{Script=Han}]{1,2}$/u)?.[0] ?? ''
    : ''
  return count + ':' + unit.toLowerCase() + ':' + subject
}

export function guardSummaryFigures(text: string, sources: readonly string[]): string {
  const claims = [...text.matchAll(figure)]
  if (!claims.length) return text
  const unsupported = new Set(claims.map(hit => key(hit,text)))
  for (const source of sources) {
    for (const hit of source.matchAll(figure)) {
      unsupported.delete(key(hit,source))
      if (!unsupported.size) return text
    }
  }
  // Leave the surrounding clause, including prohibitions and relative dates,
  // intact. Do not turn a missing match into a guessed replacement value.
  let output = '', cursor = 0
  for (const hit of claims) {
    if (!unsupported.has(key(hit,text))) continue
    output += text.slice(cursor,hit.index) + (hit.groups!.date ? '〔日期待核〕'
      : hit.groups!.range ? '〔范围待核〕' : '〔数量待核〕' + hit[0].slice(hit.groups!.count.length))
    cursor = hit.index! + hit[0].length
  }
  return output + text.slice(cursor)
}
