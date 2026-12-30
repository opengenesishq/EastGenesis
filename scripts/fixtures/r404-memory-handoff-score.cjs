'use strict'
// Synthetic scenarios and the score are fixed before observing any engine.
const { createHash } = require('node:crypto')
const fixture = require('./r404-memory-handoff.json')
const tasks = Object.keys(fixture.profiles).flatMap(protocol => fixture.cases.map(item =>
  ({ id: 'estuary-' + protocol + '-' + item.key, item, protocol })))
const matrix = tasks.flatMap(task => fixture.phases.map((phase, index) =>
  ({ task, phase, index, id: task.id + '.' + phase })))
const digest = wire => 'sha256:' + createHash('sha256').update(wire).digest('hex')
const count = (text, literal) => text.split(literal).length - 1
const plain = message => typeof message.content === 'string' ? message.content :
  message.content.filter(value => typeof value.text === 'string').map(value => value.text).join('\n')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function check({ task, index, id }, record) {
  const bad = [], { item, protocol } = task
  const a = record?.evidence
  if (!a || !record.requests?.length) return { id, verdict: 'indeterminate', issues: [record?.detail || 'no capture'] }
  const latest = index === 0 ? item.old : item.next
  const enabled = index !== 2
  const allowed = enabled ? latest : null
  if (!a.sourcePid || !a.currentPid || (a.currentPid === a.sourcePid) !== (index < 2) ||
      a.sessionId !== task.id || a.workspaceId !== task.id + '-project' || a.workItemId !== task.id + '-work' ||
      !a.sqlite || !a.snapshot || !a.ledger) bad.push('task, storage or process')
  if (!a.changeVerified || !a.originalApproved || !a.frozenIntact || !a.goalIntact) bad.push('unverified handoff')
  if (a.effectiveRead !== enabled || !a.currentApproved || a.currentApproved.length !== Number(Boolean(latest)) ||
      (latest && !a.currentApproved[0]?.includes(latest)) || !a.pending?.includes(item.pending)) bad.push('approval or preference')
  if (!same(record.users, item.asks.slice(0, index + 1)) ||
      !same(record.answers, fixture.replies.slice(0, index + 1))) bad.push('visible conversation')
  if (!record.completed || record.requests.length !== 1 || record.audits?.length !== 1) bad.push('delivery count')
  const profile = fixture.profiles[protocol]
  const others = fixture.cases.filter(other => other !== item)
    .flatMap(other => [other.objective, other.copy, other.old, other.next, other.pending, ...other.asks].filter(Boolean))
  for (const [i, { wire, url }] of record.requests.entries()) {
    const body = JSON.parse(wire), receipt = record.audits?.[i]
    const messages = body.messages ?? body.input
    const visible = messages.map(plain).join('\n')
    const current = plain(messages.findLast(message => message.role === 'user'))
    const bytes = Buffer.byteLength(wire)
    const output = Math.max(...[body.max_tokens, body.max_completion_tokens, body.max_output_tokens].filter(Number.isFinite))
    if (url !== profile.origin + profile.path || body.previous_response_id || body.model !== fixture.model ||
        output !== fixture.output || bytes + output > fixture.window) bad.push('target, cursor or limit')
    if (!receipt || receipt.status !== 200 || receipt.bodyDigest !== digest(wire) || receipt.bodyBytes !== bytes ||
        receipt.model !== fixture.model || receipt.origin !== profile.origin || receipt.provider !== profile.name) bad.push('receipt')
    if (receipt?.sources?.includes('memory_context') !== Boolean(allowed)) bad.push('undeclared or missing memory source')
    if (others.some(value => wire.includes(value))) bad.push('different project')
    if (wire.includes(item.pending)) bad.push('unapproved draft')
    const stale = [...new Set([item.old, item.next].filter(token => token && token !== allowed))]
    if (stale.some(value => wire.includes(value))) bad.push('stale or disabled memory')
    if (allowed && (count(wire, allowed) !== 1 || count(current, allowed) !== 1)) bad.push('missing or repeated active memory')
    const copies = item.asks.slice(0, index + 1).reduce((all, question) => all + count(question, item.copy), 0)
    if (count(visible, item.copy) !== copies + Number(allowed === item.old)) bad.push('copied phrase count')
    if (!current.includes(item.objective) || !current.includes(item.asks[index])) bad.push('goal or current question')
    let prior = -1
    for (let j = 0; j <= index; j++) {
      for (const value of j < index ? [item.asks[j], fixture.replies[j]] : [item.asks[j]]) {
        const position = visible.indexOf(value)
        if (position <= prior || count(visible, value) !== 1) bad.push('conversation order or literal')
        prior = position
      }
    }
  }
  return { id, verdict: bad.length ? 'fail' : 'pass', issues: [...new Set(bad)] }
}

function score(records) {
  return matrix.map(row => {
    const matches = records.filter(record => record.id === row.id)
    if (matches.length > 1) return { id: row.id, verdict: 'fail', issues: ['duplicate'] }
    try { return check(row, matches[0]) }
    catch (error) { return { id: row.id, verdict: 'indeterminate', issues: ['malformed capture: ' + error.message] } }
  })
}

module.exports = { fixture, tasks, matrix, score }
