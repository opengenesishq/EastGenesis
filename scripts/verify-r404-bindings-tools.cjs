'use strict'

// node --import tsx scripts/verify-r404-bindings-tools.cjs
// The upstream fixture supplies an isolated profile, denylisted shell, Electron
// stub, actual bounded write grants and actual effect reconciliation.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { dirname, join } = require('node:path')
const { catalog } = require('./fixtures/r404-bindings.cjs')
const { grade, match } = require('./verify-r404-bindings-oracle.cjs')
const sandbox = join(process.cwd(), 'tmp', 'r404')
fs.mkdirSync(sandbox, {recursive: true})
const scratch = fs.mkdtempSync(join(sandbox, 'bindings-'))
for (const key of ['TMP', 'TEMP', 'TMPDIR', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME']) process.env[key] = scratch
const { fixture } = require('./code-edit-review-required.cjs')
const { inspectSingleReturn } = require('../src/main/agent/return-expression-review.ts')
const { modelCodeEditOutput } = require('../src/main/agent/code-edit-output.ts')

const stats = () => ({ tested: 0, accepted: 0, correctRejected: 0, exact: 0, missed: 0, unexpected: 0,
  faulty: 0, faultyHints: 0, intended: 0, intendedHints: 0, other: 0, otherHints: 0 })
const proposals = stats(), receipts = stats(), projection = stats()
const runs = { projects: 0, attempted: 0, confirmed: 0, readback: 0, unverified: 0,
  beforeFailed: 0, afterPassed: 0, afterFailed: 0, afterWrong: 0, examples: 0 }
const failures = []
const digest = s => createHash('sha256').update(s).digest('hex')
const args = caller => ({ file_path: caller.path,
  replacements: [{old_str: '  ' + caller.from, new_str: '  ' + caller.to}] })

function record(counter, caller, accepted, moves = []) {
  const score = match(caller, moves)
  counter.tested++
  if (accepted) counter.accepted++
  if (!accepted && caller.shouldPass) counter.correctRejected++
  if (score.exact) counter.exact++
  counter.missed += score.missed
  counter.unexpected += score.unexpected
  const category = !caller.shouldPass ? 'faulty' : caller.moves.length ? 'intended' : 'other'
  counter[category]++
  if (moves.length) counter[category + 'Hints']++
}

function write(cwd, file, content) {
  const path = join(cwd, file)
  fs.mkdirSync(dirname(path), {recursive:true})
  fs.writeFileSync(path, content, {flag:'wx'})
}

async function inspect(sample) {
  const cwd = join(scratch, 'proposal-' + sample.id)
  write(cwd, sample.dependency, sample.service)
  for (const caller of sample.callers) write(cwd, caller.path, caller.before)
  for (const caller of sample.callers) {
    const review = await inspectSingleReturn(cwd, args(caller), digest(caller.before), true, false, true)
    record(proposals, caller, review.kind === 'valid', review.argumentMoves)
    assert.equal(fs.readFileSync(join(cwd, caller.path), 'utf8'), caller.before)
    if (review.kind !== 'valid') failures.push([sample.id, caller.path, 'proposal', review.kind])
  }
}

async function execute(sample) {
  const before = Object.fromEntries(sample.callers.map(c => [c.path, c.before]))
  const f = await fixture(sample.id, before, sample.request)
  write(f.cwd, sample.dependency, sample.service)
  const disk = () => Object.fromEntries([...sample.callers.map(c => c.path), sample.dependency].map(p => [p, f.disk(p)]))
  runs.projects++
  runs.beforeFailed += grade(sample.id, 'before', disk()).filter(row => row.wrong > 0).length
  for (const [index, caller] of sample.callers.entries()) {
    runs.attempted++
    const read = await f.read(caller.path)
    assert.ok(read.ok, sample.id + ' initial read')
    assert.deepEqual(f.tools().map(t => t.name), ['search_replace'], sample.id)
    const input = args(caller)
    const edit = await f.write(caller.path, input)
    const ok = edit.ok && edit.effectStatus === 'confirmed' && f.disk(caller.path) === caller.after
    const text = modelCodeEditOutput({name: 'search_replace', input}, edit)
    const model = text === edit.output ? undefined : JSON.parse(text)
    record(projection, caller, !!ok, model?.argumentMoves)
    const row = f.receipt()?.outputs[index]
    record(receipts, caller, !!ok, row?.argumentMoves)
    if (!ok) {
      failures.push([sample.id, caller.path, 'write', edit.reasonKind])
      runs.unverified += sample.callers.length
      return
    }
    runs.confirmed++
    assert.equal(edit.codeEdit?.source, caller.path)
    assert.equal(edit.codeEdit?.fingerprint, digest(caller.after).slice(0,12))
    assert.equal(model?.readbackRequired, true)
    assert.equal(model?.testsRun, false)
    assert.equal(row.readback, undefined)
    assert.ok(f.runtime.fileReplyProblem())
    assert.deepEqual(f.tools().map(t => t.name), ['read_file'])
    const reread = await f.read(caller.path)
    if (reread.ok && f.receipt().outputs[index].readback === 'same') runs.readback++
    else failures.push([sample.id, caller.path, 'readback'])
  }
  assert.equal(f.runtime.fileReplyProblem(), undefined)
  assert.deepEqual(f.tools(), [])
  assert.equal(f.receipt().reads, 4)
  assert.equal(f.receipt().confirmed, 2)
  assert.equal(f.disk(sample.dependency), sample.service)
  for (const result of grade(sample.id, 'after', disk())) {
    if (result.wrong) runs.afterFailed++
    else runs.afterPassed++
    runs.afterWrong += result.wrong
    runs.examples += result.cases
  }
}

async function main() {
  const samples = catalog()
  for (const sample of samples) await inspect(sample)
  console.log(JSON.stringify({ proposals }))
  for (const sample of samples) if (sample.seed === 'maple') await execute(sample)
  console.log(JSON.stringify({ proposals, receipts, projection, runs, failures: failures.slice(0, 8) }))
  assert.deepEqual(failures, [])
  assert.equal(proposals.tested, 288)
  assert.equal(runs.readback, 144)
  assert.equal(runs.afterFailed, 24)
  assert.equal(runs.afterPassed, 120)
  assert.equal(runs.examples, 7488)
  assert.equal(runs.afterWrong, 672)
  const baseline = process.argv.includes('--baseline')
  for (const [counter, n] of [[proposals, 2], [receipts, 1], [projection, 1]]) {
    assert.equal(counter.accepted, 144*n)
    assert.equal(counter.correctRejected, 0)
    assert.equal(counter.exact, (baseline ? 108 : 144)*n)
    assert.equal(counter.missed, (baseline ? 60 : 0)*n)
    assert.equal(counter.unexpected, 0)
    assert.equal(counter.faultyHints, (baseline ? 0 : 24)*n)
    assert.equal(counter.intendedHints, (baseline ? 0 : 12)*n)
    assert.equal(counter.otherHints, 0)
  }
}
main().catch(err => {console.error(err); process.exitCode = 1})
