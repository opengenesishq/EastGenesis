// P1 (2026-12-20): NativeToolPermissionDecision denial classification must land in the
// five audit categories so the effect ledger never lumps "session environment change",
// "runtime interruption" and "user explicit deny" into one "user rejected this action" text.
// The classifier is a pure function (classifyDenialReason / DENIAL_KIND_LABELS) so it can be
// unit-tested without the Electron main-process wiring of native-tool-runtime.ts.
// Run with: node --import ./scripts/run-spec.mjs scripts/native-tool-denial-reason.spec.ts
import type { NativeToolPermissionDecision } from '../src/main/native-tool-runtime'
import type { NativeToolDenialKind } from '../src/main/native-tool-denial-reason'
import { classifyDenialReason, DENIAL_KIND_LABELS, denialReasonText } from '../src/main/native-tool-denial-reason'

let passed = 0
let failed = 0
function check(label: string, cond: boolean, detail = ''): void {
  if (cond) { passed++; console.log(`PASS ${label}`) }
  else { failed++; console.error(`FAIL ${label} ${detail}`) }
}

function kindOf(gate: Partial<NativeToolPermissionDecision>): NativeToolDenialKind {
  return classifyDenialReason(gate as NativeToolPermissionDecision)
}
function labelOf(gate: Partial<NativeToolPermissionDecision>): string {
  return DENIAL_KIND_LABELS[classifyDenialReason(gate as NativeToolPermissionDecision)]
}

async function main(): Promise<void> {
  // 1) Explicit reasonKind wins over every other signal.
  check('explicit reasonKind user-denied honored', kindOf({ allow: false, message: 'x', reasonKind: 'user-denied' }) === 'user-denied')
  check('explicit reasonKind authorization-lost honored', kindOf({ allow: false, reasonKind: 'authorization-lost' }) === 'authorization-lost')
  check('explicit reasonKind overrides authorizationSource', kindOf({ allow: false, reasonKind: 'user-denied', authorizationSource: 'policy' }) === 'user-denied')

  // 2) authorizationSource (policy/capability/permission-mode) -> policy.
  check('authorizationSource policy -> policy', kindOf({ allow: false, authorizationSource: 'policy' }) === 'policy')
  check('authorizationSource capability -> policy', kindOf({ allow: false, authorizationSource: 'capability' }) === 'policy')
  check('authorizationSource permission-mode -> policy', kindOf({ allow: false, authorizationSource: 'permission-mode' }) === 'policy')

  // 3) Missing provenance is unknown even if the text suggests denial.
  check('bare deny stays unknown', kindOf({ allow: false, message: 'No' }) === 'unknown')
  check('only an explicit denial records user rejection', kindOf({ allow: false, userDecision: 'deny' }) === 'user-denied')
  check('user approval without a failure reason stays unknown', kindOf({ allow: false, userDecision: 'allow' }) === 'unknown')
  check('unknown label does not attribute a user decision', denialReasonText({ allow: false }) === '未获授权，原因未知')
  check('allow decision not forced into denial classification', kindOf({ allow: true, authorizationSource: 'policy' }) === 'policy')

  // 4) The five canonical labels are mutually distinct.
  const distinct = [
    labelOf({ allow: false, reasonKind: 'user-denied' }),
    labelOf({ allow: false, reasonKind: 'policy' }),
    labelOf({ allow: false, reasonKind: 'authorization-lost' }),
    labelOf({ allow: false, reasonKind: 'runtime-interrupted' }),
    labelOf({ allow: false, reasonKind: 'unknown' })
  ]
  const distinctCount = distinct.filter((l, i) => distinct.indexOf(l) === i).length
  check('five canonical labels are mutually distinct', distinctCount === 5, distinct.join(' | '))

  // 5) Each canonical kind maps to a fixed, non-empty label (composition `label:reason` is
  //    applied in settlePermissionDenial's output string, verified by code review + typecheck).
  check('user-denied label is the canonical user text', labelOf({ allow: false, reasonKind: 'user-denied' }) === '用户拒绝了此操作')
  check('policy label is the canonical policy text', labelOf({ allow: false, reasonKind: 'policy' }) === '安全策略拦截了此操作')
  check('authorization-lost label is the canonical approval-lost text', labelOf({ allow: false, reasonKind: 'authorization-lost' }) === '审批已失效（执行环境变化）')
  check('runtime-interrupted label is the canonical interrupt text', labelOf({ allow: false, reasonKind: 'runtime-interrupted' }) === '执行被中断')
  check('every canonical label is non-empty', Object.values(DENIAL_KIND_LABELS).every((v) => v.length > 0))

  // 6) User-facing text = category label optionally suffixed with the gate reason.
  check('denialReasonText bare (no message)', denialReasonText({ allow: false, reasonKind: 'policy' }) === '安全策略拦截了此操作')
  check('denialReasonText policy + reason suffix', denialReasonText({ allow: false, message: '沙箱模式', reasonKind: 'policy' }) === '安全策略拦截了此操作:沙箱模式')
  check('denialReasonText authorization-lost + reason suffix', denialReasonText({ allow: false, message: '执行环境变化', reasonKind: 'authorization-lost' }) === '审批已失效（执行环境变化）:执行环境变化')
  check('denialReasonText runtime-interrupted + reason suffix', denialReasonText({ allow: false, message: '会话已关闭', reasonKind: 'runtime-interrupted' }) === '执行被中断:会话已关闭')
  check('denialReasonText user-denied + reason suffix', denialReasonText({ allow: false, message: '用户点否', reasonKind: 'user-denied' }) === '用户拒绝了此操作:用户点否')
  check('denialReasonText derives policy from authorizationSource when reasonKind absent', denialReasonText({ allow: false, message: '能力不足', authorizationSource: 'capability' }) === '安全策略拦截了此操作:能力不足')

  console.log(`\nNative tool denial reason: ${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main()
