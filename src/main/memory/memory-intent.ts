// Both automatic paths see an entire user message. A request to keep even
// part transient suppresses the whole suggestion. A negated action, such as
// "remember not to publish", can still be proposed for review.
const zhRefusal = /不要|不必|无需|不用|不想让你|不希望你|不允许|不许|不准|不得|禁止|别|勿/gu
const zhActions = [
  /^(?:(?:你|再|帮我|为我|主动|自动|继续|长期|永久)\s*){0,4}(?:记住|记下|记忆|牢记|(?:保存|保留|留存|记录)(?:这|本|此))/u,
  /^(?:把|将)[^。！？；，\n]{1,48}(?:记住|记下|牢记)/u,
  /^[^。！？；，\n]{0,48}(?:写入|记入|记到|存入|存到|添加|保存|录入|记录|放进|纳入|当作|作为|形成|创建|生成|保留|加入)[^。！？；，\n]{0,12}记忆/u
]
const enRefusal = /\b(?:do\s+not|don['’]?t|never|must\s+not|should\s+not|avoid|stop|no\s+need\s+to)\b/gi
const enActions = [
  /^(?:(?:ever|please|automatically|permanently|try\s+to|want\s+you\s+to)\s+){0,3}(?:remember(?:ing)?|memori[sz](?:e|ing))\b/i,
  /^(?:keep|retain|persist|store|save|record|learn)\s+(?:it|this|these|that|any(?:thing)?|my\s+(?:data|preferences?))\b/i,
  /^[^.!?;\n]{0,72}\b(?:save|store|add|write|record|keep|put|retain|commit)\b[^.!?;\n]{0,48}\bmemory\b/i
]
const temporary = [
  /(?:仅限|只限|仅供|只供|仅在|只在|仅用于|只用于)于?(?:当前|这次|本次|本轮|本|这轮)(?:对话|会话|聊天|任务)/u,
  /(?:当前|这次|本次|本轮|本)(?:对话|会话|聊天|任务)(?:专用|内有效)|不跨会话(?:保存|保留|使用)/u,
  /\b(?:this|the\s+current)\s+(?:session|chat|conversation|task)\s+only\b/i,
  /\bonly\s+(?:for|in|during)\s+(?:this|the\s+current)\s+(?:session|chat|conversation|task)\b/i
]

function refusesAction(text: string, refusal: RegExp, actions: RegExp[]): boolean {
  for (const match of text.matchAll(refusal)) {
    const start = match.index + match[0].length
    const clause = text.slice(start, start + 160).trimStart()
    if (actions.some(pattern => pattern.test(clause))) return true
  }
  return false
}

export function declinesAutomaticMemory(text: string): boolean {
  return temporary.some(pattern => pattern.test(text)) ||
    refusesAction(text, zhRefusal, zhActions) || refusesAction(text, enRefusal, enActions)
}
