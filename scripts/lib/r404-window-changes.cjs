'use strict'
const assert = require('node:assert/strict')
const { fixture, text } = require('../fixtures/r404-window-retry-score.cjs')
module.exports = async function changes(source) {
  const cases = [], sessions = {}
  const draft = suffix => ({ text: text(fixture.cases[1]),
    images: [{ id: 'photo-' + suffix, path: suffix + '/photo.png', name: 'photo.png', bytes: 73, mime: 'image/png', hash: suffix }],
    documents: [{ id: 'page-' + suffix, path: suffix + '/page.md', name: 'page.md', bytes: 87, mime: 'text/markdown', hash: suffix }] })
  const original = draft('first'), changed = draft('second')
  let calls = 0, pending, saveResult = 'saved'
  const preview = { blocked: false }
  const app = require('./r404-window-composer.cjs')({
    sessions, source, save: async () => saveResult,
    send: async id => {
      calls++
      if (pending) await pending.promise
      return { accepted: true, sessionId: id, messageId: id + '-accepted' }
    }
  })
  const reject = (id, messageId) => app.settle(id, { kind: 'turn-result', isError: true, subtype: 'routing-blocked',
    messageId, contextOverflow: { messageId, source: 'request', used: 11211, limit: 8192 } })
  const recover = (id, value, messageId) => {
    app.recover.trackComposerSend(id, value, 'optimistic').accept(messageId)
    reject(id, messageId)
  }
  const activate = id => {
    sessions[id] ??= { meta: { id, model: fixture.model, status: 'idle', providerId: 'local', engine: 'openai' }, items: [] }
    app.activate(id)
  }
  const check = async (name, run) => {
    const id = 'recovery-' + cases.length
    try {
      activate(id)
      recover(id, original, 'initial')
      assert.deepEqual(app.slot(), original)
      await run(id)
      cases.push({ name, ok: true })
    } catch (e) { cases.push({ name, ok: false, detail: String(e.message).slice(0, 170) }) }
    finally { pending = undefined; saveResult = 'saved' }
  }
  const replace = (id, value) => {
    app.removeFiles()
    recover(id, value, 'replacement')
    assert.deepEqual(app.slot(), value)
  }
  await check('same text with replacement image and document', async id => {
    app.removeFiles()
    app.insert({ ...changed, text: '' })
    assert.deepEqual(app.slot(), changed)
    const start = calls
    await app.submit(preview, () => reject(id, id + '-accepted'), true)
    assert.equal(calls - start, 1)
    assert.deepEqual(app.slot(), changed)
  })
  await check('rapid switch while receipt is pending', async id => {
    const other = id + '-other'
    const job = app.submit(preview, () => {
      activate(other)
      app.insert(changed)
      activate(id)
      activate(other)
      reject(id, id + '-accepted')
    })
    await job
    assert.deepEqual(app.slot(), changed)
    activate(id)
    assert.deepEqual(app.slot(), original)
  })
  await check('new text and additional files survive', async id => {
    pending = Promise.withResolvers()
    const job = app.submit(preview, () => reject(id, id + '-accepted'))
    app.type('Fresh draft.')
    app.insert({ ...changed, text: '' })
    pending.resolve()
    await job
    assert.deepEqual(app.slot(), { ...changed, text: 'Fresh draft.' })
    assert.deepEqual(app.overflow(id).staged, original)
  })
  await check('a stale copy action cannot select equal text in a new draft', async id => {
    const stale = app.action('save'), count = app.copies.length
    assert.ok(stale)
    replace(id, changed)
    stale()
    assert.equal(app.copies.length, count)
    assert.equal((await app.exportAction('save')).result, 'saved')
  })
  await check('late copy result does not label another version', async id => {
    const gate = Promise.withResolvers()
    saveResult = gate.promise
    const copy = app.exportAction('save')
    replace(id, changed)
    gate.resolve('saved')
    const result = await copy
    assert.equal(result.result, 'saved')
    assert.equal(result.statusShown, false)
  })
  await check('dismissing the refusal retains window-only save', async id => {
    const controls = ['select', 'model', 'dismiss']
    assert.deepEqual(app.controls(), { warning: controls, copy: ['save'], linked: true, copyLinked: true })
    app.action('dismiss')()
    assert.equal(app.overflow(id), undefined)
    assert.deepEqual(app.controls(), { warning: [], copy: ['save'], linked: true, copyLinked: true })
    const saved = await app.exportAction('save')
    assert.equal(saved.text, original.text)
    assert.deepEqual(app.slot(), original)
    for (const zh of [true, false]) for (const type of ['tool', 'message', 'history', 'request']) {
      const task = id + '-' + type + '-' + zh
      activate(task)
      app.activate(task, zh)
      const messageId = task + '-accepted'
      app.recover.trackComposerSend(task, original, 'optimistic').accept(messageId)
      app.settle(task, { kind: 'turn-result', isError: true, subtype: 'routing-blocked',
        ...(type === 'tool' ? {} : { messageId }), contextOverflow: { source: type, messageId, used: 11588, limit: 8192 } })
      assert.deepEqual(app.controls(), { warning: controls, copy: ['save'], linked: true, copyLinked: true })
      assert.deepEqual(app.slot(), original)
    }
  })
  await check('unrelated edits never revive the recovered version', async id => {
    app.type('New version.')
    assert.equal(app.action('save'), undefined)
    activate(id + '-neighbor')
    activate(id)
    assert.equal(app.slot().text, 'New version.')
  })
  await check('successful retry clears exactly once', async id => {
    const start = calls
    await app.submit(preview, undefined, true)
    app.settle(id, { kind: 'turn-result', isError: false })
    assert.equal(calls - start, 1)
    assert.deepEqual(app.slot(), { text: '', images: [], documents: [] })
    assert.equal(app.action('save'), undefined)
  })
  await check('silent receipt from another task cannot clear this draft', async id => {
    const other = id + '-other'
    activate(other)
    recover(other, changed, 'same')
    activate(id)
    reject(other, 'same')
    assert.deepEqual(app.slot(), original)
    activate(other)
    assert.deepEqual(app.slot(), changed)
  })
  return cases
}
