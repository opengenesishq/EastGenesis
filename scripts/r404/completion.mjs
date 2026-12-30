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
const restoredRoutes = r => noFailures(r) && r.rows.length === 16 &&
  new Set(r.rows.map(row => row.name + '/' + row.phase)).size === 16 &&
  r.rows.every(row => row.network === 0 && row.unexpected === 0 && row.actions === 0 &&
    row.automatic === 0 && row.audit === true && row.sealed === true && row.redacted === true)
const memoryMatrix = (variant, size) => exact(size, r => r.suite === 'r404-memory-continuity' &&
  r.variant === variant && r.mode === 'current' && r.synthetic === true && r.processes === 3 &&
  noTransport(r) && none(r.indeterminate) && r.compression.length === 3 &&
  r.compression.some(row => row.id === 'C.pack' && row.summaries > 0 && row.savedInThisTurn) &&
  r.compression.some(row => row.id === 'C.restore' && row.summaries > 0 && row.savedInThisTurn))
const argumentReview = (r, n) => r.tested === 144*n && r.accepted === 144*n && r.exact === 144*n &&
  r.missed === 0 && r.correctRejected === 0 && r.unexpected === 0 && r.faultyHints === 24*n &&
  r.intendedHints === 12*n && r.otherHints === 0
const trials = (rows, count) => rows.length === count &&
  rows.every(row => typeof row.id === 'string' && row.id.length > 0) && new Set(rows.map(row => row.id)).size === count
const checks = (count, extra) => terminalObject(r => r.checks === count && r.passed === count && extra(r))
const currentReplay = (suite, count) => exact(count, r => r.suite === 'r404-' + suite && r.version === 'current' &&
  r.failed === 0 && r.indeterminate === 0)
const dispatchCases = (size, extra) => terminalObject(r => r.total === size && r.pass === size && r.network === 0 &&
  r.results.length === size && new Set(r.results.map(row => row.name)).size === size &&
  r.results.every(row => typeof row.name === 'string' && row.name && row.pass === true) && extra(r))
// Completion of a frozen retrieval measurement is distinct from answering
// every question correctly. Preserve the original scorer and its failures.
const measuredKnowledge = group => terminalObject(r => r.status === 'measured' && r.before === false &&
  r.group === group && r.network === 0 && r.rejectedReads === 0 && r.queries === 48 &&
  Number.isInteger(r.sends) && r.sends > 0 && Number.isInteger(r.evidence) && r.evidence > 0 &&
  ['session', 'project'].every(route => {
    const { strict, strictPositive, empty, fields, failures } = r[route]
    const ids = values => Array.isArray(values) && new Set(values).size === values.length &&
      values.every(id => typeof id === 'string' && id.startsWith(group) && /^[B-E](0[1-9]|[1-3]\d|4[0-8])$/.test(id))
    return [strictPositive, empty, fields].every(n => Number.isInteger(n) && n >= 0) &&
      strictPositive <= 32 && empty <= 16 && fields <= 36 && strictPositive + empty === strict &&
      ids(failures) && strict + failures.length === 48 && ids(r.falseEmpty[route]) &&
      r.falseEmpty[route].every(id => failures.includes(id))
  }))
const selectorResults = text => {
  const lines = text.split('\n').filter(line => line.startsWith('{'))
  try {
    return lines.length === 3 && text.endsWith(lines[2]) && ['chat', 'responses', 'messages'].every((protocol, i) => {
      const r = JSON.parse(lines[i])
      return r.protocol === protocol && r.requests === 224 && r.calls === 192 && r.writes === 64 && r.readbacks === 64 &&
        r.pre === 32 && r.post === 8 && r.misplaced === 0 && r.notices === 8 && r.unique === 24 && r.ambiguous === 8 &&
        r.none === 0 && r.reminders === 4 && r.maxBytes > 0 && r.maxBytes <= 400 && r.historyCopies === 164 &&
        r.inputs === 46656 && r.wrong === 5904 && r.failed === 18 && r.failures.length === r.failed &&
        new Set(r.failures.map(([id, file]) => id + '/' + file)).size === r.failed &&
        r.failures.reduce((sum, [, , errors]) => sum + errors, 0) === r.wrong
    })
  } catch { return false }
}
const inlineResults = text => {
  const lines = text.split('\n').filter(line => line.startsWith('{'))
  try {
    return lines.length === 3 && ['chat','responses','messages'].every((kind, i) => {
      const report = JSON.parse(lines[i])
      const a = report.first, b = report.second
      return report.kind === kind && a.projects === 22 && a.requests === 154 && a.calls === 132 &&
        a.writes === 44 && a.readbacks === 44 && a.pre === 20 && a.post === 2 && a.misplaced === 0 &&
        a.maxBytes <= 203 && a.cases === 2816 && a.wrong === 366 && a.failed === 8 && a.failures.length === 8 &&
        b.projects === 2 && b.requests === 14 && b.calls === 12 && b.writes === 4 && b.readbacks === 4 &&
        b.pre === 2 && b.post === 0 && b.misplaced === 0 && b.maxBytes <= 203 && b.cases === 256 &&
        b.wrong === 0 && b.failed === 0 && none(b.failures)
    }) && text.endsWith('}')
  } catch { return false }
}
const completion = new Map(Object.entries({
  'verify-r404-authorization-refresh': [checks(88, r => r.network === 0 && noFailures(r))],
  'verify-r404-authorization-dispatch': [checks(320, r => r.network === 0 && noFailures(r) &&
    r.extra === 0 && r.staleWrites === 0 && r.requests === 24)],
  'verify-r404-draft-audit': [checks(160, r => r.suite === 'r404-draft-audit' && r.network === 0 && noFailures(r) &&
    none(r.unknown) && r.blocked === 0 && r.drafts === 0 && r.linkedReceipts === 8)],
  'verify-r404-draft-receipts': [checks(31, noTransport)],
  'verify-r404-draft-boundaries': [checks(32, noTransport)],
  'verify-r404-memory-transfer': [currentReplay('memory-transfer', 48)],
  'memory-transfer-identities': [exact(17, r => r.suite === 'r404-memory-transfer-identities' &&
    r.version === 'current' && none(r.failed))],
  'verify-r404-window-retry': [currentReplay('window-retry', 38)],
  'window-changes': [exact(9, r => r.suite === 'r404-window-changes' && r.version === 'current' && none(r.failed))],
  'verify-r404-selector-oracle': [terminalObject(r => r.projects === 32 && r.files === 64 && r.inputs === 46656 &&
    r.initialFailed === 56 && r.defaultFailed === 40 && r.initialWrong === 24064 && r.defaultWrong === 16012)],
  'verify-r404-selector-guards': [terminalObject(r => r.staticCases === 123 && r.selectedSources === 36864 &&
    r.assertionLinks === 32 && r.maxBytes > 0 && r.maxBytes <= 400 && r.malformed === 16 &&
    r.scenarios.join(',') === 'revoked,stale,changed,late,confirmed' && r.rendering.join(',') === 'zh,en')],
  'verify-r404-selector-tools': [selectorResults],
  'verify-r404-goal-dispatch': [dispatchCases(19, r => r.harnessErrors === 0 && r.results.every(row => row.unreserved === 0))],
  'verify-r404-goal-dispatch-races': [dispatchCases(20, () => true)],
  'verify-r404-goal-dispatch-cold': [terminalObject(r => r.processes === 4 && r.pass === true && r.network === 0 &&
    r.phases.map(row => row.stage).join(',') === 'seed,recover,approve,verify' && r.phases.every(row => row.network === 0) &&
    r.phases[1].recovered === 2 && r.phases.slice(2).every(row => row.workflowVerified === true && row.unknown === 1 &&
      row.lastMonthUsd === 0.375 && row.currentMonthUsd === 0.25 && row.dispatches.join(',') === 'delta,gamma'))],
  'composer-overflow': [/^composer-outbound-preview passed 94 checks at .+$/],
  'window-recovery-ui': [/^composer-outbound-preview passed 945 checks at .+$/],
  'verify-r404-handoff-authors': [exact(45, r => noTransport(r) && r.revision === 'worktree' && r.processes === 2)],
  'verify-r404-memory-continuity': [memoryMatrix('original', 54)],
  'memory-compression-wide': [memoryMatrix('wide', 3)],
  'memory-compression-compact': [memoryMatrix('compact', 3)],
  'verify-r404-memory-projection': [exact(29, r => noTransport(r) && r.firstProbe === false &&
    new Set(r.sends.map(s => s.protocol)).size === 3 && r.sends.every(s => s.requests > 0 && s.reads > 0))],
  'verify-r404-memory-actions': [/memory-actions 41\/41 passed; network 0$/],
  'verify-r404-memory-authority': [/memory-authority 33\/33 passed; network 0$/],
  'memory-authority-barriers': [/memory-barriers 53\/53 passed; network 0$/],
  'verify-r404-desktop-pause': [exact(100, r => none(r.failed))],
  'verify-r404-desktop-cancel': [exact(55, r => none(r.failed))],
  'verify-r404-desktop-snapshot': [exact(80, r => none(r.failed))],
  'verify-r404-desktop-prewarm': [exact(67, r => none(r.failed))],
  'desktop-pause-ui': [exact(60, r => none(r.failed) && offlineRenderer(r, 2))],
  'desktop-pause-link': [exact(86, r => none(r.failed) && singleRenderer(r))],
  'desktop-cancel-ui': [exact(142, r => none(r.failed) && offlineRenderer(r, 2))],
  'desktop-discovery': [exact(42, r => noTransport(r) && r.rendererErrors === 0 && r.trials === 3 && r.shutdown === 'normal')],
  'verify-r404-health-storage': [exact(28, r => noFailures(r) && r.readers === 3)],
  'verify-r404-health-status': [exact(80, r => noFailures(r) && r.surfaces === 2)],
  'verify-r404-health-queue': [exact(12, noFailures)],
  'verify-r404-knowledge-selectors': [terminalObject(r => r.checks === 37 && r.passed === 37 && noFailures(r))],
  'verify-r404-health-quit': [exact(27, noFailures)],
  'verify-r404-key-completion': [exact(32, r => noFailures(r) && r.requests === 7 && r.network === 0)],
  'verify-r404-routing-preflight': [exact(400, r => noFailures(r) && r.requests === 10 && r.network === 0)],
  'verify-r404-dispatch-ledger': [exact(126, r => noFailures(r) && r.requests === 14 && r.network === 0)],
  'verify-r404-bindings-guards': [terminalObject(r => r.ast === 40 && r.malformed === 16 &&
    r.scenarios.join('/') === 'confirmed/revoked/stale/preview/changed' && r.rendering.join('/') === 'zh/en')],
  'verify-r404-bindings-read': [terminalObject(r => r.baseline === false && r.distinctFiles === 48 && r.matched === 48 &&
    r.newHints === 48 && r.controls === 25 && r.falseHints === 0 && r.actualToolReads === 24 &&
    r.actualToolHints === 24 && r.actualToolReadbackHints === 0 && r.additionalPositive === 5)],
  'verify-r404-bindings-tools': [terminalObject(r => noFailures(r) && argumentReview(r.proposals, 2) &&
    argumentReview(r.receipts, 1) && argumentReview(r.projection, 1) && r.runs.readback === 144 &&
    r.runs.afterFailed === 24 && r.runs.afterPassed === 120 && r.runs.examples === 7488 && r.runs.afterWrong === 672)],
  'verify-r404-assertions-oracle': [terminalObject(({totals:t,rows}) => trials(rows, 14) &&
    t.projects === 14 && t.holdoutPerPhase === 2268 && t.firstAssertionPass === 4 && t.firstBusinessPass === 2 &&
    t.firstWrong === 822 && t.firstFalseGreen === 2)],
  'verify-r404-assertions-scale': [terminalObject(r => r.allowed === 18 && r.unchanged === 18 && r.abstained === 69)],
  'verify-r404-assertions-first': [terminalObject(({totals:t,rows,hinted}) => trials(rows, 14) && hinted === 14 &&
    t.projects === 14 && t.tests === 14 && t.verifiedFiles === 28 && t.assertionPass === 4 && t.businessPass === 2 &&
    t.falseGreen === 2 && t.wrong === 822)],
  'verify-r404-bindings-assertions': [terminalObject(({totals:t,rows}) => trials(rows, 14) &&
    t.projects === 14 && t.probes === 70 && t.writes === 6 && t.retests === 6 && t.firstWrong === 822 &&
    t.firstPass === 4 && t.firstBusiness === 2 && t.finalPass === 10 && t.finalBusiness === 6 &&
    t.finalFalseGreen === 4 && t.finalWrong === 486)],
  'verify-r404-test-continuity': [terminalObject(r => r.projects === 14 && r.failedPreserved === 10 &&
    r.historical === 4 && r.stale === 4 && r.coverage === 4 && r.restored === 4)],
  'verify-r404-test-display': [terminalObject(r => r.misleading === 0 && r.invalid === 16 &&
    r.otherStatuses === 10 && r.restored === 2)],
  'verify-r404-test-ownership': [terminalObject(r => r.leaks === 0 && r.late === 0 && r.missed === 0 && r.unrelated === 0)],
  'verify-r404-test-events': [/Original subscribers, exact recipient, task scope, destroyed views and cleanup passed$/],
  'verify-r404-inline-oracle': [terminalObject(r => r.projects === 22 && r.files === 44 && r.inputs === 2816 &&
    r.initialFailed === 24 && r.defaultFailed === 22 && r.initialWrong === 1326 && r.defaultWrong === 1146)],
  'verify-r404-inline-guards': [terminalObject(r => r.staticCases === 88 && r.headings === 11 &&
    r.fileScenarios === 7 && r.passed === true)],
  'verify-r404-inline-tools': [inlineResults],
  'verify-r404-memory-rollback': [/memory-rollback 24\/24 passed; network 0$/],
  'verify-r404-memory-revisions': [/memory-revisions 31\/31 passed; network 0$/],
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
  'verify-r404-route-restart': [exact(16, restoredRoutes)],
  'verify-r404-route-restart-background': [exact(16, r => restoredRoutes(r) &&
    r.rows.every(row => row.history === 'background' && row.providersWithResults > 0))],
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
for (const [name, n] of [['focus', 56], ['facts', 94], ['relations', 88]]) {
  completion.set('verify-r404-knowledge-' + name, [checks(n, r => r.before === false && noFailures(r))])
}
for (const [name, n] of [['clauses', 218], ['modals', 252]]) {
  completion.set('verify-r404-knowledge-' + name, [checks(n, r => r.before === false && none(r.failed) && none(r.falseEmpty))])
}
for (const group of 'BCDE') completion.set('knowledge-measure-' + group.toLowerCase(), [measuredKnowledge(group)])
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
