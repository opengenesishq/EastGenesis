import { join } from 'node:path'

export async function exercise({ pages, bridge, report, out }) {
  const [a, b] = pages
  const approve = '[data-task-plan-approve]', revoke = '[data-task-plan-revoke]', execute = '[data-task-plan-approve-execute]'
  const active = (page, selector) => page.waitForSelector(selector + ':enabled', { visible: true })
  const click = async (page, selector) => { await active(page, selector); await page.click(selector) }
  const state = p => p.evaluate(() => window.plan.state())
  const stable = p => p.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
  })
  const settled = async p => {
    await p.waitForFunction(() => !window.plan.state().busy)
    await stable(p)
  }
  const count = method => bridge.calls.filter(c => c.name === method).length
  let sample
  const check = (label, ok, detail) => report.checks.push({ label: sample.name + ' / ' + label, ok: !!ok, detail })
  const capture = async name => {
    const pair = [await state(a), await state(b)]
    sample.frames.push({ name, pair })
    sample.calls = [...bridge.calls]
    return pair
  }
  const reset = async (name, approved = false, extra = {}) => {
    sample = { name, frames: [] }
    report.cases.push(sample)
    const initial = bridge.reset(approved, extra)
    for (const [idx, page] of pages.entries()) {
      await page.evaluate((data, lang) => window.plan.reset(data, lang), initial, idx ? 'en' : 'zh')
      await page.waitForFunction(() => {
        const s = window.plan.state()
        return s.entries === 1 && !!s.goalRevision && !s.busy && s.details
      })
      await stable(page)
    }
  }
  const change = (page, patch, providers) => page.evaluate((p, q) => window.plan.mutate(p, q), patch, providers)
  const type = async (page, selector, text) => {
    await active(page, selector)
    await page.focus(selector)
    await page.keyboard.down('Control')
    await page.keyboard.press('a')
    await page.keyboard.up('Control')
    await page.keyboard.sendCharacter(text)
    await stable(page)
  }
  const twice = async (page, selector) => {
    await active(page, selector)
    await page.focus(selector)
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
  }
  await reset('two pending reviews')
  const initial = await capture('before approval')
  check('one entry per pane', initial.every(s => s.entries === 1 && s.edit && s.approve && s.execute && !s.revoke))
  const waiting = bridge.hold('approveTaskPlan')
  await twice(a, approve)
  await waiting.wait()
  await stable(a)
  check('held Enter reaches approval once', count('approveTaskPlan') === 1 && !(await state(a)).approve)
  waiting.release()
  for (const p of pages) await active(p, revoke)
  const agreed = await capture('after approval')
  check('same receipt and version', agreed.every(s => s.status === 'approved' && s.version === 1 && s.revoke && !s.approve) &&
    agreed[0].decision && agreed[0].decision === agreed[1].decision)
  check('approval does not execute', !count('dispatchApprovedTaskPlan'))
  await click(b, revoke)
  for (const p of pages) await active(p, approve)
  const revoked = await capture('after revoke')
  check('revoke synchronized', revoked.every(s => s.status === 'pending' && s.version === 1 && s.approve && !s.revoke))
  check('only one event per decision', bridge.view().plan.approvalEvents.map(e => e.kind).join(',') === 'approved,revoked')

  for (const [name, patch, providers, before] of [
    ['unchanged', {}],
    ['budget only', {}, { fixture: { budgetUsd: 12 } }],
    ['other provider only', {}, { recipient: { baseUrl: 'https://new.invalid' } }],
    ['model switched', { model: 'different' }],
    ['provider switched', { providerId: 'recipient' }],
    ['route switched', { modelRoutingDecision: { providerId: 'recipient', model: 'other', decisionDigest: 'next' } }],
    ['scope switched', { routingScope: 'fixed' }],
    ['same provider reconnect', {}, { fixture: { baseUrl: 'https://new.invalid' } }],
    ['key switched', {}, { fixture: { activeKeyId: 'new-entry' } }],
    ['authorization revoked', {}, { fixture: { authorization: { status: 'revoked' } } }],
    ['routed connection changed', {}, { recipient: { baseUrl: 'https://new.invalid' } },
      { modelRoutingDecision: { providerId: 'recipient', model: 'other', decisionDigest: 'route' } }],
    ['same connection after switch back', { model: 'local' }],
    ['read only', { taskStrategy: 'view' }],
    ['child task', { parentSessionId: 'different' }],
    ['running', { status: 'running' }],
    ['left task', {}]
  ]) {
    await reset(name, false, before)
    const held = bridge.hold('approveTaskPlan')
    await click(a, execute)
    await held.wait()
    if (name === 'same connection after switch back') { await change(a, { model: 'other' }); await stable(a) }
    if (name === 'left task') await a.evaluate(() => window.plan.leave())
    else await change(a, patch, providers)
    await stable(a)
    held.release()
    await settled(a)
    await settled(b)
    const [observed] = await capture('delayed approval returned')
    const dispatches = count('dispatchApprovedTaskPlan')
    const same = ['unchanged', 'budget only', 'other provider only'].includes(name)
    check('dispatch attempts', dispatches === Number(same), dispatches)
    if (!same && name !== 'left task') check('changed decision is explained', !!observed.error || observed.readOnly || name === 'running')
  }

  await reset('read-only review', false, { taskStrategy: 'view' })
  const viewing = await capture('read only')
  check('visible explanation and no changes', viewing.every(s => s.readOnly && !s.edit && !s.approve && !s.execute && !s.revoke))

  await reset('overlapping duplicate decisions')
  const duplicate = async (operation, selector) => {
    const delayed = bridge.hold(operation)
    await click(a, selector)
    await delayed.wait()
    await click(b, selector)
    await settled(b)
    delayed.release()
    await settled(a)
    await settled(b)
  }
  await duplicate('approveTaskPlan', approve)
  const repeated = await capture('two approve callbacks')
  check('both clicks arrived but contract settled once', count('approveTaskPlan') === 2 &&
    bridge.view().plan.approvalEvents.length === 1 && repeated.every(s => s.status === 'approved'))
  check('same successful approval leaves both review controls usable', repeated.every(s => s.revoke && !s.error))
  if (!repeated[0].revoke && repeated[0].error) await click(a, '.task-plan-error button')
  await duplicate('revokeTaskPlanApproval', revoke)
  const withdrawn = await capture('two revoke callbacks')
  check('duplicate revoke settles once and no dispatch', count('revokeTaskPlanApproval') === 2 &&
    bridge.view().plan.approvalEvents.map(e => e.kind).join(',') === 'approved,revoked' &&
    withdrawn.every(s => s.approve && !s.error) && count('dispatchApprovedTaskPlan') === 0)

  await reset('pending edits in two windows')
  const edit = '[data-task-plan-edit]', objective = '[data-task-plan-objective]'
  const save = '[data-task-plan-save]', cancel = '[data-task-plan-cancel]'
  await click(a, edit)
  await type(a, objective, 'Temporarily unsaved draft')
  await click(b, edit)
  await type(b, objective, 'Edited on the other side')
  await type(b, '[data-task-plan-change-reason]', 'Review notes')
  await click(b, save)
  for (const p of pages) await p.waitForFunction(() => window.plan.state().version === 2 && !window.plan.state().busy)
  const edits = await capture('preserve stale draft')
  check('old draft readable, stale save disabled', edits[0].draft === 'Temporarily unsaved draft' &&
    edits[0].alerts.some(t => t.includes('草稿保留')) && await a.$eval(save, el => el.disabled))
  await click(a, cancel)
  await active(a, approve)
  const latest = await capture('return to current plan')
  check('latest plan in both, pending only', latest.every(s => s.version === 2 && s.title.includes('Edited on the other side') &&
    s.status === 'pending' && s.approve) && count('createTaskPlanVersion') === 1 && !count('dispatchApprovedTaskPlan'))

  const editGoal = '[data-task-goal-edit]', goalText = '[data-goal-objective-text]'
  const saveGoal = '[data-goal-objective-save]', replan = '[data-goal-objective-replan]'
  const revisionText = '[data-task-requirement-revision-text]'
  const confirm = '[data-task-requirement-revision-confirm]'
  const regen = '.task-requirement-revision-actions button:first-child'
  const replacement = '制作两页核验清单。'
  const update = '第二页补来源'
  const revised = async (page, revision) => {
    await page.waitForFunction(v => {
      const s = window.plan.state()
      return s.goalRevision === String(v) && s.stale && !s.busy
    }, {}, revision)
    await stable(page)
  }
  const goal = async (page, pendingReply) => {
    await click(page, editGoal)
    await page.waitForFunction(sel => document.querySelector(sel)?.value.includes('六页'), {}, goalText)
    await type(page, goalText, replacement)
    await twice(page, saveGoal)
    await active(page, replan)
    for (const p of pages) {
      if (p === pendingReply) {
        await p.waitForFunction(() => {
          const s = window.plan.state()
          return s.goalRevision === '2' && s.stale && s.busy
        })
      } else await revised(p, 2)
    }
  }
  const ready = async (page, v) => {
    await page.waitForFunction(v => {
      const s = window.plan.state()
      return s.version === v && s.status === 'pending' && s.approve && !s.stale && !s.busy
    }, {}, v)
    await stable(page)
  }
  const amend = async page => {
    await click(page, '[data-task-requirement-edit]')
    await type(page, revisionText, update)
    await click(page, confirm)
    await page.waitForFunction(() => !!window.plan.state().savedRequirements)
  }

  await reset('goal saved even if generation fails', true)
  await goal(a)
  const saved = await capture('goal v2')
  check('single goal receipt', count('queueSessionInput') === 1 && count('applySessionInput') === 1 &&
    saved[0].savedGoal.includes('v2') && saved[0].goalRetry)
  check('previous approval shown as invalid on both sides', saved.every(s => !s.execute && !s.approve &&
    s.currentGoal.includes(replacement) && s.criteria.includes(replacement) && !s.criteria.includes('六页') &&
    /原批准已失效|previous approval is invalid/.test(s.stale)))
  bridge.interruptGeneration()
  await click(a, replan)
  await a.waitForFunction(() => window.plan.state().alerts.some(t => t.includes('Synthetic generation interruption')))
  await active(a, replan)
  const failed = await capture('generation interrupted')
  check('failure retains exact receipt, retry and no navigation', failed[0].goalRetry && failed[0].savedGoal.includes('v2') &&
    !failed[0].nav.length && failed.every(s => s.version === 1 && !s.execute) && bridge.view().goal.objective === replacement)
  await click(a, replan)
  for (const p of pages) await ready(p, 2)
  const retry = await capture('generation retried')
  check('one new version and exact goal after retry', retry.every(s => s.title.includes(replacement) && !s.title.includes('六页') &&
    s.planCriteria.includes(replacement) && s.goalRevision === '2' && s.digest === retry[0].digest))
  check('navigate once to requesting panel', retry[0].nav.join(',') === 'club' && retry[0].focus.includes('task-plan-workbench') && !retry[1].nav.length)
  check('no repeat save or automatic dispatch', count('generateTaskPlan') === 2 && count('applySessionInput') === 1 &&
    !count('approveTaskPlan') && !count('dispatchApprovedTaskPlan'))
  await a.screenshot({ path: join(out, 'goal-v2.png') })
  await click(a, approve)
  for (const p of pages) await active(p, revoke)
  await amend(b)
  await revised(a, 3)
  const before = await capture('requirements v3')
  check('requirement receipt and old execution disabled', before[1].savedRequirements?.includes('v3') &&
    before[0].stale && !before[0].execute && before[0].criteria.includes(update))
  await click(b, regen)
  for (const p of pages) await ready(p, 3)
  const after = await capture('plan v3')
  check('both windows show amended requirements', after.every(s => s.criteria.includes(update) && s.planCriteria.includes(update) &&
    s.title.includes(replacement) && s.goalRevision === '3' && s.digest === after[0].digest))
  check('revision event bound and not dispatched', bridge.view().plan.currentVersion.requirementSource.eventId ===
    bridge.view().rows.at(-1).requirementRevision.sourceEventId && count('dispatchApprovedTaskPlan') === 0 && after[1].nav.join(',') === 'club')

  await reset('peer revises during synchronization', true)
  await goal(a)
  const slow = bridge.hold('listSessions')
  await click(a, replan)
  await slow.wait()
  await ready(b, 2)
  await amend(b)
  await revised(a, 3)
  slow.release()
  await settled(a)
  const late = await capture('newer revision superseded delayed plan')
  check('stale response does not steal navigation', !late[0].nav.length && late[0].stale && !late[0].execute)
  check('outdated operation explained without losing receipt', late[0].savedGoal?.includes('v2') && late[0].goalError?.includes('变化'))
  check('no approval or dispatch after peer revision', !count('dispatchApprovedTaskPlan') && !count('approveTaskPlan'))

  await reset('retry after plan committed but sync interrupted', true)
  await goal(a)
  bridge.interruptSync()
  await click(a, replan)
  await a.waitForFunction(() => window.plan.state().alerts.some(t => t.includes('Synthetic sync interruption')))
  await active(a, replan)
  const committed = await capture('committed before interrupted sync')
  check('committed plan retained, user can retry', committed[0].version === 2 && committed[0].goalRetry && !committed[0].nav.length)
  await click(a, replan)
  await settled(a)
  await stable(b)
  const recovered = await capture('retry navigation only')
  check('retry opens previously committed plan without duplication', recovered[0].nav.join(',') === 'club' &&
    count('generateTaskPlan') === 1 && bridge.view().plan.versions.length === 2 && !recovered[0].error)
  check('retry cannot execute or change version', recovered.every(s => s.version === 2 && s.status === 'pending') &&
    count('applySessionInput') === 1 && count('dispatchApprovedTaskPlan') === 0)

  await reset('lost generation response', true)
  await goal(a)
  bridge.loseReply()
  await click(a, replan)
  await a.waitForFunction(() => window.plan.state().goalError?.includes('Synthetic generation reply lost'))
  const lost = await capture('commit on bridge only')
  check('failure retains goal and no stale jump', lost[0].goalRetry && !lost[0].nav.length && lost.every(s => s.version === 1) &&
    bridge.view().plan.currentVersion.version === 2)
  await click(a, replan)
  await settled(a)
  await stable(b)
  const replay = await capture('recovered after lost reply')
  check('receipt recovered without second generation', count('generateTaskPlan') === 1 && replay[0].nav.join(',') === 'club' &&
    !replay[0].goalError && bridge.view().plan.versions.length === 2)
  check('peer notified despite lost write reply', replay.every(s => s.version === 2 && s.approve && !s.stale && s.planCriteria.includes(replacement)))
  check('no delivery, duplicate approval or edits', count('applySessionInput') === 1 && !count('approveTaskPlan') && !count('dispatchApprovedTaskPlan'))

  await reset('retry from requirement summary', true)
  await goal(a)
  const repair = '[data-task-requirement-plan-outdated] button'
  bridge.interruptGeneration()
  await click(b, repair)
  await b.waitForFunction(() => window.plan.state().alerts.some(t => t.includes('Synthetic generation interruption')))
  await settled(b)
  const error = await capture('summary failure')
  check('direct revision retry remains enabled', error[1].retry && !error[1].execute && !error[1].approve)
  check('replan failure cannot unlock unrelated edits', !error[1].edit && !error[1].revoke)
  if (!error[1].retry) await click(b, '.task-plan-error button')
  await click(b, repair)
  for (const p of pages) await ready(p, 2)
  const reviewed = await capture('summary recovered')
  check('retry shows matching pending revision', reviewed.every(s => s.version === 2 && s.approve && !s.error) &&
    reviewed[1].nav.length === 1 && count('applySessionInput') === 1 && count('generateTaskPlan') === 2)

  for (const restore of [false, true]) {
    await reset(restore ? 'peer revokes then approves again' : 'peer revokes while response is delayed')
    const held = bridge.hold('approveTaskPlan')
    await click(a, execute)
    await held.wait()
    const original = bridge.view().plan.approvalEvents.at(-1).id
    await b.evaluate(() => window.plan.refresh())
    await click(b, revoke)
    await active(b, approve)
    if (restore) { await click(b, approve); await active(b, revoke) }
    await stable(a)
    held.release()
    for (const p of pages) await settled(p)
    const final = await capture('peer decision wins')
    const effective = bridge.view().plan
    check('same last valid decision', final.every(s => s.decision !== original && s.decision === effective.approvalEvents.at(-1).id &&
      s.status === (restore ? 'approved' : 'pending')))
    check('never dispatch a superseded decision', !count('dispatchApprovedTaskPlan') && !!final[0].error)
    check('only actual approvals and revocations recorded', effective.approvalEvents.map(e => e.kind).join(',') ===
      (restore ? 'approved,revoked,approved' : 'approved,revoked'))
  }

  await reset('peer repairs a failed revision', true)
  await goal(a)
  bridge.interruptGeneration()
  await click(b, repair)
  await b.waitForFunction(() => window.plan.state().alerts.some(t => t.includes('Synthetic generation interruption')))
  await settled(b)
  const retryable = await capture('only this revision may retry')
  check('retry explicitly named', retryable[1].retryLabel?.includes('Retry'))
  await change(b, { taskStrategy: 'view' })
  await settled(b)
  const locked = await capture('read-only after interruption')
  check('view mode cannot retry or modify', locked[1].readOnly && !locked[1].retry && !locked[1].edit &&
    !locked[1].execute && !locked[1].approve && !locked[1].revoke)
  await change(b, { taskStrategy: 'plan' })
  await click(a, replan)
  for (const p of pages) await ready(p, 2)
  const repaired = await capture('matching plan received from peer')
  check('obsolete generation error removed', !repaired[1].alerts.some(t => t.includes('Synthetic generation interruption')) &&
    !repaired[1].retry && !repaired[1].error && repaired.every(s => s.approve))
  check('one replacement after failed attempt', count('generateTaskPlan') === 2 && !count('dispatchApprovedTaskPlan'))

  await reset('no external recipient', false, { providerId: '' })
  const local = await capture('approval available locally only')
  check('local approval and no execution with explanation', local.every(s => s.approve && !s.execute &&
    /仅批准不会执行|Approval alone/.test(s.recipient)))
  await click(a, approve)
  for (const p of pages) await active(p, revoke)
  const localApproved = await capture('approved without recipient')
  check('can revoke, still cannot dispatch', localApproved.every(s => s.revoke && !s.execute &&
    /已在本机批准|Approved locally/.test(s.recipient)) && !count('dispatchApprovedTaskPlan'))
  await reset('unconfirmed first binding', false, { modelChange: { firstConnectionDigest: 'initial', digest: 'binding', state: 'prepared' } })
  const unconfirmed = await capture('model not yet saved')
  check('pending first connection explained and blocked', unconfirmed.every(s => !s.approve && !s.execute &&
    /模型选择未保存|finish saving/.test(s.recipient)) && !count('approveTaskPlan'))

  await reset('new goal while approval reply is held')
  const reply = bridge.hold('approveTaskPlan')
  await click(a, execute)
  await reply.wait()
  await goal(b, a)
  reply.release()
  await settled(a)
  const superseded = await capture('goal v2 overrides v1 approval')
  check('obsolete goal never dispatched', !count('dispatchApprovedTaskPlan') && superseded.every(s => s.stale && !s.execute))
  check('new goal remains reviewable', superseded[1].goalRetry && superseded.every(s => s.currentGoal.includes(replacement)))

  await reset('summary sync interrupted after commit', true)
  await goal(a)
  bridge.interruptSync()
  await click(b, repair)
  await b.waitForFunction(() => window.plan.state().alerts.some(t => t.includes('Synthetic sync interruption')))
  await settled(b)
  const partial = await capture('plan saved but summary navigation interrupted')
  check('failure visible with matching version', partial[1].version === 2 && partial[1].alerts.includes('Synthetic sync interruption') &&
    !partial[1].nav.length && !partial[1].stale)
  const resume = '.task-requirement-summary [role=alert] + button'
  const available = await b.$eval('.task-requirement-summary', (panel, sel) => {
    const button = panel.querySelector(sel + ':enabled')
    return !!button?.getClientRects().length && button.textContent.includes('Retry')
  }, resume)
  check('summary permits retry after interrupted sync', available)
  if (available) await click(b, resume)
  await settled(b)
  const restored = await capture('summary recovered existing plan')
  check('summary retry reuses committed version and navigates once', restored[1].nav.join(',') === 'club' &&
    !restored[1].alerts.some(t => t.includes('Synthetic sync interruption')) && count('generateTaskPlan') === 1 &&
    !count('dispatchApprovedTaskPlan') && bridge.view().plan.versions.length === 2)

  for (const status of ['missing', 'closed', 'strategy']) {
    await reset('synchronization changes task / ' + status, true)
    await goal(a)
    bridge.switchOnSync(status)
    await click(a, replan)
    await a.waitForFunction(() => {
      const s = window.plan.state()
      return s.nav.length || (s.goalRetry && s.goalError)
    })
    const [response] = await capture('unexpected synchronized session')
    check('keep revision without navigating or dispatching', !response.nav.length && response.goalError &&
      response.goalRetry && response.savedGoal.includes('v2') && !count('dispatchApprovedTaskPlan'))
    if (response.goalRetry) { await click(a, replan); await settled(a) }
    const [confirmed] = await capture('explicit retry with original task restored')
    check('retry recovers exactly once with same version', response.goalRetry && !confirmed.goalError &&
      confirmed.nav.join(',') === 'club' && confirmed.version === 2 && confirmed.status === 'pending' &&
      count('generateTaskPlan') === 1 && count('applySessionInput') === 1)
  }
}
