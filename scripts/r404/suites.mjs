// Deliberate allowlist. Many other "required" checks start a real desktop,
// use a provider, or require signing material. Never glob those into this run.
const tsx = ['--import', 'tsx']
const list = []
function add(group, file, options = {}) {
  const { extended = false, loader = [], extra = [], timeout = 180, id = file.replace(/\.[^.]+$/, '') } = options
  list.push({ group, id, extended, timeout, args: [...loader, 'scripts/' + file, ...extra] })
}
function current(group, names, loader) {
  for (const name of names) add(group, 'verify-r404-' + name + '.cjs', { loader })
}
function inherited(group, names, extension = 'cjs', loader = tsx) {
  for (const name of names) add(group, name + '-required.' + extension, { extended: true, loader })
}

current('context', ['context', 'continuity', 'continuity-limits'])
inherited('context', ['source-revisions', 'review-boundaries', 'revision-language', 'decision-sources',
  'choice-scope', 'local-decision', 'refusal-identity', 'deferred-choice'].map(x => 'context-' + x))
inherited('context', ['session-model-handoff', 'completed-tool-handoff', 'context-source-projection'], 'mjs', [])
inherited('context', ['context-pack-persistence', 'context-pack-lifecycle'], 'ts')
current('context', ['project-preview', 'resource-budget', 'resource-limits'], tsx)
inherited('context', ['outbound-context-policy', 'side-chat'], 'mjs', [])
current('context', ['context-recovery-scopes', 'context-recovery-faults'])
add('context', 'verify-r404-context-attribution.cjs', { timeout: 540 })
current('context', ['context-attribution-transfer', 'context-attribution-budget', 'context-attribution-review'])

current('context', ['handoff-authors'])
// This audit includes the original continuation matrix plus eight SQLite receipt joins.
add('context', 'verify-r404-draft-audit.cjs', { timeout: 600 })
current('context', ['draft-receipts'])
add('context', 'verify-r404-draft-boundaries.cjs', { extended: true })
add('memory', 'verify-r404-memory-transfer.cjs', { timeout: 900 })
add('memory', 'verify-r404-memory-transfer.cjs', { id: 'memory-transfer-identities', extra: ['--identities'] })
current('memory', ['memory', 'memory-actions', 'memory-projection', 'memory-rollback', 'memory-revisions'])
add('memory', 'verify-r404-memory-authority.cjs', { timeout: 480 })
add('memory', 'verify-r404-memory-authority.cjs', {
  id: 'memory-authority-barriers', extra: ['--barriers'], timeout: 480
})
// The complete original matrix remains in the extended plan, including
// three observations that cannot fit the supplied 8192-token declaration.
add('memory', 'verify-r404-memory-continuity.cjs', { extended: true, timeout: 600 })
for (const variant of ['wide', 'compact']) {
  add('memory', 'verify-r404-memory-continuity.cjs', {
    id: 'memory-compression-' + variant, extra: ['--' + variant], timeout: 420
  })
}
inherited('memory', ['memory-management', 'memory-preferences', 'legacy-memory-import', 'memory-retention',
  'layered-memory-portability', 'session-memory-purge'], 'ts')
inherited('memory', ['memory-management-bridge'], 'mjs', [])

current('coding', ['coding', 'coding-selectors', 'coding-protocol', 'coding-ui', 'coding-turns'], tsx)
current('coding', ['semantic', 'semantic-tools'], tsx)
current('coding', ['bindings-oracle', 'assertions-oracle', 'inline-oracle'])
current('coding', ['selector-oracle'])
current('coding', ['selector-guards'], tsx)
add('coding', 'verify-r404-selector-tools.cjs', { loader: tsx, timeout: 900 })
current('coding', ['bindings-guards', 'assertions-scale', 'test-display', 'test-ownership', 'inline-guards'], tsx)
current('coding', ['test-events'])
for (const [job, timeout] of [
  ['bindings-tools', 1200], ['bindings-read', 480], ['assertions-first', 600],
  ['bindings-assertions', 900], ['test-continuity', 600], ['inline-tools', 900]
]) add('coding', 'verify-r404-' + job + '.cjs', { loader: tsx, timeout })
add('coding', 'verify-r404-project-feedback.cjs', { loader: tsx, timeout: 360 })
current('coding', ['project-feedback-races'], tsx)
current('extensions', ['extensions'], tsx)
inherited('coding', ['code-edit-review', 'return-expression-review', 'return-parameter-review',
  'file-turn-receipt', 'provider-context-boundary', 'file-continuation', 'permission-snapshot'])
inherited('coding', ['limited-file-execution', 'task-effect-recovery', 'preparation-permission',
  'preparation-permission-lifecycle'], 'ts')
inherited('coding', ['effect-entry-inventory'], 'mjs', [])

current('review', ['git-scratch', 'hunk-text', 'multifile'], tsx)
add('review', 'verify-r404-refactor.cjs', { loader: tsx, timeout: 600 })
for (const job of ['merge-rollback', 'merge-worktree-identity']) {
  add('review', 'verify-r404-' + job + '.cjs', { loader: tsx, timeout: 600 })
}
for (const item of ['project-git-review', 'headless-review', 'discard-source-review', 'project-test-lifetime']) {
  add('review', item + '-required.cjs', { loader: tsx, extended: true, timeout: 360 })
}

current('composer', ['drafts', 'home-store', 'session-source'])
add('composer', 'verify-r404-window-retry.cjs', { timeout: 600 })
add('composer', 'verify-r404-window-retry.cjs', { id: 'window-changes', extra: ['--changes'] })
inherited('composer', ['session-input', 'session-follow-up', 'task-local-data-cleanup'], 'ts')
current('render', ['render'])
current('storage', ['draft-storage', 'code-forge-receipts'])
current('storage', ['preparation-permission', 'preparation-receipt'])
inherited('storage', ['preparation-office', 'preparation-office-portability', 'preparation-portability',
  'submission-receipt-portability'], 'ts')
add('storage', 'verify-r404-durable-inventory.mjs')
inherited('storage', ['durable-write-inventory'], 'mjs', [])
add('storage', 'verify-r404-draft-storage.cjs', { id: 'session-follow-up-rounds', extended: true, extra: ['--rounds'] })

inherited('planning', ['plan-confirmation-contract'], 'mjs')
current('planning', ['plan-recipient', 'plan-host'], tsx)
add('planning', 'verify-r404-goal-publication.cjs', { loader: tsx, timeout: 360 })
for (const suffix of ['', '-races', '-cold']) {
  add('planning', 'verify-r404-goal-dispatch' + suffix + '.cjs', { loader: tsx, timeout: 420 })
}
inherited('planning', ['local-plan-dispatch', 'local-plan-first-binding'])
inherited('planning', ['council-lifecycle', 'mission-execution-source'], 'mjs', [])
inherited('planning', ['automatic-task-plan', 'task-plan-institutions', 'session-requirement-revision',
  'project-institution-migration', 'mission-task-plan-production'], 'ts')
inherited('planning', ['goal-intake', 'goal-objective-boundary', 'goal-request-requirements',
  'session-goal-revision', 'goal-continuation', 'project-goal-submission', 'project-goal-start', 'project-goal-preparation'], 'ts')
inherited('planning', ['goal-due-inheritance'])

current('knowledge', ['knowledge', 'knowledge-labels', 'knowledge-evidence'])
current('knowledge', ['knowledge-storage', 'knowledge-publication', 'knowledge-selectors'])
current('knowledge', ['knowledge-focus', 'knowledge-facts', 'knowledge-relations', 'knowledge-clauses'])
current('knowledge', ['knowledge-modals'])
// The four frozen sets report scores, including misses. A successful run
// records a full measurement and does not certify 48/48 correct answers.
for (const [set, extra] of [['B', []], ['C', ['--focus']], ['D', ['--absence']], ['E', ['--relations']]]) {
  add('knowledge', 'verify-r404-knowledge-blind.cjs', {
    id: 'knowledge-measure-' + set.toLowerCase(), extended: true, extra, timeout: 420
  })
}
for (const name of ['corpus', 'merge', 'qa', 'rerank']) {
  add('knowledge', 'knowledge-' + name + '.spec.ts', { extended: true,
    loader: ['--require', './scripts/verify-r404-knowledge-offline.cjs', '--import', './scripts/run-spec.mjs'] })
}

current('desktop', ['desktop', 'desktop-chrome', 'desktop-panel', 'desktop-startup',
  'desktop-pause', 'desktop-cancel', 'desktop-snapshot', 'desktop-prewarm'])
add('desktop', 'verify-r404-browser-lifecycle.mjs')
inherited('desktop', ['desktop-takeover', 'desktop-practice-handoff', 'desktop-checklist',
  'desktop-practice-plan', 'desktop-practice-frames', 'desktop-assist-evidence'])
inherited('desktop', ['desktop-control-inventory'], 'mjs', [])

current('routing', ['routing-wait', 'routing', 'circuit', 'circuit-runtime'], tsx)
add('routing', 'verify-r404-route-restart.cjs', { id: 'verify-r404-route-restart-background', loader: tsx, timeout: 600 })
current('routing', ['health-storage', 'health-status', 'health-queue', 'key-completion'], tsx)
current('routing', ['health-quit'])
add('routing', 'verify-r404-routing-preflight.cjs', { loader: tsx, timeout: 540 })
current('routing', ['authorization-refresh'], tsx)
add('routing', 'verify-r404-authorization-dispatch.cjs', { loader: tsx, timeout: 540 })
current('budget', ['dispatch-ledger'], tsx)
inherited('routing', ['provider-credential-eligibility', 'frozen-continuation-eligibility'])
inherited('routing', ['provider-capability-card'], 'ts')
inherited('routing', ['provider-identity-rotation'], 'ts')
inherited('routing', ['session-routing-recovery', 'model-attempt-usage'], 'mjs', [])
current('budget', ['budget-index', 'charges'])
inherited('budget', ['request-budget-reconciliation', 'concurrent-agent-budget', 'canonical-request-budget',
  'session-model-change', 'task-budget-ipc'], 'mjs', [])
inherited('budget', ['monthly-request-usage'])
inherited('budget', ['task-budget-projection'], 'ts')
inherited('budget', ['task-charge-review'], 'cjs', [])

for (const name of ['project-workspace-shadow-lock-required', 'project-workspace-shadow-lock-contention']) {
  add('parallel', name + '.cjs')
}
for (const name of ['team-capacity', 'team-dag']) add('parallel', name + '-required.cjs', { loader: tsx })
current('parallel', ['parallel'], tsx)
// Keep the prior 33-case identifier reserved for historical log verification.
add('parallel', 'verify-r404-parallel-manager.cjs', { id: 'verify-r404-parallel-manager-approval', loader: tsx })
current('parallel', ['parallel-graph'], tsx)

add('update', 'verify-r404-update-manifest.mjs')
for (const mode of ['', '--windows-release', '--windows-preview']) {
  add('update', 'release-workflow-contract-required.mjs', { extended: true,
    id: 'release-workflow-contract' + mode, extra: mode ? [mode] : [] })
}

export const groups = [...new Set(list.map(job => job.group))]
export function suites({ group, extended, browser, benchmark, build }) {
  for (const name of group) {
    if (!groups.includes(name)) throw new Error('Unknown group: ' + name)
  }
  const selected = list.filter(item => (!item.extended || extended) && (!group.length || group.includes(item.group)))
  if (build) {
    for (const config of ['node', 'web']) {
      selected.push({ id: 'typecheck-' + config, group: 'build', timeout: 360,
        args: ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.' + config + '.json'] })
    }
    selected.push({ id: 'build', group: 'build', timeout: 600, args: ['node_modules/electron-vite/bin/electron-vite.js', 'build'] })
  }
  if (benchmark) {
    selected.push({ id: 'capacity-benchmark', group: 'benchmark', timeout: 1200, args: ['scripts/r404/historical-capacity.mjs'] })
    selected.push({ id: 'parallel-load', group: 'benchmark', timeout: 1200, args: ['scripts/verify-r404-parallel-load.cjs'] })
  }
  if (browser) {
    for (const name of ['expiry', 'keyboard', 'rotate', 'transitions', 'knowledge', 'charges']) {
      selected.push({ id: 'browser-' + name, group: 'browser', timeout: 210, args: ['scripts/verify-r404-browser.mjs', name] })
    }
    for (const [id, entry, timeout] of [
      ['desktop-pause-ui', 'verify-r404-desktop-pause', 360],
      ['desktop-pause-link', 'verify-r404-desktop-link', 360],
      ['desktop-cancel-ui', 'verify-r404-desktop-cancel', 420],
      ['desktop-discovery', 'verify-r404-desktop-discovery', 300],
      ['render-selection', 'verify-r404-render-selection', 240],
      ['welcome-task-strategy', 'welcome-task-strategy-required', 360],
      ['outbound-preview', 'composer-outbound-preview-required', 360],
      ['composer-overflow', 'composer-overflow-required', 420],
      ['window-recovery-ui', 'verify-r404-window-recovery-ui', 420],
      ['resource-panel', 'verify-r404-resource-panel', 240],
      ['home-entry', 'verify-r404-home-entry', 360],
      ['session-source-ui', 'verify-r404-session-source-ui', 240],
      ['plan-pages', 'verify-r404-plan', 480],
      ['preparation-panel', 'verify-r404-preparation-panel', 240],
      ['controls', 'verify-r404-controls', 1200],
      ['control-fields', 'verify-r404-controls-fields', 240],
      ['discovery', 'verify-r404-discovery', 1200]
    ]) selected.push({ id, group: 'browser', timeout, args: ['scripts/' + entry + '.mjs'] })
    selected.push({ id: 'session-source-drafts', group: 'browser', timeout: 240,
      args: ['scripts/verify-r404-session-source-ui.mjs', '--drafts'] })
    selected.push({ id: 'board', group: 'browser', timeout: 210, args: ['scripts/r403/check-board.cjs'] })
  }
  if (!selected.length || new Set(selected.map(test => test.id)).size !== selected.length) throw new Error('Empty or duplicate test plan')
  return selected
}
