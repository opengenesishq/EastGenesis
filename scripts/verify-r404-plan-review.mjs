// Separate from the historical interaction matrix. These fixtures exercise
// host review states that did not exist in R403.
import assert from 'node:assert/strict'

export async function reviewStates(pages, bridge, report) {
  report.reviews = []
  const execute = '[data-task-plan-approve-execute]:enabled'
  const approve = '[data-task-plan-approve]:enabled'
  const revoke = '[data-task-plan-revoke]:enabled'
  const connection = '[data-task-plan-connection]'
  const count = name => bridge.calls.filter(c => c.name === name).length
  const switchTo = async (page, language, status, approved) => {
    bridge.reset(approved)
    bridge.review(status)
    await page.evaluate((snapshot, lang) => window.plan.reset(snapshot, lang), bridge.view(), language)
    await page.waitForFunction(() => {
      const s = window.plan.state()
      return s.details && !!s.goalRevision && !s.busy && !s.error
    })
    await page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame)
    })
  }
  for (const [index, page] of pages.entries()) {
    const lang = index ? 'en' : 'zh'
    const record = label => report.reviews.push(lang + '-' + label)
    for (const status of ['changed', 'legacy', 'unavailable']) {
      await switchTo(page, lang, status, true)
      const state = await page.evaluate(() => window.plan.state())
      assert.ok(state.revoke && !state.execute && !state.approve)
      const notice = await page.$eval(connection, el => ({ code: el.dataset.taskPlanConnection, text: el.textContent }))
      assert.equal(notice.code, status)
      assert.match(notice.text, index ? /connection|recipient/i : /连接|接收方/)
      assert.ok(!count('dispatchApprovedTaskPlan'))
      record(status)
      if (status === 'changed') {
        await page.click(revoke)
        await page.waitForSelector(approve)
        assert.equal(count('revokeTaskPlanApproval'), 1)
        assert.equal(bridge.view().plan.approvalStatus, 'pending')
        record('revoked')
      }
    }
    await switchTo(page, lang, 'unavailable', false)
    assert.equal(await page.$(approve), null)
    assert.equal(await page.$(execute), null)
    record('cannot-approve-unknown')
    bridge.review('ready')
    await page.click(connection + ' button')
    await page.waitForSelector(execute)
    assert.equal(count('approveTaskPlan'), 0)
    assert.equal(count('dispatchApprovedTaskPlan'), 0)
    record('refresh-without-execution')
    await page.click(execute)
    await page.waitForFunction(() => !window.plan.state().busy && window.plan.state().status === 'approved')
    await page.waitForFunction(() => window.plan.state().summary && !window.plan.state().execute)
    const after = await page.evaluate(() => window.plan.state())
    assert.ok(!after.error)
    assert.equal(count('approveTaskPlan'), 1)
    assert.equal(count('dispatchApprovedTaskPlan'), 1)
    record('bound-approval-and-dispatch')
  }
}
