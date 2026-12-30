'use strict'
// Exercise the built application and the real filesystem. Only the Save picker
// and an ENOSPC for the named test target are simulated. No credential or model.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createServer } = require('node:http')
const { desktop, withDesktop, profileEnvironment, listen, element, click } = require('./session-restart-loopback-required.cjs')
const hash = value => createHash('sha256').update(value).digest('hex')
const checks = { exits: [], stage: 'prepare', requests: 0 }
const ready = { timeout: 16000, polling: 100 }
const input = '.composer-input'
const card = id => '[data-session-id="' + id + '"] .session-card-open'
async function select(page, id) {
  await element(page, card(id))
  await click(page, card(id))
  await element(page, input)
}
const fill = (page, text) => page.$eval(input, (el, text) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}, text)

async function run() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'eg-draft-copy-'))
  const exportsDir = path.join(base, 'exports')
  fs.mkdirSync(exportsDir)
  const server = createServer((req, res) => { checks.requests++; res.writeHead(503); res.end() })
  const port = await listen(server)
  const env = { ...profileEnvironment(base, port), EG_COPY_OUT: exportsDir }
  const huge = '草稿·🙂\n'.repeat(35000).slice(0,209010) + '尾行。！'
  assert.equal(huge.length,209014)
  const plain = '本地未发送稿件 · Local draft 42'
  const sha = hash(huge)
  const file = path.join(exportsDir, 'draft.txt')
  let a, b
  try {
    await withDesktop(env, checks, async (browser, page) => {
      checks.stage = 'two sessions'
      ;[a,b] = await page.evaluate(async ({ port, cwd }) => {
        const api = window.agentDesk
        if ((await api.listSessions()).length || (await api.listProviders()).length) throw Error('not empty')
        const provider = await api.createProvider({ name: 'Loopback only', baseUrl: 'http://127.0.0.1:'+port+'/v1',
          engine:'openai', authMode:'none', openaiProtocol:'chat', models:['local-test'] })
        const ids = []
        for (const title of ['Draft A','Draft B']) {
          const task = await api.createSession({ cwd, providerId:provider.id, engine:'openai', model:'local-test',
            title, routingScope:'fixed', taskStrategy:'execute', unassigned:true })
          ids.push(task.id)
        }
        return ids
      }, { port, cwd: env.USERPROFILE })
      assert(a && b && a !== b)
      // Initialize the UI with the synthetic profile, before editing anything.
      await page.reload({waitUntil:'domcontentloaded'})
      await element(page,card(b))
      checks.stage = 'invalid inputs and native picker'
      checks.picker = await page.evaluate(async id => {
        const api = window.agentDesk, status = []
        for (const value of ['', '\uD800', 'cancel','wrong type','no room']) status.push(await api.saveDraftCopy(id, value))
        return status
      }, a)
      assert.deepEqual(checks.picker, ['failed','failed','cancelled','failed','failed'])
      assert.deepEqual(fs.readdirSync(exportsDir), [])
      checks.stage = 'cross task'
      const existing = new Set(browser.targets())
      await page.evaluate(id => window.agentDesk.openTaskWindow(id), a)
      const target = await browser.waitForTarget(t => !existing.has(t) && t.type()==='page' && t.url().startsWith('file:'), { timeout:16000 })
      const task = await target.page()
      await element(task, '[data-task-window-session="'+a+'"] .composer-input')
      checks.owner = await task.evaluate(async ([a,b]) => {
        const api = window.agentDesk
        const own = await api.reviewSessionSources(a)
        return [api.taskWindowSessionId === a, own.notes.length, await api.reviewSessionSources(b).then(()=>false,()=>true),
          await api.saveDraftCopy(b, 'cross task')]
      }, [a,b])
      assert.deepEqual(checks.owner,[true,0,true,'failed'])
      checks.stage = 'real save button'
      await fill(task,huge)
      await element(task,'[data-overflow-action="save"]')
      await click(task,'[data-overflow-action="save"]')
      await task.waitForFunction(() => /已另存完整文字|Full text saved/i.test(document.querySelector('.composer-overflow')?.innerText),ready)
      assert.equal(hash(fs.readFileSync(file)),sha)
      assert.equal(await task.$eval(input,el=>el.value.length),huge.length)
      checks.existing = await page.evaluate(id=>window.agentDesk.saveDraftCopy(id,'never replace the file'), a)
      assert.equal(checks.existing,'exists')
      assert.equal(hash(fs.readFileSync(file)),sha)
      assert.deepEqual(fs.readdirSync(exportsDir),['draft.txt'])
      checks.stage = 'persist small draft'
      await select(page,b)
      await fill(page,plain)
      await page.waitForFunction(([id,text])=>JSON.parse(localStorage.getItem('caogen.composer-drafts.v1')||'{}').drafts?.[id]?.text===text,ready,[b,plain])
      checks.before=true
      await page.evaluate(() => new Promise(resolve=>setTimeout(resolve,2000)))
      checks.length=huge.length
      checks.utf8Bytes=fs.statSync(file).size
      checks.sha256=sha
      checks.stage='force isolated child exit'
    },__filename,true)
    checks.stage='reopen and check file and autosave'
    await withDesktop(env,checks,async (_browser,page)=>{
      checks.stage='locate reopened task'
      checks.after = await page.evaluate(([id,text])=>({found:JSON.parse(localStorage.getItem('caogen.composer-drafts.v1')||'{}').drafts?.[id]?.text===text, count:localStorage.length}),[b,plain])
      await select(page,b)
      checks.stage='check restored task input'
      checks.opened = await page.evaluate(async id=>({found:(await window.agentDesk.listSessions()).some(s=>s.id===id),length:document.querySelector('.composer-input')?.value?.length}),b)
      await page.waitForFunction(value=>document.querySelector('.composer-input').value===value, ready, plain)
      assert.equal(hash(fs.readFileSync(file)),sha)
      await select(page,a)
      await page.waitForFunction(()=>document.querySelector('.composer-input').value==='',ready)
      checks.reopened = await page.evaluate(async ids=>Promise.all(ids.map(async id=>
        (await window.agentDesk.getTranscript(id)).filter(row=>row.event.kind==='user-message').length)), [a,b])
      assert.deepEqual(checks.reopened,[0,0])
      checks.autosave = true
    },__filename)
    assert.equal(checks.requests,0)
    checks.stage='complete'
  } finally {
    server.close()
    console.log(JSON.stringify(checks,null,2))
  }
}

if (process.versions.electron && process.env.EG_DESKTOP_SCRIPT === __filename) {
  const { dialog } = require('electron')
  const dir = process.env.EG_COPY_OUT
  assert(path.isAbsolute(dir))
  const choices = [null,'unsupported.exe','full.txt','draft.txt','draft.txt']
  dialog.showSaveDialog = async (owner, settings) => {
    assert(owner && !owner.isDestroyed() && settings.defaultPath.endsWith('.txt') && choices.length)
    const name=choices.shift()
    return name ? { canceled:false, filePath:path.join(dir,name) } : { canceled:true }
  }
  const open = fs.promises.open
  fs.promises.open = async (name, ...args) => {
    if (typeof name==='string' && path.dirname(name)===dir && path.basename(name).startsWith('.full.txt.'))
      throw Object.assign(Error('Test disk full'), {code:'ENOSPC'})
    return open(name,...args)
  }
  desktop()
} else if (require.main===module) run().catch(error=>{console.error(error.stack); process.exitCode=1})
