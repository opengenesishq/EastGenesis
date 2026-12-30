// Standalone test for the session stream + preview helpers: the Claude-like
// "stream + inline preview" pair. Both are pure (no DOM / node globals / network)
// and independently unit-testable.
// Run with: node --import ./scripts/run-spec.mjs scripts/session-stream-preview.spec.ts
import {
  renderAgentPreview,
  concatStreamText,
  truncateToBytes,
  previewableAgentEvent,
  DEFAULT_PREVIEW_MAX_BYTES,
  type AgentTextEvent
} from '../src/main/session/stream-preview'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}

console.log('== DoD1: renderAgentPreview — agent intermediate product -> preview ==')
check('text-delta -> text preview', renderAgentPreview({ kind: 'text-delta', text: 'building plan' }), {
  type: 'text',
  text: 'building plan',
  truncated: false,
  maxLength: DEFAULT_PREVIEW_MAX_BYTES
})
check('thinking-delta -> thinking preview', renderAgentPreview({ kind: 'thinking-delta', text: 'hmm' }), {
  type: 'thinking',
  text: 'hmm',
  truncated: false,
  maxLength: DEFAULT_PREVIEW_MAX_BYTES
})
check('tool-result -> tool preview', renderAgentPreview({ kind: 'tool-result', content: 'grep done' }), {
  type: 'tool',
  text: 'grep done',
  truncated: false,
  maxLength: DEFAULT_PREVIEW_MAX_BYTES
})
check('long text is truncated + flagged', renderAgentPreview({ kind: 'text-delta', text: 'abcde' }, { maxPreviewBytes: 3 }), {
  type: 'text',
  text: 'abc',
  truncated: true,
  maxLength: 3
})
check('empty text renders empty, not truncated', renderAgentPreview({ kind: 'text-delta', text: '' }), {
  type: 'text',
  text: '',
  truncated: false,
  maxLength: DEFAULT_PREVIEW_MAX_BYTES
})

console.log('== DoD1: previewableAgentEvent maps the AgentEvent streaming subset ==')
check('text-delta maps', previewableAgentEvent({ kind: 'text-delta', text: 'x' } as AgentTextEvent), { kind: 'text-delta', text: 'x' })
check('tool-result maps', previewableAgentEvent({ kind: 'tool-result', content: 'y' } as AgentTextEvent), { kind: 'tool-result', content: 'y' })
check('non-text event -> null', previewableAgentEvent({ kind: 'status', status: 'running' } as AgentTextEvent), null)

console.log('== DoD2: concatStreamText — no reordering on out-of-order seq ==')
check('out-of-order seq re-sorted', concatStreamText([
  { seq: 2, text: 'c' },
  { seq: 0, text: 'a' },
  { seq: 1, text: 'b' }
]), { text: 'abc', ordered: false, truncated: false, chunkCount: 3, droppedEmpty: 0 })
check('already-ordered stays ordered', concatStreamText([
  { seq: 0, text: 'x' },
  { seq: 1, text: 'y' }
]), { text: 'xy', ordered: true, truncated: false, chunkCount: 2, droppedEmpty: 0 })

console.log('== DoD2: empty deltas are dropped, not concatenated ==')
check('empty deltas dropped', concatStreamText([
  { seq: 1, text: '' },
  { seq: 2, text: 'hi' },
  { seq: 3, text: '' }
]), { text: 'hi', ordered: true, truncated: false, chunkCount: 3, droppedEmpty: 2 })
check('no seq -> arrival order, ordered=true', concatStreamText([{ text: 'foo' }, { text: 'bar' }]), {
  text: 'foobar',
  ordered: true,
  truncated: false,
  chunkCount: 2,
  droppedEmpty: 0
})

console.log('== DoD2: oversized single chunk clipped on character boundary ==')
check('oversized chunk clipped + flagged', concatStreamText([{ seq: 1, text: 'abcdef' }], { maxChunkBytes: 3 }), {
  text: 'abc',
  ordered: true,
  truncated: true,
  chunkCount: 1,
  droppedEmpty: 0
})
check('total cap clips final text', concatStreamText(
  [{ seq: 1, text: 'abcd' }, { seq: 2, text: 'efgh' }],
  { maxTotalBytes: 4 }
), { text: 'abcd', ordered: true, truncated: true, chunkCount: 2, droppedEmpty: 0 })

console.log('== DoD2: multi-byte UTF-8 never split at a byte boundary ==')
check('truncate mid Chinese on char boundary (CJK = 3 UTF-8 bytes)', truncateToBytes('你好世界', 4), { text: '你', truncated: true })
check('exact byte fit keeps full string (6 bytes for two chars)', truncateToBytes('你好', 6), { text: '你好', truncated: false })
check('zero cap drops content but flags truncation', truncateToBytes('x', 0), { text: '', truncated: true })
check('emoji boundary stops before the 4-byte unit (not split)', truncateToBytes('a😀b', 4), { text: 'a', truncated: true })
check('emoji exact 6-byte fit keeps full string', truncateToBytes('a😀b', 6), { text: 'a😀b', truncated: false })

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
