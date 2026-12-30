'use strict'
// Offline rendering proposal. The caller must provide verified DecisionIndex
// selections and the existing rendered document. Never read any workspace files
// here. Evidence text, filenames and model prose do not supply action labels.
const actions = /上线|放行|交付|发货|出货|启用|启动|准入|放款|移交/gu
function explicitAction(request, citation) {
  if(!citation?.decision || !citation.adjacent || citation.verdictLanguage !== 'zh') return
  if(typeof request !== 'string' || request.length>24000) return
  const clean=[...citation.inputs,citation.output].reduce((s,n)=>s.replaceAll(n,' '),request)
  // Ignore unrelated operating constraints and decline negated decisions.
  if(/(?:不要|无需|禁止|不得|不必|不需|省略|不允许)[^。！？；\n]{0,60}(?:是否|与否|可否|能否|结论|判断|决定)/u.test(clean))return
  if(/(?:如果|假设|假如|示例|举例|例如|是否不|是否不可|是否不能|能否不|是否禁止)/u.test(clean))return
  const found = [...new Set(clean.match(actions) || [])]
  if(found.length!==1)return
  const verb=found[0]
  const question = new RegExp('(?:(?:是否(?:可(?:以)?|允许|能(?:够)?)?|能否|可否)'+verb+'|'+verb+'与否)(?=[、，。！？,.;；?\\s]|以及|及其|并(?:列出|说明|注明)|$)','u')
  if(question.test(clean))return verb
}
function render({request,citation,proof,selected,base}){
  const verb=explicitAction(request,citation)
  if(!verb || !proof || !Array.isArray(selected) || !Array.isArray(proof.sources))return base
  const {inputs}=citation
  if(inputs.length!==selected.length || inputs.length!==proof.sources.length || !selected.length)return base
  const rows=base.split('\n')
  if(rows.length!==selected.length+1)return base
  const checked=[]
  for(const [i,quote] of selected.entries()){
    const name=inputs[i]
    if(!quote || typeof quote!=='string' || proof.sources[i]?.name!==name ||
       /[\r\n\u2028\u2029]/u.test(quote) || rows[i]!=='- '+quote+' ['+name+']')return base
    // Keep each complete sentence verbatim and attach the name to its start.
    const sentences=quote.split(/(?<=[。！？])(?=[^。！？”’])/u).map(s=>s.trim()).filter(Boolean)
    if(!sentences.length)return base
    checked.push('- '+sentences.map(s=>'['+name+'] '+s).join(' '))
  }
  const sources=' '+inputs.map(n=>'['+n+']').join(' ')
  const final=rows.at(-1)
  if(!final.startsWith('- ') || !final.endsWith(sources))return base
  // A satisfied condition does not give permission to act. Preserve uncertainty.
  let text
  switch(proof.finding){
    case 'below_threshold': case 'failed_check': case 'incomplete':
      text='按所列条件，目前不可'+verb+'。'
      break
    case 'met':
      text='按所列依据，'+verb+'条件已满足，实际许可仍需确认。'
      break
    case 'missing_data': case 'conflict': case 'unknown':
      text='是否可'+verb+'仍待确认。'
      break
    default:return base
  }
  const formatted=checked.concat(final.slice(0,-sources.length)+' '+text+sources).join('\n')
  return formatted.length <= 16000 ? formatted : base
}
module.exports={explicitAction,render}
