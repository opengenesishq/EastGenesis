// Exact, small count comparisons for a named subgroup. A total present
// cannot satisfy a rule about a qualified subset. Abstain when units, role,
// sign, precision, time frame, exceptions or the applicable rule are unclear.
interface CountCheck {
  observed:number
  threshold:number
  operator:'≥'|'≤'
  fits:boolean
  only:boolean
  subject:string
}
const numerals=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty']
const whole='(?:0|[1-9][0-9]{0,5}|'+numerals.join('|')+')'
function numberOf(text:string):number {
  return /^\d+$/u.test(text)?Number(text):numerals.indexOf(text.toLowerCase())
}
const constraint=new RegExp('^(?:at (least|most)) ('+whole+') ([a-z]{3,24}ed) ([a-z]{3,28}) (?:are (?:needed|required)|must (?:be present|attend|qualify|pass))(?: (?:to|for) [a-z ]{1,50})?\\.?$','i')
const excludeCounts=/[%％~≈+−-]|[.,]\d|至少|不少于|不超过|仅限于|总计约|过去|此前|无效|临时|未持|尚未|去年|预计|可能|原先|预估|或者|需要复核|尚需|\b(?:unless|except|may|could|previous|formerly|last|tomorrow|expected|not|no|approximately|about|between|nearly|expired|invalid|unlicensed|untrained|conditional|provisional|either|or|if|excluding|used to|another|plus|future|less than|fewer than|more than|of whom|additional|at most|at least)\b/iu
function singular(role:string):string {
  return role.endsWith('s')&&!role.endsWith('ss') ? role.slice(0,-1) : role
}
function verifiedCount(record:string,rule:string):CountCheck|undefined {
  if(record.length>360||rule.length>220||excludeCounts.test(record))return
  const independent=/\.\s+no other (?:conditions?|requirements?) (?:appl(?:y|ies)|is needed|are needed)\.?$/iu
  const only=independent.test(rule)
  const sentences=rule.replace(independent,'').trim().toLowerCase().split(/\.\s+/u)
  if(sentences.length>1 && (only||sentences.length!==2||
      !/^[a-z ]{1,50} (?:leads?|coordinates?|is responsible for|manages?|will arrange|is assigned to) [a-z ]{1,60}\.?$/u.test(sentences[1])))return
  const ruleMatch=constraint.exec(sentences[0])
  if(!ruleMatch)return
  const [,direction,limit,qualifier,role]=ruleMatch
  const checks:number[]=[]
  const clauses=record.toLowerCase().split(/[.;!]\s*|,\s+|\s+but\s+/u).filter(Boolean)
  const subject=singular(role)
  if(clauses.length>3 || !/^[a-z]+$/u.test(subject))return
  const exact=new RegExp('^(?:only )?('+whole+') '+subject+'s?(?: members?)? (?:are|is) '+qualifier+'(?: today)?$','u')
  const before=new RegExp('^(?:only )?('+whole+') '+qualifier+' '+subject+'s?(?: members?)? (?:attended|arrived|are present|are available)(?: today)?$','u')
  const subset=new RegExp('^only ('+whole+') (?:are|is) '+qualifier+'(?: today)?$','u')
  const group=new RegExp('^('+whole+') '+subject+'s?(?: members?)? (?:attended|arrived|are present|are available)(?: today)?$','u')
  // A pronoun such as "only four hold a licence" belongs to the previous
  // role only when the prior clause names one group and no other entity.
  const credentials:Record<string,string>={licensed:'licen[cs]e',certified:'certificat(?:e|ion)',registered:'registration',accredited:'accreditation'}
  const document=Object.hasOwn(credentials,qualifier)?credentials[qualifier]:undefined
  const holders=document&&new RegExp('^(?:only )?('+whole+') (?:hold|holds|have|has) (?:a |an )?(?:valid |current )?'+document+'s?(?: today)?$','u')
  let total:number|undefined
  for(const [i,clause] of clauses.entries()){
    const arrived=group.exec(clause)
    if(i===0&&arrived){total=numberOf(arrived[1]);continue}
    const match=exact.exec(clause)??before.exec(clause)??
      (i===1&&total!==undefined ? subset.exec(clause)??(holders?holders.exec(clause):null) : null)
    if(match){checks.push(numberOf(match[1]));continue}
    // A lower bound is already proven by the first explicit positive count.
    // A later pending action does not subtract a qualified person. Never use
    // that reasoning for an upper bound or an undisclosed second criterion.
    if(only && direction==='least' && i>0 && checks[0]>=numberOf(limit) &&
      /^[a-z ]{1,55} (?:needs?|requires?|awaits?) [a-z ]{3,42}$/u.test(clause))continue
    return
  }
  if(checks.length!==1||checks[0]<0||(total!==undefined&&checks[0]>total))return
  const threshold=numberOf(limit),observed=checks[0]
  if(threshold<0)return
  const min=direction==='least'
  return {threshold,observed,operator:min?'≥':'≤',only,subject:qualifier+' '+role,fits:min?observed>=threshold:observed<=threshold}
}
function chineseCount(observed:string,rule:string):CountCheck|undefined {
  if(observed.length>180 || rule.length>120)return
  const required=/^(?:要求|规定|必须|需|需要|至少需要)?(至少|不少于|最多|不超过)\s*([1-9]\d{0,5})\s*[名位个]?(持证|合格|注册|认证|受训|在岗)([\p{Script=Han}]{2,8}?)(?:到场|在场|上岗|到岗|出席|方可开工|才能开工)?[。！.]?$/u.exec(rule)
  if(!required)return
  const [,direction,minimum,attribute,role]=required
  // The rule captures only Han characters, so it is safe to reuse as a token.
  const direct=new RegExp('^(?:仅有|只有|共|有|仅)?\\s*(0|[1-9]\\d{0,5})\\s*[名位个]?'+attribute+role+'(?:在场|到场|出席|到岗|上岗)?[。.]?$','u')
  const subset=new RegExp('^(?:共|共有|有)?\\s*([1-9]\\d{0,5})\\s*[名位个]?'+role+'(?:到场|在场|出席|上岗|到岗)[，,。]\\s*(?:其中)?(?:仅有|有|只有|仅)?\\s*(0|[1-9]\\d{0,5})\\s*[名位人]?(?:已)?'+attribute+'[。.]?$','u')
  const group=subset.exec(observed)
  if(group && Number(group[2])>Number(group[1]))return
  const value=Number(group?.[2]??direct.exec(observed)?.[1])
  if(!Number.isSafeInteger(value))return
  const min=direction==='至少'||direction==='不少于',threshold=Number(minimum)
  return {threshold,observed:value,operator:min?'≥':'≤',only:false,subject:attribute+role,
    fits:min?value>=threshold:value<=threshold}
}

export function checkDecisionCount(texts:string[]):CountCheck|undefined {
  if(texts.length!==2)return
  return verifiedCount(texts[0],texts[1])??verifiedCount(texts[1],texts[0])??
    chineseCount(texts[0],texts[1])??chineseCount(texts[1],texts[0])
}
