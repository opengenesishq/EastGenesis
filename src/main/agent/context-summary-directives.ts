import type { ObjectiveNameSource } from './context-objective-name'

/** This is a display projection for a single verified, revised Run. It never
 * edits the transcript, an archived pack or a user quote. Do not compare names
 * between languages, infer synonyms or search for a list of past titles. An
 * unsupported instruction in generated text cannot define the current plan. */
const heading = /^([ \t]*(?:(?:[-*•#]+|\d+[.)、])\s*)?(?:\*\*)?(?:(?:本轮|当前|现行|最新)?(?:交付要求|任务要求|执行要求|交付任务|交付目标|任务目标|工作目标|目标|行动指令|下一步(?:工作|任务|行动)?)|(?:current |active |new )?(?:delivery requirements?|deliverables?|requirements?|task|objective|goal|next steps?|action items?))(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*)(.*)$/iu
const action = /^(?:(?:现|仍|还|接下来|下一步)?(?:请|需要|需|必须|应当|应|务必|要求|要|将要|待)?(?:准备|编写|制作|生成|起草|撰写|整理|编制|提交|交付|提供|完成|创建|输出|拟定|发布|印制|分发|发送|更新|导出|实施|执行|编印|拟写|设计)(?:一份)?|(?:(?:please |(?:you |we )?(?:must |should |need to |have to ))?(?:prepare|create|draft|write|deliver|produce|send|generate|submit|publish|issue|provide|build|make|update|design|export|complete|execute|implement)(?: (?:an?|the))? ))(.{2,140})$/iu
const protectedText = /不|没有|无须|无需|禁止|勿|切勿|不得|取消|撤销|终止|更正|改为|作废|中止|停止|拒绝|暂停|暂缓|保留|存档|归档|原文|引文|历史|此前|过去|曾经|曾于|上轮|上一|原有|原来|原先|最初|以前|上周|去年|昨日|当时|曾有|旧版|已(?:经|完成|办|发送|交付|发布|取消)|尚未|待确认|假设|若|假如|如果|[“”‘’「」"'<>?？]|[\x60]|\b(?:not|never|no|unless|if|previous(?:ly)?|former|prior|historical|history|earlier|archived?|past|old|original|quoted?|already|cancel(?:l?ed)?|withdrawn|replaced|superseded|unchanged|remain|keep|retain|preserve|completed|sent|published|was|were)\b/iu
export interface SummaryRevisionSource extends ObjectiveNameSource {
  /** Host-only fields from the approved plan. Never serialize into a prompt. */
  planText: readonly string[]
  priorObjective?: string
}

function verified(source?: SummaryRevisionSource): source is SummaryRevisionSource {
  return Boolean(source && Number.isSafeInteger(source.goalRevision) && source.goalRevision > 1 &&
    Number.isSafeInteger(source.planVersion) && source.planVersion > 1 && source.objective.trim() &&
    source.criteria.length && source.criteria.every(v => v === source.objective) && source.planText?.length)
}

// A verified revision still does not prove a paraphrase is obsolete. Only one
// simple, literal old object and one explicit replacement object can qualify.
function replacedName(source: SummaryRevisionSource): string | undefined {
  const old = source.priorObjective
  if (!old || old.length > 180 || source.objective.length > 180) return
  const zh = /^(?:请)?(?:起草|编制|撰写|准备|制作|整理|生成|编写)(?:一份)?([\p{Script=Han}]{2,24})(?:[，,](?:仅|只)(?:供|用于)(?:对话|本地|内部)(?:讨论|审阅|核实|核对|复核|查看))?[。.]?$/u
  const en = /^(?:prepare|create|draft|write|produce) (?:an? |the )?([a-z]{2,20}(?: [a-z]{2,20}){0,4})[.]?$/i
  const prior = zh.exec(old)?.[1] ?? en.exec(old)?.[1]
  const amended = source.objective
  const next = /^(?:请)?(?:改为|改成|变更为|调整为)/.test(amended)
    ? zh.exec(amended.replace(/^(?:请)?(?:改为|改成|变更为|调整为)/, ''))?.[1]
    : /^(?:switch|change) to (?:an? |the )?([a-z]{2,20}(?: [a-z]{2,20}){0,4})[.]?$/i.exec(amended)?.[1]
  if (!prior || !next || /\p{Script=Han}/u.test(prior) !== /\p{Script=Han}/u.test(next) ||
      protectedText.test(prior) || protectedText.test(next) || /[和与及或并再另附且兼加改送]|同时|保留|继续|去除|删除|外发|包含|包括|\b(?:or|and|also|for|with|after|before|until|except|including|plus|keep)\b/iu.test(prior + ' ' + next) ||
      prior.toLowerCase().includes(next.toLowerCase()) || next.toLowerCase().includes(prior.toLowerCase())) return
  return prior
}

// Preserve the entire sentence when the name cannot be proved stale. Mark the
// heading instead. Even a very short heading must fit the same JSON byte budget.
function pendingLabel(label: string): string {
  return label.replace(/[\p{Script=Han}]+|[a-z]+(?: [a-z]+)*/iu, title =>
    /\p{Script=Han}/u.test(title) ? (title.length >= 4 ? '〔待核〕' : '待核') :
      title.length >= 10 ? 'Unverified' : 'TBC')
}

export function projectGeneratedDirectives(text: string, source?: SummaryRevisionSource): string {
  if (!verified(source) || text.length > 120_000) return text
  const current = [source.objective, ...source.planText].map(s => s.toLowerCase())
  const prior = replacedName(source)
  let fence = ''
  const result = text.split('\n').map(line => {
    const block = /^\s*([\x60]{3,}|~{3,})/u.exec(line)?.[1]
    if (block) {
      if (!fence) fence = block
      else if (block.startsWith(fence)) fence = ''
      return line
    }
    if (fence || line.length > 1200 || /^(?:\t| {4})/.test(line)) return line
    const match = heading.exec(line)
    if (!match) return line
    const [, label, body] = match
    const first = body.split(/[，,。；;.!！\r]/u, 1)[0].trimEnd()
    if (protectedText.test(body) || /\.[\p{L}\d]|[\\/]/u.test(body)) return line
    const name = action.exec(first)?.[1].trim()
    if (!name || !/^(?:[\p{Script=Han}]{2,30}|[a-z]{2,24}(?: [a-z]{1,24}){0,6})$/iu.test(name) ||
        /确认|审批|许可|必须|之后|之前|仅限|除非|等待|且|并|基于|\b(?:when|until|before|after|pending|only|and|unless|once|with|based|approval|subject|requires)\b/iu.test(name) ||
        current.some(value => value.includes(name.toLowerCase()))) return line
    if (name !== prior) return pendingLabel(label) + body
    return label + '〔旧〕' + body.slice(first.length)
  }).join('\n')
  return result !== text && Buffer.byteLength(JSON.stringify(result)) <= Buffer.byteLength(JSON.stringify(text)) ? result : text
}
