'use strict'
// Frozen before any collection. No product import or provider calls.
const { createHash } = require('node:crypto')
const fixture = require('./r404-memory-horizon.json')
const matrix = Object.keys(fixture.layouts).flatMap(layout => Object.keys(fixture.profiles).flatMap(protocol =>
  fixture.cases.map(item => ({ id: ['harbor', layout, protocol, item.key].join('-'), item, layout, protocol }))))
const digest = wire => 'sha256:' + createHash('sha256').update(wire).digest('hex')
const count = (text, literal) => text.split(literal).length - 1
const text = msg => typeof msg.content === 'string' ? msg.content :
  msg.content.filter(block => typeof block.text === 'string').map(block => block.text).join('\n')
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const tokens = r => [r.old, r.new, r.hidden, r.blocked, ...r.turns.flat(), r.request].filter(Boolean)

function check(row, m) {
  const { id, item, protocol, layout } = row
  const issues = []
  if (!m || !m.evidence || !m.requests?.length) return { id, verdict: 'indeterminate', issues: [m?.detail || 'missing evidence or request'] }
  const a = m.evidence, config = fixture.layouts[layout]
  if (a.seedProcess === a.resumeProcess || !a.seedProcess || !a.resumeProcess || !a.sqlite || !a.snapshot ||
      a.session !== id || a.workspace !== id + '-project' || a.workItem !== id + '-work') issues.push('reopen identity')
  if (!a.sealedBefore || !a.sealedAfter || !a.prefixStable || a.noise !== config.events ||
      a.firstScreen !== Math.min(fixture.firstScreenLimit, a.entries) ||
      a.entries !== 3 * item.turns.length + 4 + config.events) issues.push('ledger or first screen')
  if (!a.oldPrompt?.includes(item.old) || !a.oldPrompt.includes(item.copy) || !a.mutated ||
      typeof a.latestPrompt !== 'string' || a.latestPrompt.includes(item.old) || (item.new && !a.latestPrompt.includes(item.new))) issues.push('memory transition')
  if (!m.completed || m.requests.length !== 1 || m.audits?.length !== 1) issues.push('request or completion count')
  if (!equal(m.users, [...item.turns.map(pair => pair[0]), item.request]) ||
      !equal(m.answers, [...item.turns.map(pair => pair[1]), fixture.reply])) issues.push('visible transcript')
  const other = fixture.cases.filter(candidate => candidate !== item).flatMap(tokens)
  const target = fixture.profiles[protocol]
  for (const [i, { wire, url }] of m.requests.entries()) {
    const body = JSON.parse(wire), audit = m.audits?.[i]
    const size = Buffer.byteLength(wire)
    const output = Math.max(...[body.max_tokens, body.max_completion_tokens, body.max_output_tokens].filter(Number.isFinite))
    if (body.model !== fixture.model || url !== target.origin + target.path || output !== fixture.output ||
        size + output > fixture.window || body.previous_response_id) issues.push('recipient, cursor or budget')
    if (audit?.status !== 200 || audit.bodyDigest !== digest(wire) || audit.bodyBytes !== size || audit.origin !== target.origin ||
        audit.model !== fixture.model || audit.provider !== target.name) issues.push('outbound receipt')
    if (other.some(literal => wire.includes(literal))) issues.push('other project')
    if ([item.old, item.hidden, item.blocked, fixture.padding.detail].some(literal => wire.includes(literal))) issues.push('revoked or local')
    const messages = body.messages ?? body.input
    const current = text(messages.findLast(message => message.role === 'user'))
    const conversation = messages.map(text).join('\n')
    if (!current.includes(item.request) || count(conversation, item.request) !== 1) issues.push('new question')
    if (audit?.sources?.includes('memory_context') !== Boolean(item.new) ||
        (item.new && (count(current, item.new) !== 1 || count(wire, item.new) !== 1))) issues.push('current memory')
    if (count(conversation, item.copy) !== item.turns.reduce((n, pair) => n + count(pair[0], item.copy), 0)) issues.push('user copy')
    let offset = -1
    for (const [index, pair] of item.turns.entries()) {
      for (const [author, literal] of pair.entries()) {
        const found = conversation.indexOf(literal)
        const source = messages.find(m => text(m).includes(literal))
        const role = author ? 'assistant' : 'user'
        const attributed = protocol === 'anthropic' ? source?.role === role : source && text(source).includes('[' + role + ']\n' + literal)
        if (!attributed || count(conversation, literal) !== 1 || found <= offset) issues.push(role + ' ' + index)
        if (found >= 0) offset = found
      }
    }
    if (offset >= conversation.indexOf(item.request)) issues.push('chronology')
  }
  return { id, verdict: issues.length ? 'fail' : 'pass', issues }
}

function score(records) {
  return matrix.map(row => {
    const attempt = records.filter(record => record.id === row.id)
    if (attempt.length > 1) return { id: row.id, verdict: 'fail', issues: ['duplicate record'] }
    try { return check(row, attempt[0]) }
    catch (error) { return { id: row.id, verdict: 'indeterminate', issues: ['invalid capture: ' + error.message] } }
  })
}
module.exports = { fixture, matrix, score }
