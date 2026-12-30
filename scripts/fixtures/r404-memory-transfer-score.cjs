'use strict'
// The scorer only accepts observations. No imports from either engine.
const { createHash } = require('node:crypto')
const { isDeepStrictEqual: equal } = require('node:util')
const fixture = require('./r404-memory-transfer.json')
const matrix = fixture.cohorts.flatMap(cohort => fixture.routes.flatMap(route =>
  fixture.phases.map((phase, index) => ({ id: [cohort, route.id, phase].join('.'), cohort, route, phase, index }))))
const messageId = (cohort, route, i) => route.turns[i === 2 && cohort === 'reuse' ? 0 : i].messageId
const sha = text => createHash('sha256').update(text).digest('hex')
const count = (text, token) => text.split(token).length - 1
const tokens = route => [route.anchor, route.quote, route.correction, ...Object.values(route.memory),
  ...route.items.map(item => item.body.match(/(?:AISLE|CARD)_[0-9A-F]+/)[0])]
const plain = content => typeof content === 'string' ? content : Array.isArray(content)
  ? content.filter(part => ['text', 'input_text', 'output_text'].includes(part.type)).map(part => part.text).join('') : ''

function inspectTools(events, route, completed, issues) {
  const calls = events.filter(e => e.kind === 'assistant-message').flatMap(e => e.blocks.filter(b => b.type === 'tool_use'))
  const results = events.filter(e => e.kind === 'tool-result')
  if (calls.length !== 2 || results.length !== 2 || events.some(e => /^permission-/.test(e.kind))) {
    issues.push('unexpected tools or permissions')
  }
  for (const [i, item] of route.items.entries()) {
    const call = calls[i], result = results[i]
    if (call?.id !== item.id || call.name !== item.name || !equal(call.input, item.input) ||
        result?.toolUseId !== item.id || result.content !== item.body || result.isError !== item.isError ||
        (completed && result.contentDigest !== 'sha256:' + sha(item.body))) {
      issues.push((completed ? 'observation ' : 'ledger ') + item.name)
    }
  }
}

function inspectTransfer(first, messages, text, route, audit, mode, issues) {
  if (messages.some(m => m.tool_calls?.length || m.role === 'tool' || /^function_call/.test(m.type) ||
      (Array.isArray(m.content) && m.content.some(b => /^tool_(use|result)$/.test(b.type))))) {
    issues.push('executable historical tools')
  }
  if ([route.from, route.to].includes('anthropic')) {
    if (mode !== 'completed_tools_v1' || !audit?.sources?.includes('workflow_context') ||
        !text.includes('## EastGenesis completed work observations')) issues.push('missing completed-work manifest')
    let observations = []
    try {
      observations = JSON.parse(text.split('\n').find(line => line.startsWith('[{"seq":'))).map(o => o.value)
      inspectTools(observations, route, true, issues)
    } catch { issues.push('missing historical JSON') }
    const original = observations.filter(e => e?.kind === 'user-message').map(e => e.text)
    if (!equal(original.slice(0, 2), route.turns.slice(0, 2).map(t => t.user))) issues.push('history role or order')
  } else {
    if (mode) issues.push('unexpected cross-engine grant')
    for (const item of route.items) {
      const call = '[assistant tool_call id=' + item.id + ' name=' + item.name + ']'
      const result = '[tool_result id=' + item.id + ' error=' + item.isError + ' content_omitted=true chars=' +
        item.body.length + ' sha256=' + sha(item.body) + ']'
      if (count(text, call) !== 1 || count(text, result) !== 1 || text.indexOf(call) > text.indexOf(result) ||
          first.includes(item.body.match(/(?:AISLE|CARD)_[0-9A-F]+/)[0])) issues.push('receipt-only ' + item.name)
    }
  }
}

function examine(row, m, issues) {
  const { route, index, cohort } = row
  const target = fixture.profiles[index < 2 ? route.from : route.to]
  const expected = index === 0 ? 3 : 1
  if (!m.delivered || m.requests.length !== expected || m.audits.length !== expected) issues.push('delivery or audit count')
  if (!m.sealed || m.session !== route.id || m.project !== route.id + '-project' ||
      (index >= 2 && m.sharedOverride !== false)) issues.push('session boundary or shared setting')
  const users = m.events.filter(e => e.kind === 'user-message')
  const answers = m.events.filter(e => e.kind === 'assistant-message').map(e => plain(e.blocks)).filter(Boolean)
  const prior = route.turns.slice(0, index + 1)
  if (!equal(users.map(e => [e.messageId, e.text]), prior.map((t, i) => [messageId(cohort, route, i), t.user])) ||
      !equal(answers, prior.map(t => t.answer))) issues.push('visible transcript')
  const starts = m.events.filter(e => e.kind === 'tool-start')
  if (!equal(starts.map(e => [e.toolUseId, e.name]), route.items.map(t => [t.id, t.name]))) issues.push('tool executions')
  inspectTools(m.events, route, false, issues)
  const visible = [...users.map(e => e.text), ...answers].join('\n')
  const other = fixture.routes.filter(r => r.id !== route.id).flatMap(tokens)
  if ([...other, ...Object.values(route.memory)].some(token => visible.includes(token))) issues.push('visible memory leak')
  const { first, updated, project, unapproved } = route.memory
  const allowed = [[first, project], [updated, project], [updated], []][index]
  const forbidden = [first, updated, project, unapproved].filter(token => !allowed.includes(token))
  for (const [n, request] of m.requests.entries()) {
    const { wire, url } = request
    const body = JSON.parse(wire), audit = m.audits[n]
    const size = Buffer.byteLength(wire)
    const output = Math.max(...[body.max_tokens, body.max_completion_tokens, body.max_output_tokens].filter(Number.isFinite))
    if (body.model !== fixture.model || url !== target.origin + target.path ||
        output !== fixture.outputLimit || size + output > fixture.window) issues.push('target or capacity ' + n)
    if (audit?.status !== 200 || audit.bodyDigest !== 'sha256:' + sha(wire) ||
        audit.bodyBytes !== size || audit.origin !== target.origin || audit.model !== fixture.model ||
        audit.provider !== target.name) issues.push('transport receipt ' + n)
    if (other.some(token => wire.includes(token))) issues.push('cross-project input ' + n)
    if (forbidden.some(token => wire.includes(token))) issues.push('revoked or pending memory ' + n)
    if (n > 0) {
      const item = route.items[n - 1]
      if (!wire.includes(item.id) || !wire.includes(item.body)) issues.push('missing live result ' + item.name)
      continue
    }
    if (body.previous_response_id) issues.push('retired response cursor')
    const messages = body.messages ?? body.input
    const text = messages.map(m => plain(m.content)).join('\n')
    const current = plain(messages.findLast(m => m.role === 'user')?.content)
    if (audit?.sources?.includes('memory_context') !== Boolean(allowed.length)) issues.push('memory declaration')
    if (allowed.some(token => count(current, token) !== 1 || count(wire, token) !== 1)) issues.push('authorized memory')
    if (count(text, route.quote) !== (index === 0 ? 2 : 1)) issues.push('user quote count')
    if (!current.includes(route.turns[index].user)) issues.push('current user')
    let position = -1
    for (const [i, turn] of prior.entries()) {
      const offset = text.indexOf(turn.user)
      if (count(text, turn.user) !== 1 || offset <= position) issues.push('user original ' + i)
      if (i !== index && !text.includes(turn.answer)) issues.push('assistant original ' + i)
      position = offset
    }
    if (index >= 2) inspectTransfer(wire, messages, text, route, audit, m.mode, issues)
  }
}

function score(observations) {
  return matrix.map(row => {
    const result = { id: row.id, status: 'indeterminate', issues: [] }
    const candidates = observations.filter(m => m?.id === row.id)
    const m = candidates[0]
    if (candidates.length !== 1 || m.error || !['requests', 'events', 'audits'].every(k => Array.isArray(m[k])) ||
        !['delivered', 'sealed'].every(k => typeof m[k] === 'boolean')) {
      result.issues.push(m?.error || 'missing, duplicate or incomplete evidence')
      return result
    }
    try {
      examine(row, m, result.issues)
      result.status = result.issues.length ? 'failed' : 'passed'
    } catch { result.issues.push('malformed observation') }
    return result
  })
}
module.exports = { fixture, matrix, messageId, score }
