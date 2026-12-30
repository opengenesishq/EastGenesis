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


export interface SourceSentence { text: string; topics: RevisionTopic[]; legacy: boolean; citationOnly?: true }

// Additional forms only affect newly selected messages. When validating an
// older quote, reproduce its earlier vocabulary exactly, never add context.
export type Vocabulary = 'current' | 'beforeAttribution' | 'beforeTransferIntent' | 'beforeEvidence' | 'beforePlural' | 'beforePending' | 'beforeRecords' | 'beforeDisputes' | 'previous'
const HANDOFF = /由[^，。；\n]{1,24}(?:接棒|接办|接任)|\b(?:owns|will own|takes responsibility for|is responsible for) (?:the |our |this |that )?(?:[\w'-]+ ){0,4}(?:handoff|register|checklist|invoice|report|project|delivery|task|case|review|schedule|shipment)\b/i
const DEADLINE_QUALIFIER = /最迟|最晚|不迟于|不晚于|最早|\b(?:no later than|at the latest|before close of business)\b/i
const PROTECT = /(?:别|勿|不准|不许|请勿|不要|不)(?:再)?(?:往外传|向外传|往外发|向外发|外传|外泄|转发|外送|公开|提交)|只许(?:看|读)|\b(?:leave|keep) [^.!?;\n]{1,70} (?:untouched|unaltered|unmodified|unchanged|as is)\b/i
const COMPLETE = /\b(?:is|are|was|were|has been|have been) (?:now |already |finally )?complete\b/i
const CHANGE_OWNER = /^(?:please )?(?:switch|change|replace) (?:the |our )?(?:assignee|owner|contact|recipient)[.!: ]*$/i
// Keep relative dates in the user's own frame of reference. Do not compute a
// calendar date from the time of a later conversation or model request.
const DELIVERY_DATE = /\b(?:delivery|filing|shipment|handoff|submission|due|arrival|dispatch) (?:date|is|was)\b|\b(?:relative to|from) (?:the )?(?:filing|submission|dispatch|order)(?: date)?\b/i
const REOPEN = /恢复待(?:办|核|查|审)|重新(?:打开|核对|审查)|\bre[- ]?open(?:ed|ing|s)?\b/i
const CLOSED_RECORD = /(?:维持|保持)办结|\b(?:stay[s]?|remain[s]?|(?:is|are|was|were) (?:both|all|still)) (?:closed|completed|done)\b/i
// A pair of numbered items, neither a question nor a conditional example.
const CLOSED_PAIR = /^(?:both )?(?:(?:the )?(?:[\w-]+ ){0,3}(?:tickets?|records?|cases?|issues?|orders?|requests?) )?[a-z]{1,12}-\d{1,12} and (?:(?:the )?(?:[\w-]+ ){0,3}(?:ticket|record|case|issue|order|request) )?[a-z]{1,12}-\d{1,12} were closed[.!]?$/i
// Quote a complete factual statement. These patterns only select source
// lines for review. They cannot issue a command or replace a generated value.
const VERIFIED_RECORD = /^(?:[\p{Script=Han}]{1,12} +)?[A-Z]{1,12}-\d{1,12}\s*(?:已|已经)?(?:核对|复核|核验|确认|审核|验收|检查|校验|审查|清点)(?:工作)?(?:已|已经)?完成[。.!！]?$/u
const ROLE_HANDOFF = /^[A-Z][a-z'-]{1,30}(?: [A-Z][a-z'-]{1,30})? (?:replaces|succeeds) [A-Z][a-z'-]{1,30}(?: [A-Z][a-z'-]{1,30})? as (?:the )?(?:(?:project|team|shift|acting|technical) )?(?:lead|coordinator|owner|manager|assignee|supervisor|technician)[.!]?$/
const DURATION = /^(?:(?:the |our |this )?(?:[a-z-]{1,24} ){0,5}(?:lasts?|takes?|runs for|duration is) \d{1,6}(?:\.\d{1,4})? (?:seconds?|minutes?|hours?|days?)|[\p{Script=Han}]{1,18}(?:时长|用时|耗时|持续)(?:为|是|共)?\s*\d{1,6}(?:\.\d{1,4})?\s*秒(?:钟)?)[.!。！]?$/iu
const NEGATED_STATUS = /\bno longer (?:signed off|closed|approved|complete|completed|done|finished|resolved)\b|不再(?:视为|认定为|算作|属于|是)?(?:已(?:经)?)?(?:完成|办结|签核|通过|核准|批准|验收|解决)/i
const DENIED_STATUS = /\b(?:not|(?:isn|aren|wasn|weren|hasn|haven|hadn)['’]t) (?:been |yet )?(?:signed off|closed|approved|complete|completed|done|finished|resolved)\b|(?:并未|尚未|还未|没有|未)(?:签核|核准|批准|办结|通过验收)/i
const NEGATED_REOPEN = /(?:别|不再|未|没有)(?:再)?重新(?:打开|核对|审查)|\b(?:no longer|cannot|(?:isn|aren|wasn|weren|hasn|haven|hadn|don|didn|can)['’]t) (?:been |yet )?re[- ]?open(?:ed|ing|s)?\b/i
const UNCERTAIN_STATUS = /[?？]|如果|假如|假设|可能|示例|样例|举例|示范|模板|草稿|是否|尚不确定|不要重新|禁止重新|\b(?:if|whether|example|might|unless|suppose|assume|hypothetical|maybe|possibly|could|would|should)\b/i
const EXTERNAL_HOLD = /对外(?:则|仍|也)?不(?:行|可以|准)|\b(?:external|outside) (?:partners|contacts|recipients|parties|users) (?:may not|cannot|must not)\b/i

// A description of a field or glossary term is not itself an instruction.
// Match the whole sentence. Never suppress an appended value or a restriction.
const ZH_GLOSSARY = /^(?:[\p{Script=Han}]{0,5}(?:手册|字典|词条|说明书|词典|词汇表|术语表))(?:里|中)?(?:举例)?(?:解释|介绍|说明|定义)(?:了)?(?:什么叫|什么是)?(?:经办人|负责人|联系人|交期|预算|日期|金额)[.。]?$/u
const ZH_TYPOGRAPHY = /^(?:(?:相机|文档|表单|表格|屏幕|界面|日历|页面|控件|菜单)(?:上|中|里)?的)?(?:日期|时间|金额|姓名)(?:栏|字段)?(?:的)?字体(?:比(?:日期|时间|金额|姓名)(?:栏|字段)?字体)?(?:大|小|加粗|偏小|偏大)[.。]?$/
const EN_GLOSSARY = /^(?:the )?(?:[\w-]+ ){0,2}(?:glossary|manual|dictionary) (?:defines|explains) (?:the (?:term|word) )?(?:deadline|amount|budget|assignee|owner|contact)\.?$/i
const EN_REFERENCE = /^(?:the )?(?:word|term) (?:deadline|amount|budget|assignee|owner|contact) (?:appears|occurs)(?: once| twice| \d+ times)? in (?:the |this |a )?(?:glossary|manual|dictionary)\.?$/i
function explanatory(sentence: string): boolean {
  const description = ZH_GLOSSARY.test(sentence) || ZH_TYPOGRAPHY.test(sentence) ||
    EN_GLOSSARY.test(sentence) || EN_REFERENCE.test(sentence)
  return description && !RESTRICT.test(sentence) && !PROTECT.test(sentence) &&
    !CHANGE.test(sentence) && !PENDING.test(sentence) && !REVOKE.test(sentence) && !RESUME.test(sentence) &&
    !/(?:请|需要|应当|务必|记得|希望|建议)|\b(?:please|ensure|must|should|need)\b/i.test(sentence)
}

// A request to replace someone does not identify the new holder of a role.
// Do not drop independent restrictions, amounts, or a reported past handoff.
const replaceWithoutSuccessor = /^(?:(?:please|kindly) )?replace (?:[\p{L}'’-]+ ){1,4}as (?:[\p{L}'’-]+ ){0,4}[\p{L}'’-]+[.!]?$/iu
const transferVerb = /交给|改由|接手|接管|转给|转交|交接|接任|\b(?:replace|take over|hand over)\b/i
const tentativeTransfer = /请勿|别再|不得|不要|不再|尚未|并未|并非|打算|计划由|拟由|将来|将由|建议由|若由|\b(?:do not|don['’]t|never|can we|shall we|may|plan to|intend to)\b/i

export function revisionTopics(sentence: string, vocabulary: Vocabulary = 'current'): RevisionTopic[] {
  const updated = vocabulary !== 'previous'
  const topics: RevisionTopic[] = []
  const current = vocabulary === 'current' || vocabulary === 'beforeAttribution' || vocabulary === 'beforeTransferIntent'
  const uncertain = current && UNCERTAIN_STATUS.test(sentence)
  const negatedStatus = current && NEGATED_STATUS.test(sentence)
  const withdrawnStatus = negatedStatus && !uncertain && !/\b(?:not|never)\b/i.test(sentence)
  const canComplete = !uncertain && !negatedStatus && !(current && DENIED_STATUS.test(sentence))
  const handoff = current && ROLE_HANDOFF.test(sentence)
  const tentative = (vocabulary === 'current' || vocabulary === 'beforeAttribution') && (replaceWithoutSuccessor.test(sentence) ||
    (transferVerb.test(sentence) && (uncertain || tentativeTransfer.test(sentence))))
  if (handoff || OWNER.test(sentence) || (updated && HANDOFF.test(sentence))) topics.push('owner')
  if (DUE.test(sentence) || ((TIME.test(sentence) || (updated && DEADLINE_QUALIFIER.test(sentence))) && DELIVERY.test(sentence))) topics.push('deadline')
  if (AMOUNT.test(sentence)) topics.push('amount')
  if (RESTRICT.test(sentence) || (updated && PROTECT.test(sentence))) topics.push('restriction')
  if (PENDING.test(sentence)) topics.push('pending')
  else if (canComplete && (DONE.test(sentence) || (updated && COMPLETE.test(sentence))) && !/未|没|并非|不是|\b(?:not|never|hasn['’]t)\b|[?？]/i.test(sentence)) topics.push('completed')
  if (withdrawnStatus || REVOKE.test(sentence)) topics.push('revoked')
  if (RESUME.test(sentence)) topics.push('reinstated')
  if (!tentative && (handoff || CHANGE.test(sentence) || (updated && CHANGE_OWNER.test(sentence)))) topics.push('changed')
  if (current && canComplete && VERIFIED_RECORD.test(sentence) && !/未|没|不|若/.test(sentence) &&
      !topics.includes('pending') && !topics.includes('completed')) topics.push('completed')
  if ((current || vocabulary === 'beforeEvidence') && canComplete && CLOSED_PAIR.test(sentence) &&
      !/\b(?:if|not|never|no|nor|neither|unless|whether|why|when|example|suppose|assume|hypothetical|before|after|until)\b/i.test(sentence) &&
      !topics.includes('pending') && !topics.includes('completed')) topics.push('completed')
  if (current || vocabulary === 'beforeEvidence' || vocabulary === 'beforePlural') {
    if (!topics.includes('deadline') && DELIVERY_DATE.test(sentence) &&
        (TIME.test(sentence) || /\b(?:day|days|week|weeks|\d{4})\b/i.test(sentence))) topics.push('deadline')
    if (!topics.includes('restriction') && EXTERNAL_HOLD.test(sentence)) topics.push('restriction')
    if (!uncertain && !(current && NEGATED_REOPEN.test(sentence)) && REOPEN.test(sentence) &&
        !/不要|不得|禁止|不必|无需|\b(?:not|never|don't|no need)\b|[?？]/i.test(sentence)) {
      if (!topics.includes('pending')) topics.push('pending')
      if (!topics.includes('reinstated')) topics.push('reinstated')
    }
    // The same original sentence can reopen one item while keeping another
    // named item closed. Never split the quoted evidence or its qualifiers.
    if (canComplete && !topics.includes('completed') && CLOSED_RECORD.test(sentence) && !/[?？]/.test(sentence)) {
      const closed = sentence.split(/[，,]/).some(clause => CLOSED_RECORD.test(clause) &&
        !/未|没|并非|不是|不再|\b(?:not|never|no longer)\b/i.test(clause) &&
        (!topics.includes('pending') || /^\s*(?:and |while )?[A-Z]{1,12}-\d{1,12}\s*(?:维持|保持|stays?|remains?)/i.test(clause)))
      if (closed) topics.push('completed')
    }
  }
  return topics
}

// A one-sentence answer is useful only when the preceding sentence is an
// incomplete correction of the same kind, in the very same ledger event.
function continuation(prev: SourceSentence | undefined, text: string, vocabulary: Vocabulary): RevisionTopic | undefined {
  // Do not treat e.g. "Make it Friday" as an assignee or search another turn.
  if (vocabulary !== 'previous' && prev?.topics.includes('owner') && CHANGE_OWNER.test(prev.text) &&
    /^(?:[Mm]ake it|[Ss]witch to|[Cc]hange to) [A-Z][a-z'-]{1,30}(?: [A-Z][a-z'-]{1,30}){0,2}[.!]?$/.test(text) &&
    !TIME.test(text) && !/\b(?:later|soon|now|next|unknown|tbd|please|private|public|urgent|pending)\b/i.test(text)) return 'owner'
  if (!prev || !/(?:改了|换了|有变|变了|更正|改成|改为|换成|调整|如下|是|改一下|改一下吧|changed|instead|now)[。.!！:：\s]*$/i.test(prev.text)) return
  const value = text.replace(/^(?:换成|换为|改为|改成|是|调整为|现在是|改到|推迟到|提前到|变成|now|to)\s*/i, '').replace(/[。！.!；;]$/, '').trim()
  if (prev.topics.includes('owner') && /^(?:[\p{Script=Han}]{2,3}|[A-Z][a-z-]{1,24}(?: [A-Z][a-z-]{1,24}){0,2})$/u.test(value) &&
    !/(?:好|真|很|天|了|吗|呢|吧|没|这么|这样|可以|知道|再说|不|确定|谢谢|稍后|下周|周末|再看|待定|行啊|是的)/.test(value)) return 'owner'
  if (prev.topics.includes('deadline') && (TIME.test(value) || /^\d{1,2}[:点]\d{0,2}$/.test(value)) &&
    !/(?:天气|有雨|晴|周末|休息|假期)/.test(value)) return 'deadline'
  if (prev.topics.includes('amount') && /^[-+]?\d[\d,]*(?:\.\d{1,6})?$/.test(value)) return 'amount'
  return
}

// Preserve alternatives in the same user message as a dispute. The quotes
// are evidence only. Neither a proposal nor a reported approval is authority.
const dispute = /有分歧|不一致|相互矛盾|意见相左|冲突|尚无定论|未决|待裁定|说法不同|各执一词|\b(?:conflict(?:s|ing)?|disagree(?:ment|s)?|disputed|unresolved|contradict(?:ory|s)?|inconsistent|competing (?:claims|proposals|records))\b/i
const option = /批复|核准|批准|主张|认为|提出|建议|提议|选择|支持|同意|方案|选项|签字|裁定|拍板|\b(?:approv(?:e|es|ed)|chose|select(?:ed)?|option|signed|propos(?:e|es|ed|al)|recommend(?:s|ed)?|prefers?|vote[ds]?|decision|my choice)\b/i
const waitChoice = /(?:必须|需要|务必|请|先)?等(?:待)?我(?:确认|选择|决定|答复|指示|拍板)|(?:待|先由)我(?:确认|选择|决定)|\b(?:wait for my (?:approval|choice|confirmation|decision)|until I (?:approve|confirm|choose|decide))\b/i
// Preserve the actual alternatives, including when choice and delivery
// constraints are in separate clauses. A hold still needs an explicit
// instruction to ask or wait before it can restrict an unrelated action.
const undecided = /互相矛盾|(?:尚未|还没(?:有)?|未)(?:定案|决定|确定|定(?:下(?:来)?)?)(?=[。；，,\s！!]|$)|\b(?:undecided|(?:not|haven['’]t|hasn['’]t) (?:yet )?decided)\b/i
const alternative = /批了|同意了|\b(?:authori[sz](?:e|ed|es)|suggest(?:s|ed)?)\b/i
const needsChoice = /(?:请|必须|务必|需要|先)先?问(?:过)?我|问我再|等我选定|\b(?:ask me before|I (?:need to|must|have to) (?:choose|decide|confirm|approve)(?: it| this| that)? before)\b/i

// The local action gate also considers statements too long or too sensitive
// for a model quote. A match can withhold work, never disclose the statement.
export const disputeSignal = (text: string): boolean => dispute.test(text) || undecided.test(text) || /有争议|未达成一致|尚未定案/.test(text)
export const waitForChoiceSignal = (text: string): boolean => waitChoice.test(text) || needsChoice.test(text) || /等我(?:选|批准)|先问过我|未经我确认|待我决定/.test(text)

// "Signature" is normally a credential marker. Only recognize a full,
// declarative status of a numbered paper record. No assignment, URL, opaque
// value, extra clause or masked credential is accepted. Keep other signatures
// out of the source index even when the neighboring sentence is a dispute.
const documentStatus = /^(?:The|This|Our) (?:signature|signature page|signature sheet) (?!SK-|AKIA|TOKEN|KEY-)[A-Z]{1,5}-\d{1,6} (?:is|was|has been) (?:now |already |finally |still )?(?:complete|completed|verified|checked|approved|pending|outstanding|not yet complete)[.!]?$/

// Evidence for a reader, separate from topic classification. A quoted
// exception, proposal or condition is not a decision, status or permission.
const descriptionOnly = /[?？]|示例|举例|样例|假设|词典|词汇表|术语表|什么意思|\b(?:example|glossary|dictionary|hypothetical|suppose|what if)\b/i
const recordCondition = /\b[A-Z]{1,12}[-_]\d{1,12}\b/
const citedDocument = /\b(?:agreement|charter|contract|directive|edition|guide|handbook|manual|notice|policy|protocol|regulation|report|revision|schedule|specification|standard|version)\b/i
const locator = /\b(?:annex|appendix|article|chapter|clause|paragraph|section|table)\s+(?:[a-z]|[ivxlcdm]+|\d+(?:\.\d+)*)\b/i
const provision = /\b(?:adopts?|amends?|calls? for|changes?|defines?|lists?|prescribes?|provides?|requires?|revises?|sets?|shall|specif(?:y|ies)|states?|stipulates?)\b/i
const titledClause = /《[^《》\n]{1,64}》[^。！？；\n]{0,64}(?:第[一二三四五六七八九十百千零〇两0-9.]+[卷章节条款页段]|附[件录表][甲乙丙丁戊己庚辛壬癸一二三四五六七八九十A-Za-z0-9]+)/
const entrusted = /(?:归|由)[\p{Script=Han}A-Za-z· ]{1,24}(?:保管|看管|审核|审阅|复核|审定|把关|经手|操办|审批|统筹|协调)|(?:保管人|保管员|经手人|审核人|签发人|复核人|签收人)(?:是|为|由)/u
const custody = /\b(?:custodian|coordinator|signatory|reviewer|approver)(?: (?:of|for) [^,;.!?]{1,60})? (?:is|was|will be) \S/i
const routed = /\b(?:bookings?|correspondence|invoices?|letters?|mail|notices?|requests?) (?:(?:is|are|was|were) )?(?:(?:now|currently|originally|previously) )?(?:go(?:es)?|addressed|directed|routed|forwarded) to \S/i
const exception = /(?:临时|暂时?|破例|特别|单次)(?:准许|允许|准予|许可|同意)|特许|\b(?:temporary|one[- ]time|special) (?:approval|clearance|exception|permission)\b/i
const chosen = /(?:最终|最后|正式|已经|现已|原先)(?:敲定|拍板|选定|选用|决定|确定采用)|\b(?:approved|selected|chosen|agreed|adopted) (?:[a-z-]+ ){1,6}(?:is|are|was|were) \S/i
const withdrawn = /\b(?:withdraw(?:n|s)?|withdrew|rescind(?:ed|s)?|retract(?:ed|s)?) (?:the |our |its )?(?:approval|clearance|consent|decision|exception|permission|proposal|request)\b/i
const removedFromRecord = /\b(?:strike|struck|remove|removed) [^,;.!?]{1,80} (?:from|off) (?:[a-z-]+ ){0,4}(?:agreement|instructions|list|order|plan|policy|record|register|rules|schedule)\b/i
const differingViews = /(?:存在|存有|产生|仍有)分歧|意见(?:尚未统一|不一|有别)|\b(?:at odds|divided over|differences? of opinion|opposing views)\b/i

function literalEvidence(sentence: string): boolean {
  if (sentence.length > 420 || descriptionOnly.test(sentence)) return false
  // Keep a concrete record's condition intact. A possible future result
  // does not establish that anything has happened.
  if (/如果|若|除非|\b(?:if|unless|provided that)\b/i.test(sentence)) {
    return recordCondition.test(sentence) &&
      /(?:或可|可能|或将|方可)(?:通过|获批|核准|签核|办结|归档)|\b(?:could|may|might|would) (?:then |still )?be (?:approved|closed|completed|resolved|signed off|verified)\b/i.test(sentence)
  }
  if (titledClause.test(sentence) && /规定|列明|写明|标明|要求|采用|使用|载明|明确|应当|是|为/.test(sentence)) return true
  if (citedDocument.test(sentence) && locator.test(sentence) && provision.test(sentence)) return true
  return entrusted.test(sentence) || custody.test(sentence) || routed.test(sentence) ||
    exception.test(sentence) || chosen.test(sentence) || withdrawn.test(sentence) || removedFromRecord.test(sentence)
}

export function selectSourceSentences(text: string, legacyMatch: (sentence: string) => boolean,
  vocabulary: Vocabulary = 'current'): SourceSentence[] {
  const safe = redactSensitiveText(text).replace(/data:[^\s,]*;base64,[^\s]*/gi, '[REDACTED MEDIA]')
  const selected: SourceSentence[] = []
  let previous: SourceSentence | undefined
  const sentences = safe.split(/(?<=[。！？；;\n])|(?<=[.!?])(?=\s)/u).map(raw => raw.trim()).filter(Boolean)
  const contested = new Set<number>()
  const discussion = new Set<number>()
  const current = vocabulary === 'current' || vocabulary === 'beforeAttribution' || vocabulary === 'beforeTransferIntent'
  const updated = current || vocabulary === 'beforeEvidence' || vocabulary === 'beforePlural'
  const supportsDisputes = updated || vocabulary === 'beforePending' || vocabulary === 'beforeRecords'
  const wait = (sentence: string) => waitChoice.test(sentence) || (updated && needsChoice.test(sentence))
  if (supportsDisputes) {
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i]
      if (sentence.length > 420 || PRIVATE.test(sentence)) continue
      const group = dispute.test(sentence) || (updated && undecided.test(sentence)) ? contested
        : vocabulary === 'current' && !descriptionOnly.test(sentence) && differingViews.test(sentence) ? discussion : undefined
      if (!group) continue
      group.add(i)
      for (let j = Math.max(0, i - 4); j <= Math.min(sentences.length - 1, i + 4); j++) {
        const nearby = sentences[j]
        if (nearby.length <= 300 && (option.test(nearby) || wait(nearby) || (updated && alternative.test(nearby))) &&
            (group === contested || !descriptionOnly.test(nearby))) group.add(j)
      }
    }
  }
  for (const [index, sentence] of sentences.entries()) {
    const record = (updated || vocabulary === 'beforePending') && documentStatus.test(sentence)
    if ((PRIVATE.test(sentence) && !record) || (vocabulary !== 'previous' && explanatory(sentence))) { previous = undefined; continue }
    const topics = revisionTopics(sentence, vocabulary)
    if (record && /not yet complete/i.test(sentence) && !topics.includes('pending')) topics.push('pending')
    if (contested.has(index)) topics.push('dispute')
    if (supportsDisputes && wait(sentence) && !topics.includes('restriction')) topics.push('restriction')
    const linked = continuation(previous, sentence, vocabulary)
    if (linked && !topics.includes(linked)) topics.unshift(linked)
    const legacy = legacyMatch(sentence)
    previous = { text: sentence, topics, legacy }
    // Duration is not a budget or a deadline. Preserve the literal units,
    // with no invented topic and no implicit conversion.
    const duration = current && DURATION.test(sentence) && !UNCERTAIN_STATUS.test(sentence) && !/未|不|没|若/.test(sentence) &&
      !/\b(?:if|not|never|no|unless|whether|why|when|example|suppose|assume|hypothetical|might|may|could|should|would|perhaps)\b/i.test(sentence)
    // A denial alone does not prove whether an item is pending or withdrawn.
    // Keep the user's wording without making that choice in the topic index.
    const denial = current && (DENIED_STATUS.test(sentence) || NEGATED_REOPEN.test(sentence)) && !UNCERTAIN_STATUS.test(sentence)
    if (legacy || topics.length || duration || denial) selected.push(previous)
    else if (vocabulary === 'current' && (discussion.has(index) || literalEvidence(sentence))) {
      selected.push({ ...previous, citationOnly: true })
    }
  }
  return selected
}
