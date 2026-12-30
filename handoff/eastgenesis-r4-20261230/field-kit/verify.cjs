'use strict'
// Read-only checks. The organizer only runs "list" and "report" without --out.
// Keep all session identifiers, file paths and user-supplied values off stdout.
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const {pathToFileURL} = require('node:url')
const root = path.resolve(__dirname, '../../..')
const content = name => fs.readFileSync(path.join(__dirname, name), 'utf8')
const assert = (ok, what) => {if (!ok) throw new Error(what)}
const eq = (a,b) => JSON.stringify(a) === JSON.stringify(b)
function runner(command) {
  const child = spawnSync(process.execPath, ['scripts/golden-task-session-runner.mjs', command], {
    cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 20*1024*1024
  })
  assert(child.status === 0, 'session runner could not validate '+command)
  return JSON.parse(child.stdout)
}
function check() {
  const manifest = JSON.parse(content('../../../GOLDEN-USER-TASKS/manifest.json'))
  const {tasks,thresholds:t,measurementPolicy:p} = manifest
  const listed = runner('list')
  assert(tasks.length === 5 && new Set(tasks.map(v=>v.id)).size === 5 && listed.tasks.length===5, 'task count')
  assert(eq(t,listed.thresholds) && t.participantsPerTaskMin===5 && t.firstUsefulResultMaxSeconds===600 &&
    t.firstUsefulResultMedianMaxSeconds===300 && t.firstUsefulResultSuccessRateMin===0.8 && t.contextCopyFreeRateMin===0.7 &&
    t.evidenceCompleteRateMin===0.8 && t.recoverySuccessRateMin===0.95, 'refresh written thresholds')
  assert(p.realUsersOnly && p.syntheticEvidenceAllowed===false && p.timingClock==='monotonic' &&
    p.missingEvidenceStatus==='blocked' && p.retention==='redacted-summary-only', 'evidence policy')
  const cards = content('cards.html'), notes = content('README.md'), commands = content('commands.md')
  const csv = content('slots.csv')
  assert(csv.charCodeAt(0)===0xfeff && !csv.includes('"'), 'original blank CSV required')
  const [header,...rows] = csv.slice(1).replace(/\r?\n$/, '').split(/\r?\n/).map(row=>row.split(','))
  assert(header.length===26 && new Set(header).size===26 && header[3]==='要求证据种类（非实测）' &&
    header[14]==='实际证据种类' && rows.length===25 && new Set(rows.map(row=>row[0])).size===25, 'CSV size')
  assert(rows.every(row=>row.length===header.length && row.slice(4).every(value=>value==='')), 'template has filled observations')
  const articles = cards.match(/<article [\s\S]*?<\/article>/g)||[]
  assert(articles.length===5 && !/<(?:form|input|iframe|img|audio|video|object)\b/i.test(cards), 'participant cards')
  for (const [i,task] of tasks.entries()) {
    const kinds = task.acceptance.requiredEvidenceKinds
    assert(task.id === listed.tasks[i].id && eq(kinds,listed.tasks[i].requiredEvidenceKinds), 'list differs')
    assert(articles[i].startsWith('<article id="'+task.id+'"') &&
      [task.scenario, task.userInstruction, ...task.inputContract,...task.requiredDeliverables].every(label=>articles[i].includes(label)), 'card content')
    const host = notes.split('### ')[i+1]||''
    assert([task.id, task.userProfile, kinds.join(','), '首个有用结果', '可选恢复观察', '人工判断'].every(label=>host.includes(label)), 'host criteria')
    for (let j=0; j<t.participantsPerTaskMin; j++) {
      const row = rows[i*t.participantsPerTaskMin+j]
      assert(eq(row.slice(0,4), ['T'+(i+1)+'-'+(j+1),task.id,task.scenario,kinds.join('|')]), 'unexpected slot')
    }
  }
  for (const file of [notes, commands]) {
    for (const m of file.matchAll(/\]\(([^)]*)\)/g)) assert(fs.statSync(path.join(__dirname,m[1])).isFile(),'broken reference')
    for (const m of file.matchAll(/scripts\/[\w-]+\.(?:mjs|cjs)/g)) assert(fs.statSync(path.join(root,m[0])).isFile(),'missing script')
  }
  assert(!/--(?:consent|completed|evidence-complete|recovery-(?:attempted|succeeded))\s+["']?(true|false)\b|redacted-[a-z0-9-]+/i.test(commands), 'prefilled values')
  assert(!/(?:[a-z]:[\\/]|https?:\/\/|[\w.-]+@[\w.-]+\.[a-z]{2,}|\bsk-[\w-]{16,})/i.test(cards+notes+commands+csv), 'sensitive reference')
  const report = runner('report')
  assert(report.fixture === manifest.id && report.tasks.length===tasks.length &&
    ['blocked','ready_for_review'].includes(report.status), 'unexpected report')
  const perTask = tasks.map(task=>{
    const r = report.tasks.find(row=>row.id===task.id)
    const completed = report.sessions.evidence.filter(row=>row.taskId===task.id&&row.completed).length
    return {task:task.id, inProgress:r.inProgressCount, submitted:r.evidenceCount, completed,
      distinctParticipantIds:r.participantCount, missing:Math.max(0,t.participantsPerTaskMin-r.participantCount)}
  })
  return {
    kit:'passed', tasks:tasks.length, blankSlots:rows.length, blankFields:rows.length*(header.length-4),
    runnerCommands:['list','report'], evidenceWrites:0, syntheticEvidenceGenerated:false,
    operationalStatus:report.status, humanIdentityVerified:false, humanAcceptance:'requires_independent_review',
    submitted:report.sessions.evidence.length, inProgress:report.sessions.inProgress.length,
    duplicatePairs:report.duplicateParticipantTaskIds.length, missingSlots:perTask.reduce((n,r)=>n+r.missing,0),perTask
  }
}
async function printCheck() {
  const browser = await require('puppeteer-core').launch({channel:'chrome',headless:true,
    args:['--disable-background-networking','--disable-sync','--disable-extensions','--no-first-run']})
  try {
    const page=await browser.newPage()
    let externalRequests=0, pageErrors=0
    page.on('pageerror',()=>pageErrors++)
    page.on('request', r=>{if(!r.url().startsWith('file:'))externalRequests++})
    await page.setOfflineMode(true)
    await page.goto(pathToFileURL(path.join(__dirname,'cards.html')).href)
    const ids=await page.$$eval('article', els=>els.map(e=>e.id))
    const pages = async()=>Buffer.from(await page.pdf({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false}))
      .toString('latin1').match(/\/Type\s*\/Page\b/g)?.length
    const counts=[]
    for (const id of [...ids,'all']) {
      await page.select('#pick',id)
      const shown=await page.$$eval('article',els=>els.filter(e=>e.offsetHeight>0).map(e=>e.id))
      assert(eq(shown,id==='all'? ids:[id]),'card visibility')
      for(const width of [360,1280]) {
        await page.setViewport({width,height:900})
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow')
      }
      const n=await pages()
      assert(n===shown.length,'print pagination')
      counts.push(n)
    }
    assert(pageErrors===0 && externalRequests===0,'offline card integrity')
    return {status:'passed', offline:true, screenWidths:[360,1280], singleCardPages:counts.slice(0,5),allCardPages:counts[5],externalRequests,pageErrors}
  } finally {await browser.close()}
}
async function main() {
  const out = check()
  if(process.argv.includes('--print-check'))out.print = await printCheck()
  console.log(JSON.stringify(out,null,2))
}
main().catch(e=>{
  const known=String(e.stack||'').includes('at assert (')
  console.error('Kit verification failed. '+(known?e.message:'Check local files, Node and browser availability.'))
  process.exitCode=1
})
