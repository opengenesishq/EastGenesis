import { PanelBack, PanelHeader } from './PanelHeader'
import { EGButton, EGInput } from '../../design-system'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import { useT } from '../../i18n'
import { SquareTerminal } from 'lucide-react'
import { PanelToggle } from '../PanelToggle'
import TerminalViewport from './TerminalViewport'
import { workspaceTerminalContextKey, workspaceTerminalMatches } from '../../store/terminal-actions'

export default function TerminalPanel({ workspaceMode = false, active = true, presented = true, onReturn }: {
  workspaceMode?: boolean
  active?: boolean
  presented?: boolean
  onReturn?: () => void
}): React.JSX.Element {
  const t = useT()
  const activeId = useStore((s) => s.activeId)
  const zh = useStore((s) => s.settings.language === 'zh')
  const workspaceContextKey = useStore(workspaceTerminalContextKey)
  const dockOpen = useStore((s) => s.workbench.terminalDockOpen || s.workbench.activePanelId === 'terminal')
  const visible = active && dockOpen
  const { terminal, terminalBuffer, terminalError, terminalLoading } = useStore((s) => s.workbench)
  const startTerminal = useStore((s) => s.startTerminal)
  const sendInput = useStore((s) => s.sendTerminalInput)
  const closeTerminal = useStore((s) => s.closeTerminal)
  const closePanel = useStore((s) => s.closeTerminalPanel)
  const [command, setCommand] = useState('')
  const scrollRef = useRef<HTMLPreElement>(null)
  const previousContext = useRef({ workspaceMode, key: workspaceContextKey })

  useEffect(() => {
    if (!active) return
    const changedWorkspace = workspaceMode && previousContext.current.workspaceMode
      && previousContext.current.key !== workspaceContextKey
    previousContext.current = { workspaceMode, key: workspaceContextKey }
    setCommand('')
    useStore.setState((state) => ({ workbench: {
      ...state.workbench, terminalScope: workspaceMode ? 'workspace' : 'task',
      ...(workspaceMode && !workspaceTerminalMatches(state, state.workbench.terminal)
        ? { terminal: undefined, terminalBuffer: '', terminalError: undefined, terminalLoading: false } : {})
    } }))
    // Editing a directory must only unbind old input; do not open a picker for every keystroke.
    if (!changedWorkspace && (activeId || workspaceMode) && visible) void startTerminal()
  }, [active, activeId, visible, workspaceMode, workspaceContextKey, startTerminal])

  const boundTerminal = terminal && (workspaceMode ? workspaceTerminalMatches(useStore.getState(), terminal) : terminal.sessionId === activeId) ? terminal : undefined
  const ready = Boolean(boundTerminal && !boundTerminal.exit && !terminalLoading)
  const emptyOutput = terminalLoading ? t('terminalStarting')
    : !boundTerminal ? t('terminalNotStarted')
      : boundTerminal.exit ? t('terminalExited') : t('terminalEmpty')

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [terminalBuffer])

  const runCommand = async (): Promise<void> => {
    const text = command.trim()
    if (!text || !ready) return
    setCommand('')
    await sendInput(`${text}\n`)
  }

  return (
    <div className="terminal-panel">
      <PanelHeader title={t('terminalPanelTitle')} icon={<SquareTerminal size={14} aria-hidden="true" />}
        leading={onReturn && <PanelBack zh={zh} onClick={onReturn} />}
        subtitle={boundTerminal?.executionEnvironment?.kind === 'wsl' ? `WSL2 · ${boundTerminal.executionEnvironment.distribution} · ${boundTerminal.executionEnvironment.guestCwd}` : boundTerminal ? boundTerminal.cwd : emptyOutput}>
        <EGButton variant="ghost" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={terminalLoading} onClick={() => void startTerminal()}>
          {terminalLoading ? t('loadingDiff') : t('terminalRestart')}
        </EGButton>
        {boundTerminal && (
          <EGButton variant="ghost" size="sm" type="button" className="btn btn-ghost btn-sm" onClick={() => void closeTerminal()}>
            {t('terminalStop')}
          </EGButton>
        )}
        {!onReturn && <PanelToggle edge="bottom" expanded label={t('collapseBottomPanel')} onClick={closePanel} />}
      </PanelHeader>

      {terminalError && <div className="notice notice-error terminal-notice">{terminalError}</div>}
      {boundTerminal?.fallbackReason && (
        <div className="notice notice-info terminal-notice">{boundTerminal.fallbackReason}</div>
      )}

      {boundTerminal?.backend === 'pty' ? <TerminalViewport terminal={boundTerminal} active={visible && presented} /> : <>
      <pre ref={scrollRef} className="terminal-output">
        {(boundTerminal ? terminalBuffer : '') || emptyOutput}
      </pre>

      <div className="terminal-input-row">
        <EGInput bare
          className="input terminal-input"
          aria-label={t('terminalCommandPlaceholder')}
          value={command}
          disabled={!ready}
          placeholder={boundTerminal?.exit ? t('terminalExited') : t('terminalCommandPlaceholder')}
          onChange={(e) => setCommand(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
              e.preventDefault()
              void runCommand()
            }
          }}
        />
        <EGButton variant="primary" type="button" className="btn btn-primary" disabled={!command.trim() || !ready} onClick={() => void runCommand()}>
          {t('terminalRun')}
        </EGButton>
      </div>
      </>}
    </div>
  )
}
