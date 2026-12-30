'use strict'

// Extra diagnostic for a copy of a built fixture in the system temporary directory.
// Launch from the copy root using node path/to/settings-reentry.cjs. It adds a new
// test file next to the existing scripts. The original test remains immutable.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

async function resaveFixture(page, id, sample, run) {
  const action = async (stage, selector) => {
    run.stage = 'settings-' + stage
    await element(page, selector)
    await click(page, selector)
  }
  run.stage = 'initial-read-error'
  await page.waitForFunction(() => [...document.querySelectorAll('.sidebar-empty')]
    .some(node => node.innerText.includes('不可解密')), wait)
  run.unreadable = await inspectStartup(page, id)
  const providerId = await page.evaluate(async () => {
    const rows = await window.agentDesk.listProviders()
    if (rows.length !== 1 || rows[0].ready || rows[0].name !== 'Edit fixture') return null
    return rows[0].id
  })
  assert(providerId && sample, 'Expected one unreadable synthetic connection')
  run.reentryHint = await page.evaluate(() => [...document.querySelectorAll('.sidebar-empty')].some(node =>
    ['设置', '原连接', '重新输入', '保存密钥'].every(part => node.innerText.includes(part))))
  if (!run.reentryHint) run.gaps.push('missing-readable-guidance')
  await action('open', '[data-sidebar-action=settings]')
  await action('providers', '[data-settings-tab=providers]')
  const edit = '.provider-row[aria-label="Edit fixture"] .provider-row-actions button:nth-of-type(2)'
  await element(page, edit)
  assert.equal(await page.$eval(edit, node => node.innerText.trim()), '配置')
  await action('configure', edit)
  const field = '.provider-editor [data-provider-field="api-key"]'
  run.stage = 'settings-reentry'
  await element(page, field)
  assert(await page.$eval(field, input => input.type === 'password' && !input.value))
  await replaceInput(page, field, sample)
  await action('save', '.provider-editor [data-provider-editor-action=save]')
  await page.waitForFunction(() => !document.querySelector('.provider-editor'), wait)
  run.sameProvider = await page.evaluate(async providerId => {
    const rows = await window.agentDesk.listProviders()
    return rows.length === 1 && rows[0].ready && rows[0].credentialSelectable && rows[0].id === providerId
  }, providerId)
  assert(run.sameProvider, 'Saved connection did not become available')
  await action('back', '.settings-page-back')
  run.afterReentry = await inspectPending(page, id)
  assert.equal(run.afterReentry.started, 1)
  run.afterReentry.extraRequests = run.requests.length - run.beforeRestart
  assert.equal(run.afterReentry.extraRequests, 0)
}

const target = fs.realpathSync(path.join(process.cwd(), 'scripts'))
const tmp = fs.realpathSync(os.tmpdir())
const relative = path.relative(tmp, target)
assert(!path.isAbsolute(relative) && relative && !relative.startsWith('..'), 'Run in an isolated temporary copy')
const from = 'chat-revision-interrupted-loopback-required.cjs'
const to = 'chat-revision-settings-reentry.cjs'
const source = fs.readFileSync(path.join(target, from), 'utf8').replaceAll('\r\n', '\n')
const insert = "      run.stage = 'opened-composer'"
assert.equal(source.split(insert).length, 2)
const probe = source.replace(insert, [
  "      assert(firstRun && protocol === 'anthropic')",
  '      await resaveFixture(primary, identity.id, sample, run)',
  '      await element(primary, card)',
  '      await click(primary, card)',
  insert
].join('\n')).replace("'scripts/" + from + "',", "'scripts/" + from + "', 'scripts/" + to + "',")
fs.writeFileSync(path.join(target, to), probe + '\n' + resaveFixture.toString() + '\n', { flag: 'wx' })