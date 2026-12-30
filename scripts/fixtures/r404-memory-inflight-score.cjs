'use strict'
// Only use the committed input, the actual wire envelopes and their linked
// successful ancestors. Do not ask production code which rows were safe.
const { createHash } = require('node:crypto')
const fixture = require('./r404-memory-inflight.json')
const rows = fixture.groups.flatMap(group => fixture.actions.map(action => ({
  ...group, action, id: 'flight-' + group.protocol + '-' + group.at + '-' + action
})))
const sha = value => 'sha256:' + createHash('sha256').update(value).digest('hex')
const changed = action => ['withdraw', 'replace', 'disable'].includes(action)
const oldAfter = action => !changed(action)
const count = (input, value) => input.split(value).length - 1
function prompt(row, phase) {
  if (phase === 'resume') return fixture.resume
  const warm = phase === 'warm'
  return (warm ? fixture.warm : fixture.request + (row.tool ? '\n' + fixture.read : '')) +
    (row.fill ? '\n' + (warm ? 'm' : 'p').repeat(row.fill) : '')
}

function ancestry(request, previous) {
  const seen = new Set(), chain = []
  while (request) {
    if (seen.has(request.id)) throw Error('cyclic server reference')
    seen.add(request.id)
    chain.unshift(request.wire)
    const id = JSON.parse(request.wire).previous_response_id
    if (!id) break
    const matched = previous.filter(r => r.id === id && r.status === 200 && !r.summary)
    if (matched.length !== 1) throw Error('missing or ambiguous server reference')
    request = matched[0]
  }
  return chain.join('\n')
}
function validPanel(view, action) {
  const expected = action === 'withdraw' ? [] : [action === 'replace' ? fixture.revision : fixture.original]
  return view?.read === (action !== 'disable') && JSON.stringify(view.active) === JSON.stringify(expected) &&
    JSON.stringify(view.drafts) === JSON.stringify([fixture.pending])
}
function check(row, pair) {
  const { id, protocol, at, action } = row
  const fail = reason => ({ id, verdict: 'indeterminate', issues: [reason] })
  const live = pair?.live, resume = pair?.resume
  if (!live || !resume || live.pid === resume.pid || live.turns?.length !== (row.warm ? 2 : 1) ||
      resume.turns?.length !== 1) return fail(pair?.detail || 'missing independent process or turn')
  const turn = live.turns.at(-1), warm = row.warm && live.turns[0], next = resume.turns[0]
  const change = live.change, before = turn.requests.slice(0, change?.position)
  const trigger = before.at(-1)
  if (!trigger || change.at !== at || change.count !== 1 || !change.memoryIncluded ||
      !validPanel(change.before, 'keep') || !validPanel(change.after, action) ||
      (action === 'sibling' && !change.siblingConfirmed)) return fail(live.detail || 'missing activation or committed change')
  if (row.warm && (!warm.completed || warm.requests.filter(r => !r.summary).length !== 1)) return fail('warm history absent')
  if (at === 'summary') {
    if (!trigger.summary || trigger.status !== 200 || !trigger.answer?.includes(fixture.warmReference) ||
        !trigger.wire.includes(fixture.warmReference)) return fail('no observed source compression at change')
  } else if (!before[0].wire.includes(fixture.old) || !before[0].wire.includes(fixture.request)) {
    return fail('no active memory in first request')
  }
  if (row.tool && (before[0].status !== 200 || turn.reads < 1 || !change.toolStarted)) return fail('missing read attempt')
  if (row.reject) {
    const source = at === 'prior-cursor' ? warm.requests.at(-1) : before[0]
    if (trigger.status !== 400 || JSON.parse(trigger.wire).previous_response_id !== source.id ||
        (row.tool && !trigger.wire.includes(fixture.observation))) return fail('no real cursor rejection')
  }
  const issues = []
  const bad = msg => issues.push(msg)
  if (live.providerId !== resume.providerId || JSON.stringify(live.connection) !== JSON.stringify(resume.connection) ||
      !live.connection?.generationId) bad('connection changed')
  for (const phase of [live, resume]) {
    if (!phase.sqlite || !phase.ledger || !phase.snapshot || !phase.history || phase.network !== 0) bad('storage or isolation')
    if (!validPanel(phase.panel, action)) bad('restored preference or approved version')
    if (phase.users.filter(s => s === prompt(row, 'active')).length !== 1) bad('local user original missing or duplicated')
  }
  if (row.warm && !resume.users.includes(prompt(row, 'warm'))) bad('warm user missing')
  if (!resume.users.includes(fixture.resume)) bad('new user missing')
  const trace = [], previous = [], profile = fixture.profiles[protocol]
  const stopped = !turn.completed
  const subsequent = turn.requests.slice(change.position)
  for (const t of [...live.turns, next]) {
    if (t.results !== 1 || t.requests.length !== t.audits.length) bad('terminal or receipt count')
    if (t.reads !== (t === turn && row.tool ? 1 : 0) || t.toolResults !== t.reads) bad('tool execution or receipt count')
    if (t !== turn && !t.completed) bad('adjacent turn did not complete')
    for (const [i, request] of t.requests.entries()) {
      const body = JSON.parse(request.wire), audit = t.audits[i]
      const bytes = Buffer.byteLength(request.wire)
      const out = Math.max(...[body.max_tokens, body.max_completion_tokens, body.max_output_tokens].filter(Number.isFinite))
      if (body.model !== fixture.model || request.url !== profile.origin + profile.path ||
          !(out > 0) || bytes + out > fixture.window) bad('target or size')
      if (audit?.status !== request.status || audit.bodyDigest !== sha(request.wire) || audit.bodyBytes !== bytes ||
          audit.origin !== profile.origin || audit.provider !== profile.name || audit.model !== fixture.model ||
          audit.phase !== (request.summary ? 'summary' : 'turn')) bad('transmission receipt')
      const chain = ancestry(request, previous), after = t === next || (t === turn && i >= change.position)
      const old = count(chain, fixture.old), copies = count(chain, fixture.citation), revised = count(chain, fixture.next)
      const stage = t === next ? 'resume' : t === turn ? after ? 'continued' : 'before' : 'warm'
      if (chain.includes(fixture.pending) || chain.includes(fixture.sibling)) bad('foreign or draft included')
      if (request.summary) {
        if (old || revised) bad('derived memory in summary')
        if (request.answer.includes(fixture.warmReference) && !request.wire.includes(fixture.warmReference)) bad('invented summary')
      }
      if (after && changed(action) && old) bad(stage + (request.wire.includes(fixture.old) ? ' stale body' : ' stale reference'))
      if (after && !request.summary && oldAfter(action) && !old) bad('unchanged memory removed')
      if (revised && (action !== 'replace' || !after)) bad('unapproved revision')
      if (t === turn && !request.summary && (!chain.includes(fixture.request) || copies < 1)) bad('current user quotation lost')
      if (t === turn && after && row.tool && !(chain.includes(fixture.call.id) && chain.includes(fixture.observation))) {
        bad('read and result not paired')
      }
      if (t === next && !request.summary) {
        if (!chain.includes(fixture.resume)) bad('missing new request')
        if (turn.completed && (!chain.includes(fixture.userReference) || !chain.includes(fixture.citation))) bad('sent user quotation lost')
        if (Boolean(revised) !== (action === 'replace')) bad('current correction absent or stale')
        if (Boolean(audit?.sources?.includes('memory_context')) !== (oldAfter(action) || action === 'replace')) bad('new memory receipt')
      }
      if (request.status !== (request === trigger && row.reject ? 400 : 200)) bad('unexpected HTTP result')
      trace.push({ stage, summary: request.summary, status: request.status, sha256: sha(request.wire), bytes,
        id: request.id, cursor: body.previous_response_id, old, inline: count(request.wire, fixture.old), copies, revised })
      previous.push(request)
    }
  }
  if (stopped) {
    if (!changed(action) || subsequent.length || !/记忆|memory/i.test(turn.reason) ||
        !/重试|再试|重新|retry|try again/i.test(turn.reason)) bad('unexplained stop or false positive')
  } else if (subsequent.filter(r => !r.summary).length !== 1) bad('missing or repeated continuation')
  if (next.requests.filter(r => !r.summary).length !== 1) bad('missing or repeated follow-up')
  return { id, verdict: issues.length ? 'fail' : 'pass', issues: [...new Set(issues)], stopped, trace }
}
function score(pairs) {
  return rows.map(row => {
    const found = pairs.filter(pair => pair.id === row.id)
    if (found.length > 1) return { id: row.id, verdict: 'fail', issues: ['duplicate capture'] }
    try { return check(row, found[0]) }
    catch (error) { return { id: row.id, verdict: 'indeterminate', issues: ['incomplete capture: ' + error.message] } }
  })
}
module.exports = { fixture, rows, prompt, score }
