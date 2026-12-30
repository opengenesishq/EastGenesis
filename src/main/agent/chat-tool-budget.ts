import type { ChatMessage } from '../openAiEngineTypes'
import type { ToolDefinition } from './tools/tool-types'
import { decideTaskStrategyTool } from '../task/task-strategy'

const groups: Array<[RegExp, string[]]> = [
  [/报表|表格|xlsx|excel|spreadsheet/i, ['create_spreadsheet', 'artifact_register']],
  [/幻灯片|演示文稿|ppt|presentation/i, ['create_presentation', 'artifact_register']],
  [/文档|报告|word|docx/i, ['create_document', 'artifact_register']],
  [/pdf/i, ['create_pdf', 'artifact_register']],
  [/审批|修改文档|修订|office/i, ['inspect_office_artifact', 'plan_office_revision', 'revise_office_artifact']],
  [/调研|联网|搜索网页|浏览器|https?:|browser|web_search/i, ['web_search', 'browser_read', 'browser_navigate', 'browser_screenshot']],
  [/\bgit\b|提交|分支|合并|推送|拉取请求|commit|pull request/i,
    ['git_status', 'git_diff', 'git_stage', 'git_commit', 'git_push', 'git_create_pr']],
  [/技能|skill/i, ['list_skills', 'load_skill', 'run_skill']],
  [/记忆|memory/i, ['memory_search', 'memory_add']],
  [/多.?agent|派发|子任务|规划|计划|拆分|编排|genesis/i,
    ['task_decompose', 'genesis_orchestrate', 'task_dispatch_dag']],
  [/mcp/i, ['mcp_discover', 'mcp_call_tool']],
  [/测试|运行命令|编译|build|\btest\b/i, ['bash']],
  [/编辑|修改|修复|重构|fix|edit/i, ['view', 'get_dependencies', 'search_replace']]
]
const common = ['read_file', 'search_code', 'view', 'get_dependencies', 'search_replace', 'list_dir',
  'find_file', 'bash', 'write_file', 'search_symbol', 'artifact_register', 'git_status', 'git_diff']

/** Offer unchanged tool schemas, never grant execution rights. Use only when
 * all tools would crowd out the active turn even after reclaiming history. */
export function fitChatTools(
  tools: ToolDefinition[], active: ChatMessage[], strategy: unknown, budget: number, declared: boolean
): ToolDefinition[] {
  const content = active[0]?.content
  const text = Array.isArray(content) ? content.map(part => part.text).join(' ') : String(content ?? '')
  const names = new Set<string>()
  for (const message of active) {
    for (const call of message.tool_calls ?? []) {
      const fn = call.function as { name?: string } | undefined
      if (fn?.name) names.add(fn.name)
    }
  }
  for (const tool of tools) if (text.includes(tool.function.name)) names.add(tool.function.name)
  for (const [pattern, related] of groups) if (pattern.test(text)) for (const name of related) names.add(name)
  for (const name of common) names.add(name)
  const byName = new Map(tools.map(tool => [tool.function.name, tool]))
  const chosen = new Set<string>()
  let remaining = budget
  for (const name of names) {
    const tool = byName.get(name)
    if (!tool || !decideTaskStrategyTool(strategy, name, {}).allow) continue
    const serialized = JSON.stringify(tool) + ','
    const cost = declared ? Buffer.byteLength(serialized) : Math.ceil(serialized.length / 3)
    if (cost > remaining) continue
    remaining -= cost
    chosen.add(name)
  }
  return tools.filter(tool => chosen.has(tool.function.name))
}
