import { createHash } from 'node:crypto'
import type { ProjectTestRunResult } from '../shared/types'
import { redactSensitiveValue } from './security/secret-redaction'

/** Canonical test_report bytes written by the workflow producer. The command
 * output stays in the app, only its digests are retained in this artifact. */
export function projectTestReportBytes(result: ProjectTestRunResult, testedDigest?: string): Buffer {
  const report = redactSensitiveValue({
    schemaVersion: 1,
    kind: 'caogen-project-test-report',
    testRunId: result.runId,
    testedDigest,
    commandId: result.commandId,
    label: result.label,
    source: result.source,
    status: result.status,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    durationMs: result.durationMs,
    exitCode: result.exitCode,
    signal: result.signal,
    stdoutDigest: createHash('sha256').update(result.stdout).digest('hex'),
    stderrDigest: createHash('sha256').update(result.stderr).digest('hex'),
    stdoutTruncated: result.stdoutTruncated,
    stderrTruncated: result.stderrTruncated
  })
  return Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8')
}
