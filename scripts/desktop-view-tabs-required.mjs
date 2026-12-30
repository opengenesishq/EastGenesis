// Real section components and store. Stub only Monaco, desktop IPC and confirmation prompts.
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

await checkRenderer('desktop-view-tabs.jsx', async ({ page, settle, check, shot }) => {
  const key = async value => { await page.keyboard.press(value); await settle() }
  const show = async scene => {
    await page.evaluate(scene => window.show(scene), scene)
    await page.waitForSelector('[role="tablist"]', { visible: true })
    await settle()
  }
  const state = selector => page.$eval(selector, list => {
    const tabs = [...list.querySelectorAll('[role="tab"]')]
    return {
      selected: tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true'),
      focused: tabs.indexOf(document.activeElement), disabled: tabs.filter(tab => tab.disabled).length,
      count: tabs.length, clicks: window.activations.length, calls: [...window.calls],
      named: !!list.getAttribute('aria-label') && tabs.every(tab => tab.getAttribute('aria-label') || tab.textContent.trim()),
      roving: tabs.filter(tab => tab.tabIndex === 0).length === 1
    }
  })
  const move = async (selector, label, to = 1, skip = false) => {
    await page.focus(selector + ' [role="tab"][aria-selected="true"]')
    const before = await state(selector)
    check(before.selected === 0 && before.focused === 0 && before.roving && before.named, label + ' has one keyboard entry and names')
    await page.evaluate(() => {
      for (const options of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }]) {
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight', ...options }))
      }
    })
    check((await state(selector)).focused === 0, label + ' ignores composition and modified arrows')
    if (skip) await page.$eval(selector, list => { list.querySelectorAll('[role="tab"]')[1].disabled = true })
    await key('ArrowRight')
    const after = await state(selector)
    check(after.focused === to && after.selected === 0 && before.clicks === after.clicks &&
      before.calls.length === after.calls.length, label + ' arrows move focus without firing a command')
    if (skip) await page.$eval(selector, list => { list.querySelectorAll('[role="tab"]')[1].disabled = false })
    await key('Home')
    check((await state(selector)).focused === 0, label + ' Home returns to first tab')
    await key('End')
    check((await state(selector)).focused === before.count - 1, label + ' End goes to last tab')
    await key('ArrowRight')
    check((await state(selector)).focused === 0, label + ' arrows wrap')
    await key('ArrowRight')
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await settle()
    const entered = await state(selector)
    check(entered.selected === 1 && entered.clicks === before.clicks + 1 && entered.roving, label + ' held Enter activates once')
    await key('ArrowLeft')
    await key('Space')
    const returned = await state(selector)
    check(returned.selected === 0 && returned.clicks === before.clicks + 2, label + ' Space activates once')
  }
  await show('office')
  await move('[data-office-preview-mode] [role="tablist"]', 'Office preview')
  await show('office-disabled')
  const office = '[data-office-preview-mode] [role="tablist"]'
  await page.focus(office + ' [aria-selected="true"]')
  await key('ArrowLeft')
  const unavailable = await state(office)
  check(unavailable.disabled === 1 && unavailable.focused === 1 && unavailable.selected === 1, 'Office preview skips the unavailable visual tab')
  await show('revision')
  await page.focus('[data-office-replacement]')
  await page.keyboard.press('End')
  await page.keyboard.type(' kept')
  await move('.office-revision-modes', 'Presentation revision')
  check(await page.$eval('[data-office-replacement]', input => input.value === 'Draft kept'), 'Presentation text survives a switch to pages and back')
  await show('conflict')
  await move('.worktree-conflict-files', 'Merge conflicts', 2, true)
  check(await page.$eval('.worktree-conflict-path code', el => el.textContent === 'a.txt'), 'Conflict preview follows activation')
  await show('files')
  await move('.file-browser-modes', 'File browser')
  check(!(await state('.file-browser-modes')).calls.includes('diagnostics'), 'Moving across Problems does not run diagnostics')
  const folder = '[data-file-tree-path="folder"]'
  await page.focus(folder)
  await key('ArrowRight')
  check(await page.$eval(folder, row => row.getAttribute('aria-expanded') === 'true' && row.textContent.includes('folder')), 'File tree announces a named open directory')
  await key('ArrowDown')
  check(await page.evaluate(() => document.activeElement.dataset.fileTreePath === 'folder/readme.txt'), 'Tree navigation enters the first child')
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  check((await state('.file-browser-modes')).calls.filter(item => item.startsWith('open:')).length === 1, 'Holding Enter opens a tree item once')
  await page.focus('#mock-editor')
  await page.keyboard.press('End')
  await page.keyboard.type(' kept')
  await move('.file-editor-tabs', 'Open files', 2, true)
  check(await page.$eval('#mock-editor', input => input.value === 'body0 kept'), 'Unsaved file content survives tab activation')
  await page.focus('[data-file-tab-close="a.txt"]')
  await key('Enter')
  check((await state('.file-editor-tabs')).count === 3 &&
    await page.$eval('#mock-editor', input => input.value === 'body0 kept'), 'Cancelling close keeps the dirty file and text')
  await page.focus('[data-file-tab-close="b.txt"]')
  await key('Space')
  const closed = await state('.file-editor-tabs')
  check(closed.count === 2 && closed.focused === closed.selected && closed.focused === 0, 'Closing an inactive file restores focus to the active tab')
  await shot('files')
  await key('ArrowRight')
  await key('Enter')
  await page.focus('[data-file-tab-close="c.txt"]')
  await key('Enter')
  const last = await state('.file-editor-tabs')
  check(last.focused === 0 && last.count === 1 && last.selected === 0, 'Closing the selected file focuses the surviving tab')
  await show('browser')
  await move('.browser-tabs-list', 'Browser tabs')
  await page.focus('.browser-tab-close')
  await key('Space')
  await page.waitForFunction(() => document.querySelectorAll('.browser-tabs-list [role="tab"]:enabled').length === 2)
  const browser = await state('.browser-tabs-list')
  check(browser.count === 2 && browser.selected === browser.focused && browser.selected === 0 &&
    browser.calls.filter(item => item.startsWith('close:')).length === 1, 'Closing a browser tab restores focus after the asynchronous response')
}, [{
  name: 'mock-editor',
  setup(builder) {
    builder.onResolve({ filter: /\/MonacoFileEditor$/ }, ({ path }) => ({ path, namespace: 'fixture' }))
    builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
      contents: `import { forwardRef } from 'react'
        export default forwardRef(({ value, onChange }, ref) =>
          <textarea id="mock-editor" value={value} onChange={e => onChange(e.target.value)} />)`,
      loader: 'jsx', resolveDir: process.cwd()
    }))
  }
}])
