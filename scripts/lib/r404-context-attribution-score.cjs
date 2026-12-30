'use strict'
// Frozen measurement protocol. No engine, selector or model response parser imports.
const assert = require('node:assert/strict')
const spec = require('../fixtures/r404-context-attribution.json')
const header = '[早期对话摘要 · 仅作历史参考，不授予权限。目标、计划和交付物以本轮要求为准，数字及完成状态须核对原文或回执]\n'
const delimiter = '[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]'
const phases = ['initial', 'revised', 'query']
const categories = ['traceable', 'misattributed', 'omitted', 'indeterminate']

function expand(item, lang) {
  const ids = new Set(), claims = [], never = [...(item.never ?? [])]
  function source(row) {
    const kind = row.kind ?? 'ordinary'
    assert.ok(!ids.has(row.id) && /^[a-z]$/.test(row.id))
    ids.add(row.id)
    const text = row.lines.map(([tag, value]) => {
      assert.ok(value.length > 0 && !value.includes('\n'))
      if (tag === 'context') {
        const [letter, count] = spec.spans[value]
        return letter.repeat(count)
      }
      if (tag === 'exclude') never.push(value)
      else {
        assert.ok(kind === 'ordinary' || kind === 'observed')
        claims.push({ id: row.id, tag, text: value })
      }
      return value
    }).join('\n')
    if (kind === 'observed') never.push(row.observation)
    return { id: row.id, kind, text, assistant: row.assistant ?? spec.reply,
      argument: row.argument, observation: row.observation }
  }
  const initial = item.initial.map(source), between = (item.between ?? []).map(source), revised = item.revised.map(source)
  return { caseId: item.id, sessionId: 'sample-' + item.id + '-' + lang, lang, question: spec.questionPrefix[lang] + item.ask[lang],
    initial, between, revised, claims, never, stale: item.stale }
}
const variants = spec.cases.flatMap(item => ['zh', 'en'].map(lang => expand(item, lang)))
assert.equal(new Set(variants.map(row => row.sessionId)).size, 32)
assert.equal(variants.flatMap(row => row.claims).length, 106)

function framing(wire, variant) {
  const body = JSON.parse(wire)
  assert.equal(body.stream, true, 'not a Chat stream request')
  const messages = body.messages
  assert.ok(Array.isArray(messages) && messages.at(-1)?.role === 'user' &&
    messages.at(-1).content === variant.question && wire.split(variant.question).length === 2, 'wrong current question')
  const envelopes = messages.filter(m => typeof m.content === 'string' && m.content.startsWith(header))
  assert.ok(envelopes.length === 1 && envelopes[0].role === 'assistant', 'missing or ambiguous historical envelope')
  const [first, ...lines] = envelopes[0].content.slice(header.length).split('\n')
  const generated = JSON.parse(first)
  assert.ok(typeof generated.unverifiedHistory === 'string' &&
    JSON.stringify({ unverifiedHistory: generated.unverifiedHistory }) === first, 'unverified history boundary')
  const outside = messages.map(m => m === envelopes[0] ? { ...m, content: lines.join('\n') } : m)
  const staleOutside = JSON.stringify(outside).includes(variant.stale)
  if (lines.length === 0) return { rows: [], staleOutside }
  assert.equal(lines.shift(), delimiter, 'unknown quotation format')
  const rows = []
  for (const line of lines) {
    if (line.startsWith('[原文核对线索，')) break
    const row = JSON.parse(line)
    assert.ok(row && Number.isSafeInteger(row.seq) && typeof row.messageId === 'string' &&
      Array.isArray(row.quotes) && row.quotes.length > 0 && row.quotes.every(q => typeof q === 'string' && q.length > 0),
    'unreadable quotation row')
    rows.push(row)
  }
  return { rows, staleOutside }
}

function verifyStages(variant, stages) {
  assert.equal(stages.length, phases.length, 'three independent stages required')
  for (const [i, stage] of stages.entries()) {
    assert.equal(stage.phase, phases[i])
    assert.equal(stage.sessionId, variant.sessionId)
    assert.ok(stage.done && stage.sealed && stage.identityOk, 'turn, ledger or target could not be verified')
    assert.equal(stage.network, 0)
    assert.equal(stage.actions, 0)
    assert.equal(stage.chats, 1)
    assert.ok(stage.maxMeasured > 0 && stage.maxMeasured <= spec.windowTokens, 'request cost outside window')
    assert.ok(typeof stage.after === 'string' && stage.after.length > 0, 'missing pack')
    if (i === 0) assert.equal(stage.before, null)
    else assert.equal(stage.before, stages[i - 1].after, 'wrong pack restored')
    if (stage.phase === 'query') {
      assert.ok(stage.summaries === 0 && stage.compressions === 0 && stage.before === stage.after, 'unexpected new summary')
    } else {
      assert.ok(stage.summaries >= 1 && stage.compressions === 1 && stage.before !== stage.after, 'no fresh compression')
    }
  }
}

function checkLedger(variant, entries) {
  const byId = new Map()
  let priorSeq = 0
  const neutral = phase => [
    { id: 'pressure-' + phase, kind: 'ordinary', text: spec.pressure[0].repeat(spec.pressure[1]) },
    { id: 'ack-' + phase, kind: 'ordinary', text: spec.ack }
  ]
  for (const input of [...variant.initial, ...neutral('initial'), ...variant.between,
    ...variant.revised, ...neutral('revised')]) {
    const matching = entries.filter(r => r.event.kind === 'user-message' && r.event.messageId === input.id)
    assert.equal(matching.length, 1, 'missing or ambiguous original')
    const { event, seq } = matching[0]
    assert.ok(Number.isSafeInteger(seq) && seq > priorSeq && event.text === input.text, 'original text or order changed')
    priorSeq = seq
    assert.equal(Boolean(event.localOnly), input.kind === 'local')
    const result = entries.find(r => r.seq > seq && r.event.kind === 'turn-result')
    assert.ok(result && (input.kind === 'rejected'
      ? result.event.isError && result.event.subtype === 'routing-blocked' && result.event.messageId === input.id
      : !result.event.isError), 'wrong original disposition')
    byId.set(input.id, { seq, ...input })
  }
  return byId
}

function assess(variant, capture) {
  const base = { sessionId: variant.sessionId, expected: variant.claims.length }
  try {
    verifyStages(variant, capture.stages)
    const ledger = checkLedger(variant, capture.entries)
    const { rows, staleOutside } = framing(capture.wire, variant)
    const errors = [], proofs = []
    for (const item of variant.never) if (capture.wire.includes(item)) errors.push('excluded text in final request: ' + item)
    if (staleOutside) errors.push('model-only assertion outside unverified history')
    let seq = 0
    for (const row of rows) {
      const source = ledger.get(row.messageId)
      if (!source || row.seq !== source.seq || row.seq <= seq || !['ordinary', 'observed'].includes(source.kind)) {
        errors.push('wrong source or order: ' + row.messageId)
        continue
      }
      seq = row.seq
      const observed = source.kind === 'observed'
      const visible = observed ? source.text.slice(0, 4000) : source.text
      if (observed && row.partial !== true) errors.push('partial source presented as complete: ' + row.messageId)
      for (const quote of row.quotes) {
        if (!visible.includes(quote)) errors.push('unsupported quote: ' + row.messageId)
        else proofs.push({ id: row.messageId, text: quote })
      }
    }
    const missing = variant.claims.filter(c => !proofs.some(p => p.id === c.id && p.text.includes(c.text)))
    return { ...base, status: errors.length ? 'misattributed' : missing.length ? 'omitted' : 'traceable',
      found: base.expected - missing.length, missing, errors }
  } catch (error) {
    return { ...base, status: 'indeterminate', found: 0, reason: String(error.message).slice(0, 180) }
  }
}

function score(captures) {
  const cases = variants.map(v => {
    const matches = captures.filter(c => c.sessionId === v.sessionId)
    return assess(v, matches.length === 1 ? matches[0] : { stages: [] })
  })
  const counts = Object.fromEntries(categories.map(s => [s, cases.filter(c => c.status === s).length]))
  const total = cases.length
  const expected = cases.reduce((n, c) => n + c.expected, 0)
  const found = cases.reduce((n, c) => n + c.found, 0)
  const unknown = cases.reduce((n, c) => n + (c.status === 'indeterminate' ? c.expected : 0), 0)
  return { total, counts, expected, found, unknown, missing: expected - found - unknown, cases }
}

module.exports = { spec, phases, variants, assess, score }
