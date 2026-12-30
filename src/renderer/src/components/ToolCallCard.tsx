import { EGButton } from '../design-system'
import { useId, useState } from 'react'
import { Bot, FilePenLine, FileSearch, Globe2, ListChecks, SquareTerminal, Wrench } from 'lucide-react'
import type { AssistantBlock } from '../../../shared/types'
import { useStore, type ToolResultInfo } from '../store'
import { useT } from '../i18n'
import DiffView from './DiffView'
import { desktopToolCard } from './desktop-assist/approval'
import { DisclosureChevron } from './DisclosureChevron'

type ToolUseBlock = Extract<AssistantBlock, { type: 'tool_use' }>

const RESULT_PREVIEW_CHARS = 4000

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function toolSummary(
  name: string,
  input: Record<string, unknown>,
  t: (key: string) => string
): string {
  switch (name) {
    case 'bash':
    case 'Bash':
      return str(input.command)
    case 'read_file':
    case 'write_file':
    case 'edit_file':
    case 'list_dir':
      return str(input.path)
    case 'view':
    case 'search_replace':
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return str(input.file_path) || str(input.notebook_path)
    case 'Glob':
    case 'Grep':
      return str(input.pattern)
    case 'WebFetch':
    case 'WebSearch':
      return str(input.url) || str(input.query)
    case 'Task':
    case 'Agent':
      return str(input.description)
    case 'TodoWrite':
      return t('updateTodoList')
    default: {
      try {
        const json = JSON.stringify(input)
        return json === '{}' ? '' : json
      } catch {
        return ''
      }
    }
  }
}

function ToolIcon({ name }: { name: string }): React.JSX.Element {
  const Icon = name === 'Bash' || name === 'bash' ? SquareTerminal
    : ['Read', 'Glob', 'Grep', 'read_file', 'view', 'list_dir'].includes(name) ? FileSearch
    : isWorkspaceMutationTool(name) ? FilePenLine
    : name === 'TodoWrite' ? ListChecks
    : name === 'Task' || name === 'Agent' ? Bot
    : name.startsWith('WebFetch') || name.startsWith('WebSearch') ? Globe2 : Wrench
  return <Icon size={15} className="tool-icon" aria-hidden="true" />
}

function TodoList({ input }: { input: Record<string, unknown> }): React.JSX.Element | null {
  const todos = Array.isArray(input.todos) ? input.todos : []
  if (todos.length === 0) return null
  return (
    <ul className="todo-list">
      {todos.map((raw, i) => {
        const t = asRecord(raw)
        const status = str(t.status)
        const mark = status === 'completed' ? '✓' : status === 'in_progress' ? '◐' : '○'
        return (
          <li key={i} className={`todo-item todo-${status || 'pending'}`}>
            <span className="todo-mark">{mark}</span>
            {str(t.content) || str(t.subject)}
          </li>
        )
      })}
    </ul>
  )
}

function ToolBody({ block, decisionText }: { block: ToolUseBlock; decisionText?: string }): React.JSX.Element {
  const input = asRecord(block.input)
  switch (block.name) {
    case 'bash':
    case 'Bash':
      return <pre className="code-block">{str(input.command)}</pre>
    case 'Edit':
      return (
        <DiffView filePath={str(input.file_path)} oldText={str(input.old_string)} newText={str(input.new_string)} />
      )
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? input.edits : []
      return (
        <div>
          {edits.map((raw, i) => {
            const e = asRecord(raw)
            return (
              <DiffView
                key={i}
                filePath={i === 0 ? str(input.file_path) : undefined}
                oldText={str(e.old_string)}
                newText={str(e.new_string)}
              />
            )
          })}
        </div>
      )
    }
    case 'Write':
    case 'write_file':
      if (block.name === 'write_file' && input.content && typeof input.content === 'object') {
        return decisionText ? <pre className="code-block" data-decision-text>{decisionText}</pre> :
          <pre className="code-block">{JSON.stringify(input.content, null, 2)}</pre>
      }
      return <DiffView filePath={str(block.name === 'Write' ? input.file_path : input.path)} oldText="" newText={str(input.content)} />
    case 'TodoWrite':
      return <TodoList input={input} />
    default: {
      let json = ''
      try {
        json = JSON.stringify(input, null, 2)
      } catch {
        json = String(block.input)
      }
      return <pre className="code-block">{json}</pre>
    }
  }
}

function isWorkspaceMutationTool(name: string): boolean {
  return ['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'write_file', 'edit_file', 'search_replace'].includes(name)
}

// Only the structured permission receipt can attribute a refusal to the user.
function toolStatus(result: ToolResultInfo | undefined, running: boolean) {
  if (!result) return running ? 'running' : 'pending'
  if (result.effectStatus === 'waiting_reconciliation') return 'reconciliation'
  const outcome = result.permissionOutcome
  if (result.isError && result.effectStatus === 'abandoned' && outcome && !outcome.auditWriteFailed) {
    if (outcome.finalDecision === 'denied' && outcome.reasonKind === 'user-denied' &&
        outcome.source === 'user' && outcome.userDecision === 'deny') return 'denied'
    if (outcome.finalDecision === 'denied' || outcome.finalDecision === 'not-authorized') {
      if (outcome.reasonKind === 'authorization-lost') return 'expired'
      if (outcome.reasonKind === 'runtime-interrupted') return 'interrupted'
      if (outcome.reasonKind === 'policy') return 'policy'
      return 'unauthorized'
    }
  }
  return result.isError ? 'error' : 'done'
}

function previewableWrite(block: ToolUseBlock, result: ToolResultInfo | undefined, path: string): boolean {
  if (block.name !== 'write_file' || !result || result.isError || result.effectStatus !== 'confirmed') return false
  if (result.permissionOutcome && (result.permissionOutcome.finalDecision !== 'allowed' || result.permissionOutcome.auditWriteFailed)) return false
  // The preview service also checks containment and file type on every click.
  return !/[:\u0000-\u001f]/.test(path) && path.split(/[/\\]/).every(part => part && part !== '..') &&
    /\.(?:svg|png|jpe?g|webp|md|markdown|json|tsv|csv|txt|text|log|pdf|docx|pptx|xlsx)$/i.test(path)
}

export default function ToolCallCard({
  sessionId,
  block,
  result,
  running
}: {
  sessionId?: string
  block: ToolUseBlock
  result?: ToolResultInfo
  running: boolean
}): React.JSX.Element {
  const t = useT()
  const zh = useStore((s) => s.settings.language === 'zh')
  const awaitingApproval = useStore((state) => Boolean(!result && sessionId && block.id &&
    state.sessions[sessionId]?.pendingPermissions.some(request => request.toolUseId === block.id)))
  const bodyId = useId()
  const resultId = useId()
  const [expanded, setExpanded] = useState(false)
  const [showFullResult, setShowFullResult] = useState(false)
  const input = asRecord(block.input)
  const desktop = desktopToolCard(block.name,input,result?.isError ? undefined : result?.content,zh)
  const summary = desktop?.summary ?? toolSummary(block.name, input, t)

  const status = awaitingApproval ? 'approval' : toolStatus(result, running)
  const waitingReconciliation = status === 'reconciliation'
  const reviewDesktop = desktop?.needsReview && status === 'done'
  const statusLabel = {
    approval: t('awaitingApproval'),
    running: t('statusRunning'), pending: t('toolPending'), reconciliation: t('toolWaitingReconciliation'),
    done: reviewDesktop ? (zh?'待核对':'Verify') : t('toolDone'), error: t('toolFailed'), denied: t('toolDeclined'), expired: t('toolAuthorizationLost'),
    policy: t('toolPolicyBlocked'), unauthorized: t('toolNotAuthorized'), interrupted: t('toolInterrupted')
  }[status]
  const name = desktop?.name ?? (block.name === 'write_file' ? t('toolWriteFile') : block.name === 'read_file' ? t('toolReadFile') : block.name)
  const showPreview = Boolean(sessionId) && previewableWrite(block, result, summary)

  const resultText = result?.content ?? ''
  const longResult = resultText.length > RESULT_PREVIEW_CHARS
  const displayResult = longResult && !showFullResult ? resultText.slice(0, RESULT_PREVIEW_CHARS) : resultText

  return (
    <div className={`tool-card tool-${status}`}>
      <div className="tool-card-heading">
        <EGButton bare aria-expanded={expanded} aria-controls={expanded ? bodyId : undefined}
          className="tool-header" onClick={() => setExpanded((value) => !value)}>
          <DisclosureChevron expanded={expanded} className="tool-chevron disclosure-muted" />
          <ToolIcon name={block.name} />
          <span className="tool-name" title={block.name}>{name}</span>
          {summary && <span className="tool-summary" title={isWorkspaceMutationTool(block.name) ? summary : undefined}>{summary}</span>}
          <span className={`tool-status tool-status-${reviewDesktop ? 'reconciliation' : status}`}>
            {status === 'running' && <span className="spinner" />}
            {statusLabel}
          </span>
        </EGButton>
        {showPreview && (
          <EGButton variant="ghost" size="sm" type="button" className="tool-preview"
            aria-label={t('toolPreviewCurrent', { path: summary })}
            onClick={() => {
              const state = useStore.getState()
              if (sessionId && state.activeId === sessionId && !state.showNewSession) state.openPanel('preview', { path: summary })
            }}>
            {t('preview')}
          </EGButton>
        )}
      </div>
      {expanded && (
        <div id={bodyId} className="tool-body">
          {sessionId && isWorkspaceMutationTool(block.name) && (
            <EGButton variant="ghost" size="sm" className="btn btn-ghost btn-sm tool-workspace-diff"
              onClick={() => {
                const state = useStore.getState()
                if (state.activeId === sessionId && !state.showNewSession) void state.openDiffPanel()
              }}>
              {t('openWorkspaceDiff')}
            </EGButton>
          )}
          <ToolBody block={block} decisionText={!result?.isError && result?.effectStatus==='confirmed' ? result.decisionText : undefined} />
          {result && (
            <div className={`tool-result ${waitingReconciliation ? 'tool-result-reconciliation' : status === 'error' ? 'tool-result-error' : ''}`}>
              <div className="tool-result-label">
                {waitingReconciliation
                  ? t('toolReconciliationOutput')
                  : status === 'error'
                    ? t('errorOutput')
                    : result.isError ? statusLabel : t('output')}
              </div>
              <pre className="code-block" id={resultId}>{displayResult || t('noOutput')}</pre>
              {longResult && (
                <EGButton variant="text" size="sm" icon={<DisclosureChevron expanded={showFullResult} />}
                  aria-expanded={showFullResult} aria-controls={resultId}
                  onClick={() => setShowFullResult((value) => !value)}>
                  {showFullResult ? (zh ? '收起输出' : 'Collapse output') : t('showAllChars', { n: resultText.length })}
                </EGButton>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
