export type ProjectTestCommandSource = 'package-script' | 'pytest' | 'cargo' | 'go' | 'gradle'

export interface ProjectTestCommand {
  id: string
  label: string
  source: ProjectTestCommandSource
  default: boolean
}

export interface ProjectTestDiscoveryResult {
  ok: boolean
  commands: ProjectTestCommand[]
  error?: string
}

export type ProjectTestRunStatus = 'passed' | 'failed' | 'cancelled' | 'timed_out' | 'output_limit' | 'launch_failed'

export interface ProjectTestRunResult {
  /** Main-process IPC request. Distinct from the test report and run IDs. */
  requestId?: string
  runId: string
  commandId: string
  label: string
  source: ProjectTestCommandSource
  status: ProjectTestRunStatus
  startedAt: string
  finishedAt: string
  durationMs: number
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  stdoutTruncated: boolean
  stderrTruncated: boolean
  evidenceId: string
  evidenceError?: string
  workflowArtifactId?: string
  workflowEvidenceId?: string
  workflowAcceptanceId?: string
}

/** Cross-window activity never contains command text, output, paths or approval. */
export interface ProjectTestActivity {
  sessionId: string
  requestId: string
  commandId: string
  phase: 'running' | 'stopping' | 'finalizing' | 'finished' | 'stale'
  outcome?: ProjectTestRunStatus | 'unverified'
}

export interface ProjectTestApi {
  discoverProjectTests(sessionId: string): Promise<ProjectTestDiscoveryResult>
  runProjectTest(sessionId: string, commandId: string): Promise<ProjectTestRunResult>
  cancelProjectTest(sessionId: string, requestId?: string): Promise<boolean>
  getProjectTestActivity(sessionId: string): Promise<ProjectTestActivity | null>
  onProjectTestActivity(listener: (activity: ProjectTestActivity) => void, includeReviewChanges?: boolean): () => void
}
