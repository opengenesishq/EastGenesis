'use strict'
// Review source provenance for a v1 summary and a v1 cursor independently.
const fs = require('node:fs')
const os = require('node:os')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const offline = require('./lib/r404-context-recovery.cjs')('cache-source')
const path = require.resolve('../src/main/memory/memory-context-projection')
const { memoryFreeResponseChain, hasLegacyMemorySummary } = require(path)
const observations = [
  ['prompt', ['user_prompt'], true, true],
  ['image', ['image_attachment'], true, true],
  ['document', ['document_attachment'], true, true],
  ['material', ['user_prompt', 'project_resource', 'project_resource_metadata'], true, true],
  ['conversation', ['user_prompt', 'conversation_context', 'summary', 'instructions'], true, true],
  ['editor', ['user_prompt', 'ide_context'], true, true],
  ['tools', ['user_prompt', 'tool_result'], true, true],
  ['v1 removed only direct recall from summaries', ['user_prompt', 'memory_context'], true, false],
  ['workflow', ['user_prompt', 'workflow_context'], false, false],
  ['future', ['future_observation'], false, false],
  ['mixed unknown', ['user_prompt', 'opaque_memory'], false, false],
  ['whitespace', [' document_attachment '], false, false],
  ['inherited member', ['constructor'], false, false],
  ['auxiliary only', ['instructions', 'summary'], false, false],
  ['missing', undefined, false, false],
  ['malformed', ['user_prompt', null], false, false]
]
const entries = sources => [{ seq: 2, event: { kind: 'hook-event', event: 'outbound-response',
  outboundResponse: { phase: 'turn', status: 200, history: 'none', sources } } }]
const options = { requireAudit: true }
const checks = []
for (const [label, sources, expectedPack, expectedCursor] of observations) {
  const rows = entries(sources)
  const marker = { memoryProjection: 'excluded-v1' }
  const actualPack = !hasLegacyMemorySummary(rows, { ...marker, boundarySeq: 4 }, options)
  const actualCursor = memoryFreeResponseChain(rows, { ...marker, generation: 1 }, 1, 3, options)
  checks.push({ label: label + '/pack', expected: expectedPack, actual: actualPack },
    { label: label + '/cursor', expected: expectedCursor, actual: actualCursor })
}
const failed = checks.filter(t => t.actual !== t.expected).map(t => t.label)
offline.verify()
const result = { suite: 'r404-memory-cache-sources', root: offline.root, network: offline.network(),
  total: checks.length, passed: checks.length - failed.length, failed,
  moduleSHA256: createHash('sha256').update(fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n')).digest('hex') }
fs.writeFileSync(join(offline.root, 'results.json'), JSON.stringify({ ...result, checks }, null, 2), { flag: 'wx' })
console.log(JSON.stringify(result))
if (result.total !== 32 || failed.length) process.exitCode = 1
