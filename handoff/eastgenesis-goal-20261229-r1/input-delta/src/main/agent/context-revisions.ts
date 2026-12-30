import type { RevisionTopic } from '../../shared/composer-review-types'
import { redactSensitiveText } from '../security/secret-redaction'

// These are pointers to what the user said, never an authorization or an
// instruction assembled from pieces of different messages. Keep the original
// sentence, including its qualifiers, negation and punctuation.
const OWNER = /经办人|负责人|联系人|收件人|姓名|(?:改|转|现在|交|换)?由[^，。；\n]{1,24}(?:接手|负责|经办|跟进|看着|处理|接管)|\b(?:owner|assignee|recipient|contact|assigned to|(?:taken|taking|takes?|took) over|pass .{1,60} to .{1,36} for review)\b/i
const DUE = /交期|工期|交(?:付|件|稿|货)(?:日|时间|期限)|期限|截至|截止|到期|\b(?:deadline|due date|due by|due on)\b/i
const AMOUNT = /金额|单价|总价|总额|款项|费用|预算|上限|[¥￥$€£]\s*\d|\d\s*(?:元|美元|美金|万元|%|％)|\b(?:USD|EUR|CNY|RMB|amount|budget|limit)\b/i
const TIME = /(?:今|明|后)天|[今明]早|[今明]晚|(?:周|星期|礼拜)[一二三四五六日天]|月底|月初|下班前|工作日|\b(?:today|tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day|next (?:week|month))\b/i
const DELIVERY = /交(?:给|付|件|稿|货|上|出|齐|差|[了吧。！；，\s]|$)|拿给|送到|寄到|发给|发出|提交|完成|提前|推迟|延期|改到|拿到|交到|递交|\b(?:send|deliver|submit|finish|move|postpone|handoff|hand in|ship|reschedule)\b/i
const DONE = /已(?:经)?(?:完成|解决|办妥|办结|搞定|收尾|妥了|核实|核对|验完|签收|处理完)|(?:核对|核|查|对|办|审|处理|确认|检查|看|验)完(?:了|毕|啦|了吧|[，。；\s]|$)|不用再(?:催|管|做|查|跟进)|不必再(?:催|管|核对)|\b(?:signed off|resolved|completed|done|(?:was|is|been|are) (?:checked|verified|approved|closed|finished))\b/i
const PENDING = /待办|未办|未决|待确认|待核|待处理|尚未|尚需|还需|仍需|待补|未完成|还没|没(?:有)?(?:核|对|查|办|验|审)完|\b(?:pending|outstanding|todo|unresolved|not yet|still (?:need|waiting)|not (?:done|closed|finished|completed))\b/i
const RESTRICT = /禁止|严禁|不得|不可|不许|不要|不允许|不能|只允许|仅限|必须|(?:别|勿)(?:再|把|将|给|抄送|转|寄|送|发|传|写|动|删|改|碰|共享|导出|上传|同步|公开|外发|覆盖|提交)|(?:仅|只)(?:给|留|在|限|供|准|能|可|发给)|(?:就|只)(?:咱俩|我俩|我们|你我|内部|自己)(?:看|用|知道)|不(?:要)?(?:再)?(?:外发|发给|上传|转发|抄送|公开|写入|覆盖)|\b(?:do not|don['’]t|must(?:n['’]t)?|never|forbidden|prohibited|only (?:share|send|for)|between us|internal only|keep .{1,60} private)\b/i
const REVOKE = /取消|作废|撤回|撤销|收回|不算(?:数|了)|别按上次|不用再(?:催|管|做|查|跟进)|\b(?:cancell?ed|cancel|revoke|superseded|disregard|undo|scratch that|ignore my last)\b/i
const RESUME = /(?:恢复|沿用|照旧|改回|换回|仍按|还是(?:照|用|按)|照原来|回到原来)|\b(?:reinstate|restore|revert to|go back to|as originally planned)\b/i
const CHANGE = /改为|更正|改由|换成|交给|换了|改了|转给|接手|接管|改成|挪到|改到|提前到|推迟到|延期到|现在由|\b(?:instead|correction|change[ds]? to|replace|(?:taken|taking|takes?|took) over)\b/i
const PRIVATE = /\[REDACTED|密码|口令|密钥|令牌|凭证值|验证码|授权码|私钥|\b(?:password|passwd|api[_ -]?key|authorization|secret|token|cookie|bearer|private[_ -]?key|access[_ -]?key|signature|credential)\b|https?:\/\/[^\s/]+@|[?&](?:sig|key|code|x-amz-signature)=/i


export interface SourceSentence { text: string; topics: RevisionTopic[]; legacy: boolean }

export function revisionTopics(sentence: string): RevisionTopic[] {
  const topics: RevisionTopic[] = []
  if (OWNER.test(sentence)) topics.push('owner')
  if (DUE.test(sentence) || (TIME.test(sentence) && DELIVERY.test(sentence))) topics.push('deadline')
  if (AMOUNT.test(sentence)) topics.push('amount')
  if (RESTRICT.test(sentence)) topics.push('restriction')
  if (PENDING.test(sentence)) topics.push('pending')
  else if (DONE.test(sentence) && !/未|没|并非|不是|\b(?:not|never|hasn['’]t)\b|[?？]/i.test(sentence)) topics.push('completed')
  if (REVOKE.test(sentence)) topics.push('revoked')
  if (RESUME.test(sentence)) topics.push('reinstated')
  if (CHANGE.test(sentence)) topics.push('changed')
  return topics
}

// A one-sentence answer is useful only when the preceding sentence is an
// incomplete correction of the same kind, in the very same ledger event.
function continuation(prev: SourceSentence | undefined, text: string): RevisionTopic | undefined {
  if (!prev || !/(?:改了|换了|有变|变了|更正|改成|改为|换成|调整|如下|是|改一下|改一下吧|changed|instead|now)[。.!！:：\s]*$/i.test(prev.text)) return
  const value = text.replace(/^(?:换成|换为|改为|改成|是|调整为|现在是|改到|推迟到|提前到|变成|now|to)\s*/i, '').replace(/[。！.!；;]$/, '').trim()
  if (prev.topics.includes('owner') && /^(?:[\p{Script=Han}]{2,3}|[A-Z][a-z-]{1,24}(?: [A-Z][a-z-]{1,24}){0,2})$/u.test(value) &&
    !/(?:好|真|很|天|了|吗|呢|吧|没|这么|这样|可以|知道|再说|不|确定|谢谢|稍后|下周|周末|再看|待定|行啊|是的)/.test(value)) return 'owner'
  if (prev.topics.includes('deadline') && (TIME.test(value) || /^\d{1,2}[:点]\d{0,2}$/.test(value)) &&
    !/(?:天气|有雨|晴|周末|休息|假期)/.test(value)) return 'deadline'
  if (prev.topics.includes('amount') && /^[-+]?\d[\d,]*(?:\.\d{1,6})?$/.test(value)) return 'amount'
  return
}

export function selectSourceSentences(text: string, legacyMatch: (sentence: string) => boolean): SourceSentence[] {
  const safe = redactSensitiveText(text).replace(/data:[^\s,]*;base64,[^\s]*/gi, '[REDACTED MEDIA]')
  const selected: SourceSentence[] = []
  let previous: SourceSentence | undefined
  for (const raw of safe.split(/(?<=[。！？；;\n])|(?<=[.!?])(?=\s)/u)) {
    const sentence = raw.trim()
    if (!sentence) continue
    if (PRIVATE.test(sentence)) { previous = undefined; continue }
    const topics = revisionTopics(sentence)
    const linked = continuation(previous, sentence)
    if (linked && !topics.includes(linked)) topics.unshift(linked)
    const legacy = legacyMatch(sentence)
    previous = { text: sentence, topics, legacy }
    if (legacy || topics.length) selected.push(previous)
  }
  return selected
}
