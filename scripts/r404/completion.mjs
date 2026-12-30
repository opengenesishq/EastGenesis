// Exit 0 can also mean a Promise was abandoned with no referenced handles.
// Check the original terminal evidence for the asynchronous jobs we can
// recognize, while keeping the process exit, timeout and signal independent.
// A job can log earlier progress or intentionally exercise warning paths.
// Only a complete final object can provide its structured completion evidence.
const terminalObject = predicate => text => {
  const offset = text.lastIndexOf('\n{')
  try {
    const result = JSON.parse(offset === -1 ? text : text.slice(offset + 1))
    return predicate(result) === true
  } catch { return false }
}
const none = value => Array.isArray(value) && value.length === 0
const exact = (count, extra) => terminalObject(result =>
  result.passed === count && result.total === count && extra(result))
const noFailures = r => none(r.failures)
const noTransport = r => r.network === 0 && none(r.failed)
const offlineRenderer = (r, panes) => r.panes === panes && r.network === 0 && r.rendererErrors === 0 && r.shutdown === 'normal'
const singleRenderer = r => offlineRenderer(r, 1)
const completion = new Map(Object.entries({
  'verify-r404-resource-budget': [exact(32, r => noFailures(r) && r.network === 0 && r.requests === 3)],
  'verify-r404-resource-limits': [exact(13366, r => r.sections === 1214 && r.prefixes === 12150)],
  'resource-panel': [exact(42, r => noFailures(r) && singleRenderer(r))],
  'verify-r404-home-store': [exact(37, r => none(r.failed))],
  'verify-r404-session-source': [exact(168, r => none(r.failed))],
  'session-source-ui': [terminalObject(r => r.passed === 20 && singleRenderer(r))],
  'session-source-drafts': [terminalObject(r => r.passed === 27 && offlineRenderer(r, 2))],
  'home-entry': [exact(359, r => noFailures(r) && none(r.issues) && none(r.forbidden) && singleRenderer(r.renderer))],
  'verify-r404-context-attribution': [terminalObject(r =>
    r.revision === 'worktree' && r.processes === 3 && r.network === 0 && none(r.diagnostics) &&
    r.total === 32 && r.counts.traceable === 32 && r.counts.misattributed === 0 && r.counts.indeterminate === 0 &&
    r.counts.omitted === 0 && r.expected === 106 && r.found === 106 && r.unknown === 0 && r.missing === 0 &&
    r.maxMeasured > 0 && r.maxMeasured <= 12288 && r.windowTokens === 12288)],
  'verify-r404-context-attribution-transfer': [exact(60, r => noTransport(r) && r.revision === 'worktree')],
  'verify-r404-context-attribution-budget': [exact(5, r => noTransport(r) && r.revision === 'worktree' &&
    r.results.length === 5 && r.results.every(example => example.ok === true))],
  'verify-r404-context-attribution-review': [exact(16, r => noTransport(r) && r.revision === 'worktree')],
  'verify-r404-merge-rollback': [exact(24, noFailures)],
  'verify-r404-merge-worktree-identity': [exact(20, noFailures)],
  'verify-r404-bindings-oracle': [terminalObject(r => r.projects === 144 && r.wrappers === 288 &&
    r.examplesPerPhase === 14976 && r.twins === 24 && r.beforeFailed === 288 && r.afterFailed === 48 && r.correct === 240)],
  'verify-r404-circuit': [exact(25, noFailures)],
  'verify-r404-circuit-runtime': [exact(49, r => noFailures(r) && r.network === 0)],
  'verify-r404-route-restart': [exact(16, r => noFailures(r) && r.rows.length === 16 &&
    new Set(r.rows.map(row => row.name + '/' + row.phase)).size === 16 &&
    r.rows.every(row => row.network === 0 && row.unexpected === 0 && row.actions === 0 &&
      row.automatic === 0 && row.audit === true && row.sealed === true && row.redacted === true))],
  'provider-credential-eligibility-required': [/PASS provider-credential-eligibility 20$/],
  'frozen-continuation-eligibility-required': [/PASS frozen-continuation-eligibility 27$/],
  'provider-capability-card-required': [terminalObject(r => r.status === 'passed' && r.checks.length === 7 &&
    r.checks.every(test => test.status === 'passed'))],
  'verify-r404-parallel-manager-approval': [terminalObject(r => r.suite === 'r404-parallel-manager' &&
    r.passed === 37 && none(r.failed) && r.prohibited === 0)],
  'verify-r404-context-recovery-scopes': [exact(30, r => noTransport(r) && r.chat === 26 && r.overflow === 5)],
  'verify-r404-context-recovery-faults': [exact(54, r => noTransport(r) && r.processes === 4 &&
    r.maxMeasured > 0 && r.maxMeasured <= r.windowTokens)],
  'verify-r404-project-feedback': [exact(21, r => none(r.failed) && r.tests === 8 &&
    JSON.stringify(r.observedScores) === '[64,0,64]')],
  'verify-r404-project-feedback-races': [terminalObject(r => r.passed === 34 && r.cases.length === 34)],
  'verify-r404-refactor': [exact(45, noFailures)],
  'verify-r404-extensions': [exact(53, noFailures)],
  'verify-r404-desktop-startup': [terminalObject(r => none(r.failed) && JSON.stringify(r.current) === '[111,111]')],
  'verify-r404-preparation-permission': [exact(47, r => noFailures(r) && Array.isArray(r.physicalErrors))],
  'verify-r404-preparation-receipt': [exact(19, noFailures)],
  'preparation-office-required': [/Preparation Office: 9\/9 passed/],
  'preparation-office-portability-required': [/Preparation Office portability: 7\/7 passed/],
  'preparation-portability-required': [/preparation-portability: 7\/7 passed/],
  'submission-receipt-portability-required': [/submission-receipt-portability: 8\/8 passed/],
  'verify-r404-plan-recipient': [exact(37, noTransport)],
  'verify-r404-plan-host': [exact(12, r => noTransport(r) && r.starts === 1)],
  'verify-r404-goal-publication': [exact(40, r => r.network === 0 && r.results.length === 40 &&
    r.results.every(row => row.passed === true))],
  'local-plan-dispatch-required': [terminalObject(r => r.status === 'passed' && r.checks.length === 14 &&
    r.fetchCalls === 0 && r.providerCalls === false)],
  'local-plan-first-binding-required': [terminalObject(r => r.passed === 24 && r.checks.length === 24 &&
    r.followUp.stoppedDagSnapshotRetained === true && r.followUp.newerRunCleanupAllowed === true)],
  'council-lifecycle-required': [/Council durable lifecycle checks: 4\/4 passed/],
  'mission-execution-source-required': [/Mission execution source: PASS \(8\/8\)/],
  'automatic-task-plan-required': [/Automatic planning: 9 canonical approval scenarios, 2 plan-only drafts, .* passed\. No Provider calls\./],
  'task-plan-institutions-required': [/Institution plans: .* started-work protection passed\. Provider calls: 0\./],
  'session-requirement-revision-required': [/^PASS changed DAG version, sibling step and new amendment invalidate prior child authorization/m,
    text => (text.match(/^PASS /gm) ?? []).length === 9],
  'project-institution-migration-required': [/Project institution migration: 15\/15 passed/],
  'mission-task-plan-production-required': [/Mission production planning: 12\/12\b/],
  'verify-r404-knowledge-storage': [exact(53, r => r.checks.length === 53 && r.checks.every(test => test.ok === true))],
  'verify-r404-knowledge-publication': [terminalObject(r => r.passed === 10 && r.checks.length === 10)],
  'provider-identity-rotation-required': [terminalObject(r => r.status === 'passed' && r.checks === 8 && r.importedIdentityIgnored === true)],
  'plan-pages': [/presses: 31\b/, /keyboard: 14\b/, /heldEnter: 1\b/, /job: 'review', passed: 14\b/, /passed: 86\b/, /cases: 35\b/],
  'preparation-panel': [exact(35, r => noFailures(r) && r.baseline === null && r.network === 0 &&
    r.rendererErrors === 0 && r.panes === 2 && r.shutdown === 'normal')],
  'controls': [/job: 'approval', callbacks: 14\b/, /matched: 552\b/, /total: 552\b/, /baselineOnly: false/],
  'control-fields': [/baseline: false/, /matched: 728\b/, /total: 728\b/, /samples: 144\b/],
  'session-follow-up-required': [/^session-follow-up: 8\/8 passed/m, text => (text.match(/^PASS /gm) ?? []).length === 8],
  'session-input-required': [/^session-input: 13\/13 passed/m],
  'context-source-projection-required': [/Context assembly checks passed: 142\b/],
  'context-pack-persistence-required': [/context pack persistence: PASS/],
  'context-pack-lifecycle-required': [/"count":\s*9\b/, /"status":\s*"passed"/],
  'outbound-context-policy-required': [/outbound-context-policy: PASS \(21 checks\)/],
  'side-chat-required': [/side-chat-required: 8\/8/],
  'verify-r404-git-scratch': [/"passed":10,"failed":0/],
  'verify-r404-hunk-text': [/"passed":25,"failed":0/],
  'verify-r404-multifile': [/"passed":11,"tests":4,"operations":4/],
  'verify-r404-project-preview': [/"passed":39,"failed":0,"requests":12,"network":0/],
  'project-git-review-required': [/Passed 29 Failed 0\b/],
  'headless-review-required': [/Passed 40 Failed 0\b/],
  'discard-source-review-required': [/^PASS 10\s*$/m],
  'project-test-lifetime-required': [/PASS concurrent sessions, owned cancellation, queued work, reused command, finalization/],
  'verify-r404-durable-inventory': [/"historical":\s*41\b/, /"removed":\s*5\b/, /"passed":\s*16\b/, /}\s*$/],
  'plan-confirmation-contract-required': [/"passedChecks":\s*15\b/, /"totalChecks":\s*15\b/, /}\s*$/],
  'project-goal-submission-required': [/"status":\s*"passed"/, /}\s*$/],
  'project-goal-start-required': [/Project goal start: 11\/11 passed/],
  'project-goal-preparation-required': [/Project goal preparation: 15\/15\b/],
  'goal-continuation-required': [/goal-continuation-required: 30\/30\b/],
  'goal-due-inheritance-required': [/PASS goal-due-inheritance 10\b/],
  'verify-r404-semantic': [/"passed":431,"failed":0\b/],
  'verify-r404-semantic-tools': [/"passed":10\b/, /"failures":\[\]/],
  'verify-r404-parallel': [/"passed":43,"failed":\[\]/],
  'verify-r404-parallel-manager': [/"passed":33,"failed":\[\],"prohibited":0/],
  'verify-r404-parallel-graph': [/"passed":12\b/],
  'verify-r404-render': [/Checks 139 \/ 139\b/],
  'verify-r404-routing': [/"passed":45,"failed":\[\]/],
  'capacity-benchmark': [/PASS pinned R403 and rotate4 comparison/],
  'parallel-load': [/"suite":"r404-parallel-load"/, /"held":18,"matrix":96/],
  'welcome-task-strategy': [/PASS 11 offline receipt and draft scenarios/, /PASS 25 UI cases, 24 default\/scope combinations/],
  'outbound-preview': [/Composer browser checks passed: 26\b/],
  'discovery': [/job: 'translated'/, /checks: 92\b/]
}))
for (const [name, count] of [['drafts', 38], ['draft-storage', 48], ['code-forge-receipts', 20], ['rounds', 10]]) {
  const id = name === 'rounds' ? 'session-follow-up-rounds' : 'verify-r404-' + name
  completion.set(id, [new RegExp('"passed":\\s*' + count + '\\b'), new RegExp('"total":\\s*' + count + '\\b'), /}\s*$/])
}

export function hasCompletion(id, bytes) {
  const text = bytes.toString('utf8').replace(/\r\n/g, '\n').trim()
  if (/^typecheck-(node|web)$/.test(id) || id === 'install-offline') return true
  if (!text) return false
  return (completion.get(id) ?? []).every(rule => typeof rule === 'function' ? rule(text) : rule.test(text))
}
