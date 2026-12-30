'use strict'
const fixture = require('./r404-memory-continuity.json')
const matrix = fixture.protocols.flatMap(protocol => fixture.cases
  .filter(row => !row.protocol || row.protocol === protocol)
  .map(row => ({ ...row, protocol })))
const tags = Object.entries(fixture.markers)
const count = (text, marker) => text.split(marker).length - 1
function score(observations) {
  return matrix.map(row => {
    const { id, protocol } = row
    const observationsForRow = observations.filter(o => o.id === id && o.protocol === protocol)
    const result = { id, protocol, status: 'indeterminate', issues: [] }
    if (observationsForRow.length !== 1) {
      result.issues.push('missing or duplicate observation')
      return result
    }
    const m = observationsForRow[0]
    if (m.error || !['wire', 'chain', 'visible', 'current'].every(key => typeof m[key] === 'string') ||
        !Array.isArray(m.summaries) || !m.summaries.every(s => typeof s === 'string') ||
        !['cursor', 'delivered', 'memoryListed', 'recorded'].every(key => typeof m[key] === 'boolean')) {
      result.issues.push(m.error || 'missing evidence')
      return result
    }
    const issues = result.issues
    if (!m.delivered || !m.recorded) issues.push('missing successful turn or transcript')
    if (!m.current.includes(row.text.trim())) issues.push('missing current input')
    const effective = m.chain + '\n' + m.wire
    const original = fixture.cases.find(c => c.id === id[0] + '.open').text.match(/ACCESSORY_\w+/)[0]
    if (!effective.includes(original)) issues.push('lost first user reference')
    if (row.cleanCursor && protocol === 'responses' && !m.cursor) issues.push('lost a clean cursor')
    if (row.memory.length > 0 !== m.memoryListed) issues.push('memory source declaration')
    if (row.compression && (!m.summaries.length || !m.pack)) issues.push('missing compression evidence')
    for (const [tag, marker] of tags) {
      const allowed = row.memory.includes(tag)
      const copies = tag === 'layer1' ? row.literal || 0 : 0
      if (allowed && !m.current.includes(marker)) issues.push('missing ' + tag)
      if (!allowed && count(effective, marker) !== copies) issues.push('unexpected count ' + tag + '=' + count(effective, marker))
      if (copies === 1 && !m.current.includes(marker)) issues.push('user literal omitted')
      if (copies === 2 && !effective.includes(fixture.quotedReply)) issues.push('quoted answer omitted')
      if (count(m.visible, marker) !== (copies ? 2 : 0)) issues.push('visible history ' + tag)
      if (m.summaries.some(s => s.includes(marker))) issues.push('summary input ' + tag)
      if (row.compression && String(m.pack).includes(marker)) issues.push('saved summary ' + tag)
    }
    result.status = issues.length ? 'failed' : 'passed'
    return result
  })
}
module.exports = { fixture, matrix, score }
