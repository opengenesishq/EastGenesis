import type { AnthropicMessagesRequest, AnthropicMessagesTool } from '../anthropicMessagesAdapter'
import { measureNativeRequest } from '../model/native-request-cost'

// Only the optional tool catalogue may shrink. Keep the actual adapter body,
// original system, output limit, history (including all tool pairs), named
// tools and linked observations. Leave any genuine overflow to the final gate.
export function fitMessageTools(
  request: AnthropicMessagesRequest, instruction: string, limit: number,
  wire: (request: AnthropicMessagesRequest) => unknown
): AnthropicMessagesRequest {
  const tools = request.tools
  if (!tools?.length || tools.length===1 || !Number.isSafeInteger(limit) || limit<=0) return request
  if (measureNativeRequest(wire(request),true).total<=limit) return request
  // An adapter-specific forced choice must remain valid in its own protocol.
  if (request.extraBody?.tool_choice || request.extraBody?.toolConfig) return request
  const required = new Set(tools.filter(t=>instruction.includes(t.name)).map(t=>t.name))
  for (const message of request.messages) {
    if (Array.isArray(message.content)) for (const part of message.content) {
      if (part.type==='tool_use') required.add(part.name)
    }
  }
  const priority = new Set<string>()
  if (/写|保存|生成|导出|创建|\b(?:write|save|export|create)\b/i.test(instruction)) priority.add('write_file')
  if (/修复|修改|替换|改动|\b(?:replace|edit|fix|change)\b/i.test(instruction)) priority.add('search_replace')
  for (const name of ['read_file','write_file','list_dir','search_code','find_file','view','search_replace']) priority.add(name)
  const rank = [...priority]
  const order = (tool:AnthropicMessagesTool) => priority.has(tool.name) ? rank.indexOf(tool.name) : rank.length
  const others = tools.filter(t=>!required.has(t.name)).sort((a,b)=>order(a)-order(b))
  const candidate = (count:number) => {
    const selected = new Set(others.slice(0,count))
    return { ...request, tools:tools.filter(t=>required.has(t.name)||selected.has(t)) }
  }
  // Search actual serialized sizes, including model-specific schema wrappers.
  // Never silently turn an action into a text-only reply.
  let low = required.size ? 0 : 1
  let high = others.length - 1
  let best = request
  while (low<=high) {
    const count = Math.floor((low+high)/2)
    const attempt = candidate(count)
    if (measureNativeRequest(wire(attempt),true).total<=limit) {
      best = attempt
      low = count+1
    } else high = count-1
  }
  return best
}
