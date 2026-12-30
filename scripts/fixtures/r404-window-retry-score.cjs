'use strict'
const { isDeepStrictEqual: same } = require('node:util')
const { createHash } = require('node:crypto')
const fixture = require('./r404-window-retry.json')
const text = row => row.opening + row.fill.repeat(fixture.bytes - Buffer.byteLength(row.opening + row.closing)) + row.closing
const submitted = row => [row.edit, text(row)].filter(Boolean).join('\n\n')
const count = (body, value) => body.split(value).length - 1
const digest = value => 'sha256:' + createHash('sha256').update(value).digest('hex')
const matches = (slot, original, expected) => slot?.text === expected &&
  same(slot.images, original.images) && same(slot.documents, original.documents)
const wire = (m, model, window) => {
  if (m.requests.length !== 1 || m.audits.length !== 1) return false
  const request = m.requests[0], receipt = m.audits[0], body = JSON.parse(request.wire)
  const bytes = Buffer.byteLength(request.wire)
  return request.url === fixture.endpoint && body.model === model && body.max_tokens === fixture.reserve &&
    bytes + fixture.reserve <= window && receipt.status === 200 && receipt.bodyBytes === bytes &&
    receipt.bodyDigest === digest(request.wire) && receipt.model === model
}
const messages = m => JSON.parse(m.requests[0].wire).messages.flatMap(message =>
  Array.isArray(message.content) ? message.content.map(part => part.text ?? part.image_url?.url ?? '') :
    [message.content ?? '']).join('\n')
const rows = fixture.cases.flatMap(row => fixture.phases.map(phase => ({ id: row.order + '.' + phase, phase, row })))
const matrix = rows.concat(fixture.guards.map(phase => ({ id: 'guard.' + phase, phase })))

function assess({ phase, row }, m) {
  switch (phase) {
    case 'accepted':
      return wire(m, fixture.model, fixture.window) && count(messages(m), row.initial) === 1 && m.answer === row.reply
    case 'refused':
      return m.turns.length === (row.order === 'race' ? 2 : 1) &&
        new Set(m.turns.map(t => t.id)).size === m.turns.length &&
        m.turns.every(t => t.id && t.id === t.result.messageId && t.result.isError && t.result.subtype === 'routing-blocked' &&
          t.result.contextOverflow?.messageId === t.id && t.result.contextOverflow.limit === fixture.window &&
          t.result.contextOverflow.used > fixture.window && t.requests === 0 && t.audits === 0 && t.sends === 1)
    case 'return':
      return matches(m.other, m.otherOriginal, fixture.other.draft) && m.original.images.length === 1 &&
        m.original.documents.length === 1 && m.original.images[0].id === m.otherOriginal.images[0].id &&
        m.original.images[0].path !== m.otherOriginal.images[0].path &&
        m.original.documents[0].id !== m.otherOriginal.documents[0].id &&
        (row.edit ? m.slot.text === row.edit && matches(m.staged, m.original, text(row)) :
          matches(m.slot, m.original, text(row)) || matches(m.staged, m.original, text(row))) &&
        m.requests === 0 && m.exports === 0 && m.otherNotice === false
    case 'copy':
      if (row.order === 'early' && m.durable === text(row) && !m.attempts.length) return m.requests === 0
      return m.requests === 0 && m.attempts.length === 4 &&
        m.attempts.every((event, i) => event.result === ['cancelled', 'exists', 'failed', 'saved'][i] &&
          event.id === row.id && event.text === text(row) && event.unchanged && event.statusShown) &&
        m.existing === 'DO NOT OVERWRITE' && m.file === text(row)
    case 'switch':
      return m.model === fixture.nextModel && m.requests === 0 && m.sends === 0 && m.staleRejected &&
        m.oldDigest && m.newDigest && m.oldDigest !== m.newDigest && matches(m.slot, m.original, submitted(row))
    case 'manual': {
      if (m.sends !== 1 || m.answer !== row.replyAfter || !wire(m, fixture.nextModel, fixture.nextWindow)) return false
      const body = messages(m)
      return [row.initial, row.reply, submitted(row), row.mark, row.document, fixture.image].every(s => count(body, s) === 1) &&
        ![fixture.other.draft, fixture.other.document, ...fixture.cases.filter(t => t.id !== row.id).flatMap(t => [t.mark, t.anchor, t.document])]
          .some(s => body.includes(s))
    }
    case 'record':
      return m.sealed && m.empty && same(m.acceptedUsers, [row.initial, submitted(row)]) &&
        same(m.answers, [row.reply, row.replyAfter]) && same(m.refusedUsers, Array(row.order === 'race' ? 2 : 1).fill(text(row))) &&
        m.tools === 0 && matches(m.other, m.otherOriginal, fixture.other.draft)
    case 'restart': {
      if (m.automatic !== 0 || m.id !== row.id || !m.sealed || !m.exactAccepted || !wire(m, fixture.nextModel, fixture.nextWindow)) return false
      const body = messages(m)
      return [row.initial, row.reply, row.mark, row.replyAfter, row.question].every(s => count(body, s) === 1) &&
        !body.includes(fixture.other.document) && !body.includes(fixture.other.draft)
    }
    case 'oversized':
      return m.result === 'saved' && m.saved === '审'.repeat(fixture.oversized) && m.unchanged && !m.persisted && m.sends === 0
    case 'invalid-unicode':
    case 'wrong-window':
      return m.result === 'failed' && m.dialogs === 0 && !m.written
    case 'changed-owner':
      return m.result === 'failed' && m.dialogs === 1 && !m.written
    case 'unverified':
      return !m.beforeReview && !m.beforeClick && m.saved === text(fixture.cases[0]) && m.sends === 0 && m.unchanged
    case 'resolved':
      return m.empty && m.staleNotice === false && m.sends === 0 && m.requests === 0 && !m.attachments
  }
}

function score(records) {
  return matrix.map(item => {
    const found = records.filter(m => m?.id === item.id)
    const m = found[0]
    if (found.length !== 1 || m.error || !m.evidence || typeof m.evidence !== 'object') {
      return { id: item.id, status: 'indeterminate', detail: m?.error ?? 'missing or duplicate observation' }
    }
    try {
      return { id: item.id, status: assess(item, m.evidence) ? 'passed' : 'failed', ...(m.detail ? { detail: m.detail } : {}) }
    } catch { return { id: item.id, status: 'indeterminate', detail: 'malformed evidence' } }
  })
}
module.exports = { fixture, text, submitted, matrix, score }
