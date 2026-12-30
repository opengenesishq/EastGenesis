import type { DecisionKind } from '../../shared/file-turn-receipt'

// Only a question from the current user can supply a subject. Never splice
// free text, numbers, source names or a model's answer into the verdict.
const actions = {
  上线: 'going live',
  放行: 'release',
  交付: 'delivery',
  发货: 'shipment',
  出货: 'dispatch',
  启用: 'activation',
  启动: 'starting',
  开工: 'starting work',
  准入: 'admission',
  移交: 'handover',
  放款: 'disbursement'
} as const

export type DecisionAction = keyof typeof actions
const english = new Map<string,DecisionAction>([
  ['go live','上线'],['be released','放行'],['be delivered','交付'],
  ['ship','发货'],['be shipped','发货'],['be dispatched','出货'],
  ['be activated','启用'],['start','启动'],['start work','开工'],
  ['be admitted','准入'],['be handed over','移交'],['be disbursed','放款']
])
const zhVerbs=Object.keys(actions).join('|')
const enVerbs=[...english.keys()].sort((a,b)=>b.length-a.length).join('|')
const negative=/(?:不要|无需|不得|禁止|不必|不需|别|省略|避免|不要再|不允许)[^。！？；\n]{0,48}(?:判断|评估|结论|决定|是否|能否|可否|与否)|\b(?:never|omit|avoid|without|do not|don't|must not)\b[^.?!;\n]{0,80}\b(?:decid\w*|determin\w*|evaluat\w*|judg\w*|conclu\w*|whether)\b/iu
const inverted=/(?:是否|能否|可否)(?:仍|还|暂时|暂|可以|可|能)?(?:不|未|无|禁止|拒绝)|\bwhether\b[^.?!;\n]{0,70}\b(?:not|never|cannot|can't|forbidden|disallowed|prohibited)\b/iu

export function declinesDecision(text:string):boolean {
  return negative.test(text) || inverted.test(text)
}

export function requestedAction(text:string):DecisionAction|undefined {
  if(declinesDecision(text) || /假设|假如|例如|举例|示例|\b(?:hypothetical|example|suppose|assuming)\b/iu.test(text))return
  const result=new Set<DecisionAction>()
  const zh=new RegExp('(?:(?:是否(?:可(?:以)?|能(?:够)?|允许|获准)|可否|能否)\\s*('+zhVerbs+')|('+zhVerbs+')与否)(?=[、，。！？,.;；?\\s]|以及|及其|并(?:说明|列出|注明)|$)','gu')
  for(const m of text.matchAll(zh))result.add((m[1]??m[2]) as DecisionAction)
  const en=new RegExp('\\bwhether\\s+(?:(?:the|a|an|this|our|these|that)\\s+)?(?:[a-z]+\\s+){0,4}(?:can|may|is allowed to|are allowed to)\\s+('+enVerbs+')(?=\\s*(?:[.,;?!]|$|now\\b|today\\b))','giu')
  for(const m of text.matchAll(en))result.add(english.get(m[1].toLowerCase())!)
  // A single finding cannot safely resolve multiple questions or alternatives.
  if(result.size!==1 || new RegExp('(?:'+zhVerbs+')(?:或(?:者)?|和|及|、|与|并)(?:'+zhVerbs+')','u').test(text) ||
    /\b(?:and|or)\s+(?:be\s+)?(?:ship|start|go live|release|deliver|dispatch|activate|admit|hand over|disburse)\w*\b/iu.test(text))return
  return [...result][0]
}

// The checked finding remains authoritative. This is a statement about the
// stated criteria, never evidence of approval, execution, or a new quantity.
export function actionVerdict(action:DecisionAction|undefined,kind:DecisionKind,lang:'zh'|'en',finding:string):string {
  if(!action || !Object.hasOwn(actions,action))return finding
  const label=actions[action]
  if(kind==='met')return lang==='zh'
    ? action+'条件符合要求，实际许可仍需确认。'
    : 'Requirements met for '+label+'. This finding does not grant authorization.'
  if(kind==='below_threshold' || kind==='incomplete' || kind==='failed_check')return lang==='zh'
    ? finding+' 目前不可'+action+'。'
    : finding+' The stated conditions do not permit '+label+' at present.'
  return lang==='zh'
    ? finding+' '+action+'条件仍待核实。'
    : finding+' Eligibility for '+label+' is still undetermined.'
}
