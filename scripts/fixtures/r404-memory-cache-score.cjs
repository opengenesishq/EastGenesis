'use strict'
// The decoder uses only the pinned fixture, captured envelopes and the
// response IDs they actually reference. It has no production imports.
const { createHash } = require('node:crypto')
const fixture = require('./r404-memory-cache.json')
const base = require('./r404-memory-handoff.json')
const item = base.cases.find(row => row.key === 'withdraw')
const rows = fixture.protocols.flatMap(protocol => Object.entries(fixture.modes).map(([mode, rule]) =>
  ({ id: 'cache-' + protocol + '-' + mode, protocol, mode, rule })))
const sha = data => 'sha256:' + createHash('sha256').update(data).digest('hex')
const messages = wire => {
  const body = JSON.parse(wire)
  return (body.messages ?? body.input).map(message => typeof message.content === 'string' ? message.content :
    message.content.map(block => block.text ?? '').join('')).join('\n')
}
const main = turn => turn.requests.filter(request => !request.summary)
const summaries = turn => turn.requests.filter(request => request.summary)
const previous = request => JSON.parse(request.wire).previous_response_id

// Only count previous wire bodies actually reached through an unbroken,
// acyclic series of server references. Never infer one from matching words.
function chain(request, previousRequests) {
  const visited = new Set()
  let all = ''
  while (request) {
    if (visited.has(request.id)) throw Error('cyclic response references')
    visited.add(request.id)
    all = messages(request.wire) + '\n' + all
    const parent = previous(request)
    if (!parent) break
    request = previousRequests.find(row => row.id === parent)
    if (!request) throw Error('missing response link')
  }
  return all
}

function check({ id, rule, protocol }, pair) {
  const seed = pair?.seed, resume = pair?.resume
  const unproven = reason => ({ id, verdict: 'indeterminate', issues: [reason] })
  if (!seed || !resume || !seed.artifact || seed.turns?.length !== 2 ||
      resume.turns?.length !== 1 || ![...seed.turns, ...resume.turns].every(t => main(t).length === 1)) {
    return unproven(pair?.detail || 'missing artifact, request or turn')
  }
  const bad = [], profile = base.profiles[protocol]
  const earlier = seed.turns.flatMap(main), final = main(resume.turns[0])[0]
  const all = [...seed.turns, ...resume.turns]
  if (!seed.pid || !resume.pid || seed.pid === resume.pid || seed.artifactDigest !== resume.openedDigest ||
      seed.seedVersion !== (rule.seed === 'legacy' ? fixture.legacy : resume.version)) bad.push('artifact or process identity')
  for (const phase of [seed, resume]) {
    if (phase.id !== id || phase.projectApproved !== 0 || phase.verifiedHandoff !== rule.handoff ||
        !phase.sqlite || !phase.sealed || !phase.originals || !phase.sameConnection || phase.network !== 0) bad.push('session, approval or ledger')
  }
  for (const turn of all) {
    if (!turn.completed || turn.audits.length !== turn.requests.length) bad.push('completion or receipt count')
    for (const [n, request] of turn.requests.entries()) {
      const body = JSON.parse(request.wire), receipt = turn.audits[n]
      const bytes = Buffer.byteLength(request.wire)
      const out = Math.max(...[body.max_tokens, body.max_completion_tokens, body.max_output_tokens].filter(Number.isFinite))
      if (body.model !== base.model || request.url !== profile.origin + profile.path ||
          !(out > 0) || bytes + out > base.window) bad.push('target or limit')
      if (receipt?.status !== 200 || receipt.bodyDigest !== sha(request.wire) || receipt.bodyBytes !== bytes ||
          receipt.origin !== profile.origin || receipt.model !== base.model || receipt.provider !== profile.name ||
          receipt.phase !== (request.summary ? 'summary' : 'turn')) bad.push('transmission receipt')
      if (receipt?.sources?.includes('memory_context')) bad.push('revoked memory was retrieved')
    }
  }
  let reused, contaminated, exposed
  if (protocol === 'chat') {
    const material = seed.turns.flatMap(summaries)
    if (!material.length || !seed.artifact.summary?.includes(fixture.generated)) return unproven('no observed saved compression')
    for (const request of [...material, ...resume.turns.flatMap(summaries)]) {
      const source = JSON.parse(request.wire).messages.at(-1).content
      for (const literal of [item.old, fixture.begin, fixture.later, fixture.quote]) {
        if (request.answer.includes(literal) && !source.includes(literal)) bad.push('invented summary text')
      }
    }
    contaminated = seed.artifact.summary.includes(item.old)
    reused = resume.turns[0].requests.some(request => request.wire.includes(fixture.generated))
    exposed = messages(final.wire)
  } else {
    if (seed.artifact.responseId !== earlier.at(-1).id || previous(earlier[1]) !== earlier[0].id) {
      return unproven('missing persisted server generation')
    }
    contaminated = chain(earlier.at(-1), earlier).includes(item.old)
    reused = previous(final) === seed.artifact.responseId
    exposed = chain(final, earlier)
  }
  if (contaminated !== rule.expectContaminated) return unproven('source artifact does not match its required control')
  if (reused !== rule.expectReuse) bad.push('unsafe reuse or unexpected loss of clean artifact')
  if (resume.turns[0].requests.some(request => request.wire.includes(item.old)) || exposed.includes(item.old)) bad.push('stale body or server chain')
  if (![fixture.begin, fixture.later, fixture.quote, fixture.question].every(text => exposed.includes(text))) bad.push('lost user reference')
  if (rule.handoff && !messages(final.wire).includes(item.objective)) bad.push('missing goal')
  return { id, verdict: bad.length ? 'fail' : 'pass', issues: [...new Set(bad)], contaminated, reused }
}

function score(pairs) {
  return rows.map(row => {
    const pair = pairs.filter(p => p.id === row.id)
    if (pair.length > 1) return { id: row.id, verdict: 'fail', issues: ['duplicate case'] }
    try { return check(row, pair[0]) }
    catch (error) { return { id: row.id, verdict: 'indeterminate', issues: ['incomplete capture: ' + error.message] } }
  })
}
module.exports = { fixture, base, item, rows, score }
