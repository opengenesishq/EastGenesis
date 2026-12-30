// P1 (2026-12-20): pure, side-effect-free surface for the native-tool permission-denial
// classification so it can be unit-tested without the Electron main-process wiring of
// native-tool-runtime.ts. The classification decides which of the five audit categories a
// denial belongs to, so the effect ledger never lumps "session environment change",
// "runtime interruption" and "user explicit deny" into one "user rejected this action" text.

export type NativeToolDenialKind =
  | 'user-denied'
  | 'policy'
  | 'authorization-lost'
  | 'runtime-interrupted'
  | 'unknown'

export const DENIAL_KIND_LABELS: Record<NativeToolDenialKind, string> = {
  'user-denied': '用户拒绝了此操作',
  'policy': '安全策略拦截了此操作',
  'authorization-lost': '审批已失效（执行环境变化）',
  'runtime-interrupted': '执行被中断',
  unknown: '未获授权，原因未知'
}

export interface ToolPermissionDenialClassification {
  allow: boolean
  message?: string
  authorizationSource?: 'policy' | 'capability' | 'permission-mode'
  userDecision?: 'allow' | 'deny'
  reasonKind?: NativeToolDenialKind
}

/**
 * Classify a denial into one of the audit categories:
 *  1. explicit `reasonKind` always wins,
 *  2. otherwise an `authorizationSource` marks an automated policy/capability/governance reject,
 *  3. only an explicit negative user response may be attributed to the user.
 *  4. older events carry no provenance. Do not infer it from the message.
 * The reconciliation wrapper ("结果待核对") is applied at the output layer, not here.
 */
export function classifyDenialReason(
  decision: ToolPermissionDenialClassification
): NativeToolDenialKind {
  if (decision.reasonKind) return decision.reasonKind
  if (decision.authorizationSource) return 'policy'
  return !decision.allow && decision.userDecision === 'deny' ? 'user-denied' : 'unknown'
}

/** Build the user-facing rejection text: the category label, optionally suffixed with the gate reason. The reconciliation wrapper ("结果待核对") is applied at the output layer, not here. */
export function denialReasonText(
  decision: ToolPermissionDenialClassification
): string {
  const kind = classifyDenialReason(decision)
  return decision.message ? `${DENIAL_KIND_LABELS[kind]}:${decision.message}` : DENIAL_KIND_LABELS[kind]
}
