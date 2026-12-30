import type { NativeToolExecutionResult } from '../native-tool-runtime'
import { redactSensitiveText } from '../security/secret-redaction'
import { checkedArgumentMoves } from '../../shared/argument-moves'

/** Model input only. The local ledger and failover index retain the exact
 * output. Never infer a write from tool arguments, success text or a read.
 * The full readback remains a separate, mandatory tool call. */
export function modelCodeEditOutput(
  call: { name?: string; input?: unknown },
  result: NativeToolExecutionResult
): string {
  const receipt = result.codeEdit
  if (!receipt || call.name !== 'search_replace' || !result.ok || result.effectStatus !== 'confirmed' ||
      result.permissionOutcome?.finalDecision !== 'allowed' || !call.input || typeof call.input !== 'object' ||
      !('file_path' in call.input) || typeof call.input.file_path !== 'string' ||
      ('dry_run' in call.input && call.input.dry_run !== false)) return result.output
  const file = call.input.file_path
  if (!file || file.length > 240 || file.includes('..') || !/^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(file) ||
      redactSensitiveText(file) !== receipt.source || !Number.isSafeInteger(receipt.bytes) ||
      !Number.isSafeInteger(receipt.line) || receipt.line < 1 || receipt.line > receipt.bytes ||
      typeof receipt.fingerprint !== 'string' || !/^[a-f0-9]{12}$/.test(receipt.fingerprint)) return result.output
  const argumentMoves = checkedArgumentMoves(receipt.argumentMoves)
  return JSON.stringify({
    tool: 'search_replace', status: 'confirmed', file: receipt.source, line: receipt.line, bytes: receipt.bytes,
    sha256Prefix: receipt.fingerprint, readbackRequired: true, testsRun: false,
    ...(receipt.unchangedSelection === true ? { selectorReview: 'no_change_detected' } : {}),
    ...(argumentMoves ? { argumentMoves,
      mappingReview: 'Targets now use expressions from source positions. Original argument and field indices start at 1. Check intent. Behavior is unverified.' } : {}),
    ...(result.permissionOutcome.auditWriteFailed ? { auditWriteFailed: true } : {})
  })
}
