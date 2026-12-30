/** A further restriction on an already authorized single-return edit.
 * Accept only an explicit parameter-only clause. Quoted examples and open
 * lists of additional inputs are not grounds to reject an edit. */
export function onlyParametersRequested(text: string): boolean {
  if (!text || text.length > 24000) return false
  const plain = text.replace(/(\x60{3}|~{3})[\s\S]*?(?:\1|$)/gu, ' ').replace(/^\s*>[^\n]*/gmu, ' ')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"|(?<!\w)'[^']*'(?!\w)|\x60[^\x60]*\x60/gu, ' ')
  if (/(?:无需|不必|不要|不能|不要求|并非|取消|不再|不可|不|别)\s*(?:限制|限定|要求)?\s*(?:只|仅)|\b(?:not|never|don't|don’t|do not)\s+(?:only|use|refer)\b|(?:也|还)(?:允许|可以)|\balso (?:allow|use)\b/i.test(plain)) return false
  return plain.split(/[。；;！？!?\n]|\.(?=\s|$)/u).some(sentence => {
    const clause = sentence.trim()
    // A bare 参数 can refer to a tool, CLI or config. Require a function
    // qualifier except for the unambiguous formal-parameter term 形参.
    const list = /^(?:请\s*)?(?:(?:return\s*)?(?:返回)?表达式(?:中)?\s*)?(?:只|仅)(?:能|可|允许)?(?:使用|引用|用)\s*(?:形参|(?:各自|当前|本|该)?函数的?(?:形参|入参|参数))(.*)$/iu.exec(clause)
    if (!list) return /^(?:please\s+)?(?:only\s+use|use\s+only)\s+(?:(?:the|this|each)\s+)?(?:(?:current\s+)?function(?:['’]s)?\s+)?(?:formal\s+)?parameters(?:\s+in\s+the\s+(?:return\s+)?expression)?$/iu.test(clause)
    if (!list[1]) return true
    return /^(?:\s*(?:、|，|,|以及|和|与|及|或)\s*(?:(?:整数|数字|数值|布尔|字符串)?(?:常量|字面量)|括号|[加减乘除]+|全等|(?:算术|比较|逻辑|三元|条件|位)?运算符))+$/u.test(list[1])
  })
}
