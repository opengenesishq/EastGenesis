// Exit 0 can also mean a Promise was abandoned with no referenced handles.
// Check the original terminal evidence for the asynchronous jobs we can
// recognize, while keeping the process exit, timeout and signal independent.
const completion = new Map(Object.entries({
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
