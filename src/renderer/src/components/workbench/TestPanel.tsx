import { PanelHeader, PanelRefresh } from './PanelHeader'
import { EGActionIcon, EGButton } from '../../design-system'
import { FlaskConical } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import type {
  ProjectTestRunResult
} from '../../../../shared/types'
import { useT } from '../../i18n'
import { useProjectTests, type ProjectTestOutputStream } from './useProjectTests'

export default function TestPanel(): React.JSX.Element {
  const t = useT()
  const tests = useProjectTests()
  const commandMissing = !!tests.result && !tests.commands.some(command => command.id === tests.result?.commandId)

  return (
    <div className="test-panel" data-project-test-panel>
      <PanelHeader title={t('projectTestsTitle')} subtitle={t('projectTestsSubtitle')}>
        <PanelRefresh label={t('projectTestsRefresh')} loading={tests.loading} loadingLabel={t('projectTestsLoading')}
          disabled={!tests.activeId || tests.runningHere} onClick={() => void tests.refresh()} />
        {tests.runningHere && !tests.finalizing && (
          <EGButton
            variant="ghost" size="sm" type="button"
            icon={<EGActionIcon name="stop" />}
            aria-label={t('projectTestsCancel')}
            title={t('projectTestsCancel')}
            aria-busy={tests.cancelPending}
            disabled={!tests.canCancel}
            onClick={() => void tests.cancel()}
          />
        )}
      </PanelHeader>

      {tests.error && <div className="notice notice-error test-panel-notice" role="alert">{tests.error}</div>}
      <div className="test-panel-body">
        <section className="test-command-section" aria-label={t('projectTestsCommands')}>
          <div className="test-section-label">{t('projectTestsCommands')}</div>
          {!tests.activeId && <TestEmpty icon text={t('projectTestsNoSession')} />}
          {tests.activeId && tests.loading && <TestEmpty icon text={t('projectTestsLoading')} />}
          {tests.activeId && !tests.loading && tests.commands.length === 0 && <TestEmpty icon text={t('projectTestsEmpty')} />}
          {tests.commands.length > 0 && (
            <div className="test-command-list">
              {tests.commands.map((command) => {
                const running = tests.runningCommandId === command.id
                return (
                  <div className="test-command-row" key={command.id} data-project-test-command={command.source}>
                    <div className="test-command-copy">
                      <strong>{command.label}</strong>
                      <span>{command.source}{command.default ? ` · ${t('projectTestsDefault')}` : ''}</span>
                    </div>
                    <EGButton
                      variant="ghost" size="sm" type="button"
                      icon={<EGActionIcon name={running ? 'loading' : 'run'} />}
                      aria-label={`${t('projectTestsRun')}: ${command.label}`}
                      title={running ? t('projectTestsRunning') : t('projectTestsRun')}
                      aria-busy={running}
                      disabled={Boolean(tests.runningCommandId)}
                      onClick={() => void tests.run(command)}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="test-result-section" aria-label={t('projectTestsOutput')}>
          <div className="test-section-label">{t('projectTestsOutput')}</div>
          {!tests.result && <TestEmpty text={t(tests.runningHere
            ? (tests.finalizing ? 'projectTestsFinalizing' : tests.cancelPending ? 'projectTestsStopping' : 'projectTestsRunning')
            : tests.otherOutcome === 'cancelled' ? 'projectTestStatus_cancelled'
              : tests.otherOutcome ? 'projectTestsCheckOrigin' : 'projectTestsNoResult')} />}
          {tests.result && (tests.stale || commandMissing) && <div role="status" className="notice notice-info">
            {t(commandMissing ? 'projectReviewCommandChanged' : 'projectReviewTestsStale')}
          </div>}
          {tests.result && <TestResult result={tests.result} stream={tests.stream} onStream={tests.setStream}
            stale={tests.stale || commandMissing || Boolean(tests.error)} />}
        </section>
      </div>
    </div>
  )
}

function TestResult(props: {
  result: ProjectTestRunResult
  stale: boolean
  stream: ProjectTestOutputStream
  onStream(stream: ProjectTestOutputStream): void
}): React.JSX.Element {
  const t = useT()
  const { result, stream, onStream } = props
  const output = stream === 'stdout' ? result.stdout : result.stderr
  // Keep the exit code and output even when the record is no longer usable.
  const uncertain = result.status === 'passed' && (props.stale || result.exitCode !== 0 ||
    !!result.evidenceError || !result.evidenceId || result.evidenceId !== result.runId)
  const status = uncertain ? 'unverified' : result.status
  return (
    <div className="test-result" data-project-test-result={result.status} data-project-test-validity={status}>
      <div className="test-result-summary">
        <span className={`test-status test-status-${status}`}>{t(`projectTestStatus_${status}`)}</span>
        <bdi>{result.label}</bdi>
        <span>{t('projectTestsDuration')}: {formatDuration(result.durationMs)}</span>
        <span>{t('projectTestsExitCode')}: {result.exitCode ?? '-'}</span>
      </div>
      {result.status === 'passed' && <div className="test-evidence" role="status">
        {t('projectTestScope')}
      </div>}
      {(result.evidenceId || result.workflowArtifactId) && (
        <div className="test-evidence" data-project-test-evidence>
          <span>{t('projectTestsEvidence')}</span>
          {result.evidenceId && <code>{result.evidenceId}</code>}
          {result.workflowArtifactId && <code>Artifact: {result.workflowArtifactId}</code>}
          {result.workflowEvidenceId && <code>Evidence: {result.workflowEvidenceId}</code>}
          {result.workflowAcceptanceId && <code>Acceptance: {result.workflowAcceptanceId}</code>}
        </div>
      )}
      {result.evidenceError && (
        <div className="notice notice-error test-evidence-error" role="alert">
          <strong>{t('projectTestsEvidenceFailed')}</strong>
          <span>{result.evidenceError}</span>
        </div>
      )}
      <div className="test-output-tabs" role="tablist" aria-label={t('projectTestsOutput')}>
        {(['stdout', 'stderr'] as const).map((name) => (
          <EGButton bare
            id={`project-test-output-tab-${name}`}
            type="button"
            role="tab"
            aria-selected={stream === name}
            aria-controls="project-test-output-panel"
            tabIndex={stream === name ? 0 : -1}
            className={stream === name ? 'test-output-tab-active' : ''}
            key={name}
            onClick={() => onStream(name)}
            onKeyDown={(event) => handleOutputTabKeyDown(event, name, onStream)}
          >
            {t(name === 'stdout' ? 'projectTestsStdout' : 'projectTestsStderr')}
          </EGButton>
        ))}
      </div>
      <pre id="project-test-output-panel" className="test-output" role="tabpanel"
        aria-labelledby={`project-test-output-tab-${stream}`}>{output || t('projectTestsOutputEmpty')}</pre>
    </div>
  )
}

function handleOutputTabKeyDown(
  event: KeyboardEvent<HTMLButtonElement>,
  current: ProjectTestOutputStream,
  onStream: (stream: ProjectTestOutputStream) => void
): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const next: ProjectTestOutputStream = event.key === 'ArrowLeft' || event.key === 'Home' ? 'stdout' : 'stderr'
  onStream(next)
  requestAnimationFrame(() => document.getElementById(`project-test-output-tab-${next}`)?.focus())
}

function TestEmpty({ text, icon = false }: { text: string; icon?: boolean }): React.JSX.Element {
  return (
    <div className="test-empty">
      {icon && <FlaskConical size={18} aria-hidden="true" />}
      <span>{text}</span>
    </div>
  )
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1_000) return `${durationMs} ms`
  if (durationMs < 60_000) return `${(durationMs / 1_000).toFixed(1)} s`
  return `${Math.floor(durationMs / 60_000)}m ${Math.round((durationMs % 60_000) / 1_000)}s`
}
