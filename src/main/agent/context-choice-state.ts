// This classifier may only pause a turn. A decision never grants a file,
// network, spending or desktop permission. Keep local history out of prompts.
import { disputeSignal, waitForChoiceSignal } from './context-revisions'

const withdrawn = /撤回|撤销|收回|作废|不算(?:数|了)|取消.{0,15}(?:决定|选择|选项)|先不定|还没(?:选|决定)|重新(?:选|决定)|暂缓决定|\b(?:withdraw|revoke|rescind|retract|undo|scratch that|ignore my last|take (?:that|it) back|cancel (?:my |the )?(?:last )?(?:choice|selection|decision)|haven['’]t (?:chosen|decided))\b/i
const uncertain = /[?？]|吗(?:[。！!，,\s]|$)|的话|如果|假如|假设|若|可能|未必|不确定|不肯定|也许|或者|还是|(?:项|个|份|种)或|取决于|暂不|再说|举例|例如|只是|并未|还没|尚未|等我|问我|让我|由我|替我|哪[个项种一份]|什么|待定|暂缓|还要确认|\b(?:whether|what if|might|probably|perhaps|maybe|unless|until|if|when|after|could|would|should|neither|either|or|not|nothing|none|never|wait|later(?! option\b)|pending|tentative(?:ly)?|example|hypothetical(?:ly)?|ask me|undecided|unsure|depending|subject to)\b/i
const affirmative = /^(?:我(?:已经|已|最终)?(?:选定|决定用|决定采用|选了|选择|选(?!择|定|了)|拍板)|(?:最终|已经|已)定为|I (?:choose|chose|select|selected|have decided(?: on)?|decided on|decided to use)\s+|(?:go with|use the value from)\s+)(.+)$/i
const closed = /^(?:(?:按|以).{1,40}为准|(?:分歧|冲突)已解决|(?:the )?conflict (?:was|is) resolved)$/i
const requestsChoice = /(?:否则|如未|若未|没定|如有分歧|如有冲突|有争议|不确定|尚未确定|仅当|只有|\b(?:otherwise|only if|if (?:not|unresolved|uncertain|there is|in doubt)|unless)\b)/i
const question = /(?:问我|由我选|让我选|请我选|等我决定(?![之以]?后)|让我确认|先征求|\b(?:ask me|let me (?:choose|decide)|wait for my (?:confirmation|decision|choice))\b)/i
// Evaluate verbs separately: "do not save but send" still asks for a send.
// A rule about waiting is retained by the ledger below without interrupting
// the turn that records it. Ambiguous actions continue to pause for review.
const effect = /写入|保存到|存到|写到|写进|(?:修)?改(?=\s*(?:[a-z0-9_./\\-]+[.][a-z0-9]+|文件|文档|草稿|表格|记录))|写(?:文件|文档|草稿|表格)|更改|改写|替换|覆盖|删除|提交|发布|寄出|发送|发给|转发|上传|外发|导出|\b(?:write|overwrite|replace|save|change|modify|update|send|email|publish|submit|delete|upload|export)\b/gi
const ban = /(?:(?:禁止|不得|不准|不许|不允许|不必|不要|不能|不可|无需|不用|别|勿|不)(?:先|再|直接|擅自|自行|自动|立即|马上|现在)*(?:[把将](?:(?!但|而|请|再|然后|同时|现在|并且).){1,36})?|\b(?:do not|don['’]t|never|without|no|cannot|can['’]t|must not|mustn['’]t)(?: (?:directly|automatically|ever|immediately|yet))*)\s*$/i
const futureRule = /(?:(?:等(?:待)?|待)我(?:确认|选定|选择|拍板|决定|批准|答复)(?:(?:之|以)?后(?:才(?:能|可(?:以)?|允许|准)|再|方可)?|再)|\b(?:(?:wait for my (?:approval|choice|confirmation|decision)|I (?:need to|must|have to) (?:choose|decide|approve|confirm)(?: it| this| that)?|ask me) before(?: you(?: can| may)?)?|only after I (?:approve|confirm|choose|decide)(?: may you| can you)?))\s*$/i
const example = /(?:(?:只是举例|举例说明|例子是)(?:说明)?(?:如何|怎么)?|(?:说明|解释)(?:如何|怎么)|\b(?:show|explain|describe) how to)\s*$/i
// Questions about an action's permission do not request that action. Treat
// any later verb independently, including a command after the question.
const permissionField = /(?:是否|能否)(?:允许|准许|可以)?\s*$|\bwhether (?:I |you |we )?(?:may |can |(?:am |are )?allowed to )$/i

// An acknowledgement can mention an update. A response schema can name
// an operation without asking to perform it. Only exempt complete noun
// phrases when the user also explicitly disallows all tools this turn.
const keepNote = /^(?:please )?(?:retain|note|remember|acknowledge) (?:this|the|that) (?:status |latest )?update[.!]?$/i
const booleanField = /^(upload|export|email|update|change|delete|send|publish|submit|save|write|replace) is a boolean (?:for |indicating )?whether (?:a |an |the )?(?:[a-z-]+ ){0,4}\1 is (?:allowed|permitted|authorized)[.!]?$/i
function describesValue(clause: string): boolean {
  const value = clause.trim()
  if (keepNote.test(value)) return true
  // The noun phrase must contain exactly the field and its repeated name.
  return booleanField.test(value) && value.match(effect)?.length === 2 && !/\b(?:or|and|then|but|now|please|also|instead)\b/i.test(value)
}

function asksForAction(text: string, noToolRequest = forbidsTools(text)): boolean {
  for (const clause of text.split(/[。！\n;；,，]|(?<=[.!])\s+/)) {
    if (noToolRequest && describesValue(clause)) continue
    let end = 0
    let prohibited = false
    for (const match of clause.matchAll(effect)) {
      const before = clause.slice(Math.max(end, match.index - 90), match.index)
      end = match.index + match[0].length
      if (prohibited && /^(?:\s*(?:或(?:者)?|、|以及)|\s+(?:(?:it|them|anything|the (?:file|report))\s+)?(?:or|nor))\s*$/i.test(before)) continue
      prohibited = ban.test(before)
      if (!prohibited && !futureRule.test(before) && !example.test(before) && !permissionField.test(before)) return true
    }
  }
  return false
}
/**
 * A request to record an unresolved issue may still need a normal response.
 * While the choice is open, leave a narrow set of local inspection tools.
 * Resolve from the user's words only. These rules can only narrow access.
 */
export type ChoiceToolScope = 'review' | 'inspect' | 'none' | undefined
const localReads = new Set(['read_file', 'search_code', 'list_dir', 'find_file', 'search_symbol', 'git_status', 'git_diff'])
const noTools = /(?:^|[\n。；;，,！!？?]|[.]\s+)\s*(?:(?:请|本轮|此次|这次|先)*(?:不要|不|禁止|不得|请勿|无需|别)(?:调用|使用|用|运行)(?:任何)?工具|(?:please )?(?:no tools?|(?:do not|don['’]t|never) (?:call|use|invoke|run) (?:any )?tools?))\s*(?=$|[.。!！\n；;])/i

// A direct reply instruction can end with a ban. Restrict the response
// phrase to formats, so a description of someone working without tools or
// a question about missing tools does not disable a separate requested read.
const replyBan = /^(?:please )?(?:just |only )?(?:respond|reply|answer|return|acknowledge)(?: with)?(?: (?:exactly|only|just) [a-z0-9_-]{1,32}|(?: (?:exactly|only|just))?(?: (?:a |one )?(?:json(?: object)?|plain text|single word|short answer|yes|no|ok))?)(?: only)?(?: without (?:using )?(?:any )?tools?|,\s*no (?:commentary|explanation|prose|preamble|extra text) (?:or|and) tools?)$/i

function forbidsTools(request: string): boolean {
  if (noTools.test(request) || joinedToolBan(request)) return true
  return /\btools?\b/i.test(request) && request.split(/[。！\n;；]|[.!](?=\s|$)/).some(s => replyBan.test(s.trim().replace(/[ \t]+/g,' ')))
}

// A second imperative can be joined to the first without punctuation.
// Only split a request to the assistant. Statements about what other people
// do, quotations and restrictions on a named subset of tools stay intact.
function joinedToolBan(request: string): boolean {
  if (!/(?:工具|\btools?\b)/i.test(request)) return false
  for (const clause of request.split(/[。！？\n;；，,]|[.!?](?=\s|$)/)) {
    const text = clause.trim()
    if (/^(?:同时|并且|并|且)/.test(text) && noTools.test(text.replace(/^(?:同时|并且|并|且)/,''))) return true
    const english = /^(?:please )?(?:just |only )?(?:respond|reply|acknowledge|answer|summari[sz]e|confirm|remember|note|repeat|explain|discuss|list|draft|describe|compare)\b/i.test(text)
    const chinese = /^(?:请|先|仅|只|务必)*(?:回复|回答|确认|记录|记住|总结|解释|说明|列出|复述|梳理|对比)/.test(text)
    if ((!english && !chinese) || /\b(?:why|whether|how|that (?:we|they))\b|为什么|为何|是否|如何|怎么/i.test(text)) continue
    const parts = text.split(english ? /\s+(?:and|but)\s+/i : /(?:同时|并且|并|且)/)
    if (parts.length > 1 && noTools.test(parts[parts.length - 1])) return true
  }
  return false
}

// Choosing a value is not permission to act on it. A turn devoted only to
// acknowledging that choice cannot execute a provider's proposed file write.
// Do not suppress separate work such as "Read the report. Reply in chat."
const acknowledgement = /^(?:请?(?:仅|只)(?:需|要)?(?:在(?:这里|本次)?(?:对话|聊天|会话)(?:中|里|内)?)?(?:确认|复述|回复)(?:我的)?(?:选择|决定|选项|结果)?(?:就好|即可)?|(?:please )?(?:only )?(?:confirm|acknowledge|reply|respond|repeat)(?: (?:it|this|the choice|my choice|my selection))?(?: only)? in (?:this |the )?chat(?: only)?)$/i
const noChange = /^(?:(?:不要|禁止|不|不得|别)(?:写入?|改动?|修改|保存|外发|发送)(?:任何)?(?:文件|内容)?|(?:do not|don['’]t|never) (?:write|save|send|modify)(?: anything| (?:any )?files?)?)$/i
function chatConfirmationOnly(text: string): boolean {
  const parts = text.split(/[。！\n;；，]|,(?!\d)|[.!](?=\s|$)/).map(s=>s.trim()).filter(Boolean)
  return parts.some(p=>acknowledgement.test(p)) && parts.every(p=>
    acknowledgement.test(p) || noChange.test(p) || (explicitChoice(p) && !asksForAction(p) &&
      !/(?:读取|打开|搜索|执行|运行|检查)|\b(?:read|open|inspect|search|run|execute)\b/i.test(p)))
}

export function choiceToolScope(text: string, pending: boolean): ChoiceToolScope {
  const request = plain(text)
  const noToolRequest = forbidsTools(request)
  if (pending && (asksForAction(request, noToolRequest) || (requestsChoice.test(request) && question.test(request)))) return 'review'
  if (noToolRequest || chatConfirmationOnly(request)) return 'none'
  return pending ? 'inspect' : undefined
}

export function allowedByChoice(scope: ChoiceToolScope, name: string): boolean {
  return !scope || (scope === 'inspect' && localReads.has(name))
}

const code = /\b[A-Za-z]{1,12}-[0-9]{1,12}(?:[./_-][A-Za-z0-9]+)*\b/g
const ids = (s:string) => [...new Set(s.match(code) ?? [])]

function plain(text: string): string {
  return text.replace(/^\s*>[^\n]*/gm,' ').replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|\x60[^\x60]*\x60|‘[^’]*’|(?<!\w)'[^']*'(?!\w)/g,' ')
}

function candidates(value: string): string[] {
  if (withdrawn.test(value)) return []
  return value.split(/[。！\n;；]|(?<=[.!])\s+/).flatMap(raw => {
    const clause = raw.trim().replace(/[.!]+$/,'').trim()
    if (clause.length > 300 || uncertain.test(clause)) return []
    if (closed.test(clause)) return [clause]
    const match = affirmative.exec(clause)
    if (!match) return []
    const target = match[1].replace(code,'').trim()
    if (!/[\p{Letter}\d]/u.test(target) || /^(?:不|没|暂|等|再|待|将|了|的$|吧$|再说|哪|什么)/.test(target)) return []
    return [clause]
  })
}

export function explicitChoice(text: string): boolean {
  return candidates(plain(text)).length > 0
}

export function asksForChoice(text: string): boolean {
  const request = plain(text)
  return requestsChoice.test(request) && question.test(request)
}

type Issue = { pending: boolean; wait: boolean; source: number }
const unnumbered = ''

/** Scan user messages in time order. Keep the latest state of each case,
 * never a single global "resolved" bit. No cutoff by message count: an old
 * unresolved case can still constrain a new action after minutes or weeks.
 * Data extracted here never leaves this process. */
export function pendingChoice(request: string, history: () => Iterable<string>, sources?: Set<number>, automatic = false): boolean {
  const current = plain(request)
  const asking = requestsChoice.test(current) && question.test(current)
  const action = asksForAction(current)
  if (!automatic && !asking && !action) return false
  const requested = ids(current)
  const issues = new Map<string,Issue>()
  let priorWait = false
  let position = -1
  const apply = (value: string, latest: boolean) => {
    position++
    const wait = waitForChoiceSignal(value)
    const revoke = withdrawn.test(value)
    const selections = candidates(value)
    const dispute = disputeSignal(value) && !closed.test(value.trim().replace(/[。.!！]+$/,''))
    // A conditional instruction to check for conflicts is not itself a report
    // of conflicting records. Do retain new assertions in the same turn.
    const reported = dispute && disputeSignal(value.replace(
      /(?:如果|如|若)(?:有|存在)(?:分歧|冲突)|(?:如果|若)[^。；，！？\n]{0,24}(?:不一致|有分歧|冲突|未定|未决定|没定)|\bif (?:there (?:is|are) )?(?:a )?(?:conflict|disagreement)s?\b|\bif (?:they|these|the [\w-]+) (?:still )?(?:disagree|conflict)\b/gi, ''))
    const cases = ids(value)
    const scope = cases.length ? cases : [...issues.keys()]
    if (reported) {
      for (const id of cases.length ? cases : [unnumbered]) {
        issues.set(id, { pending:true, source:position, wait:wait || priorWait || !!issues.get(id)?.wait })
      }
    }
    if (revoke || (wait && !latest && !(requestsChoice.test(value) && question.test(value)))) {
      for (const id of scope) {
        const issue = issues.get(id)
        if (issue) { issue.pending = true; issue.wait ||= wait }
      }
    }
    if (automatic && !latest && requestsChoice.test(value) && question.test(value)) {
      // A previously requested clarification still needs its owner's choice.
      // The scheduler's generic follow-up has no case ID or authority to pick.
      for (const id of scope) {
        const issue = issues.get(id)
        if (issue?.pending) issue.wait = true
      }
    }
    if (wait && !latest) priorWait = true
    if (reported || revoke || !selections.length) return
    for (const selection of selections) {
      const named = ids(selection)
      // A single clause spanning several references does not prove a
      // separate choice for each. Unqualified answers require one case.
      if (named.length > 1 || (!named.length && issues.size !== 1)) continue
      const id = named[0] ?? issues.keys().next().value
      if (id === undefined || (cases.length && !named.length && !cases.includes(id))) continue
      const issue = issues.get(id)
      if (issue) issue.pending = false
    }
  }
  for (const record of history()) apply(plain(record),false)
  apply(current,true)
  let found = false
  for (const [id, issue] of issues) {
    if (!issue.pending || (!asking && !issue.wait)) continue
    if (!id || !requested.length || requested.includes(id)) {
      found = true
      sources?.add(issue.source)
    }
  }
  return found
}

