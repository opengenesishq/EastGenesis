// node scripts/team-graph-required.mjs [new-evidence-folder]
// Real SubagentPanel, TaskDagGraph, EGButton and styles. Isolated DAG snapshots,
// offline Chromium, no Electron, provider, application profile or dispatch.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { checkRenderer } from './fixtures/desktop-renderer.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const fixture = `
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import './src/renderer/src/components/codex-desktop-shell.css'
  import SubagentPanel from './src/renderer/src/components/workbench/SubagentPanel'
  import TaskDagGraph from './src/renderer/src/components/TaskDagGraph'
  const root = createRoot(document.getElementById('root'))
  window.forbidden = []
  window.selected = []
  const stop = () => window.forbidden.push('unexpected dispatch')
  window.agentDesk = new Proxy({}, { get: (_, key) => { window.forbidden.push(String(key)); return stop } })
  window.present = (zh, execution, theme, density) => {
    Object.assign(document.documentElement.dataset, { theme, density })
    document.documentElement.lang = zh ? 'zh-CN' : 'en'
    if (!execution) return root.render(<TaskDagGraph zh={zh} />)
    root.render(<SubagentPanel zh={zh} dagExecution={execution}
      onSelectChild={session => window.selected.push(session)}
      onDispatch={stop} onDecomposeAndDispatch={stop} />)
  }
`
const entry = {
  name: 'team-graph-snapshot',
  setup(build) {
    build.onResolve({ filter: /team-graph\.jsx$/ }, () => ({ path: 'team-graph.jsx', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture, loader: 'jsx', resolveDir: root }))
  }
}

function execution(zh) {
  const hidden = '<think>PRIVATE-CONTENT</think>'
  const task = (id, title, status, deps = [], extra = {}) => ({
    task: { id, title, role: 'review', dependencies: deps, prompt: hidden, description: hidden },
    status, attempts: status === 'waiting' ? 0 : 1, sessionIds: [], ...extra
  })
  const tasks = [
    task('a', zh ? '提取数据' : 'Collect data', 'success', [], { startedAt: 0, completedAt: 0, resultText: hidden }),
    task('b', zh ? '核对价格' : 'Check prices', 'running', [], { attempts: 2, sessionIds: ['previous', 'current'],
      startedAt: Date.now() - 2500, error: hidden }),
    task('c', zh ? '核对日期' : 'Check dates', 'failed', [], { startedAt: 0, completedAt: 500, error: hidden }),
    task('d', zh ? '复核结果' : 'Review results', 'waiting', ['a', 'b']),
    task('e', zh ? '整理数据' : 'Format data', 'waiting', ['a']),
    task('f', zh ? '审批日期' : 'Approve dates', 'failed', ['c'], { attempts: 0, completedAt: 15, error: hidden }),
    task('g', zh ? '汇总失败' : 'Summarize failures', 'waiting', ['c']),
    task('h', zh ? '生成图表' : 'Make charts', 'waiting', [], { attempts: 1, startedAt: 0, error: hidden }),
    task('i', zh ? '生成报告' : 'Prepare report', 'waiting'),
    task('j', zh ? '归档' : 'Archive', 'failed', ['f'], { attempts: 0, completedAt: 17, error: hidden })
  ]
  for (const n of [5, 9]) tasks[n].task.workItemId = 'required-' + n
  return {
    dag: { title: zh ? '本月价格复核' : 'Monthly price review', tasks: tasks.map(item => item.task), source: hidden },
    layers: [['a', 'b', 'c', 'h', 'i'], ['d', 'e', 'f', 'g'], ['j']],
    tasks, status: 'running', maxRetries: 2, summary: hidden,
    autoMerge: { status: 'partial', mergedCount: 1, blockedCount: 2, skippedCount: 3, summary: hidden,
      verification: { status: 'not-run', output: hidden, command: hidden } }
  }
}

await checkRenderer('team-graph.jsx', async ({ page, settle, check, shot, report }) => {
  report.scope = 'Synthetic DAG snapshots in the real panel, headless and offline. No scheduler execution.'
  report.inputs = Object.fromEntries(['scripts/team-graph-required.mjs', 'scripts/fixtures/desktop-renderer.mjs',
    'src/renderer/src/components/TaskDagGraph.tsx', 'src/renderer/src/components/task-dag-graph.css',
    'src/renderer/src/components/workbench/SubagentPanel.tsx', 'src/renderer/src/components/workbench/subagent-panel.css',
    'src/renderer/src/styles.css', 'src/renderer/src/design-system/design-tokens.css'].map(file =>
      [file, createHash('sha256').update(readFileSync(new URL('../' + file, import.meta.url))).digest('hex')]))
  const draw = async (zh, dag, theme = 'light', density = 'comfortable') => {
    await page.evaluate((...args) => window.present(...args), zh, dag, theme, density)
    await settle()
  }
  const snapshot = () => page.$eval('.task-dag-graph', graph => {
    const counts = graph.querySelector('[role="status"]')
    const metrics = [...counts.querySelectorAll('[data-status]')]
    const cards = [...graph.querySelectorAll('.task-dag-layer .task-dag-node')]
    const text = (el, selector) => el.querySelector(selector)?.textContent || ''
    return {
      announced: counts.ariaLive === 'polite' && counts.ariaAtomic === 'true' && !counts.querySelector('.task-dag-node-meta'),
      counts: Object.fromEntries(metrics.map(m => [m.dataset.status, Number(text(m, 'strong'))])),
      status: text(graph, '.task-dag-status'),
      cards: Object.fromEntries(cards.map(c => [text(c, '.task-dag-node-title'), {
        note: text(c, '.task-dag-node-deps'), meta: text(c, '.task-dag-node-meta'), button: c.tagName === 'BUTTON'
      }])),
      private: graph.outerHTML.includes('PRIVATE-CONTENT'),
      text: graph.textContent, merge: text(graph, '.task-dag-auto-merge'),
      overflow: [graph.parentElement, graph, ...graph.querySelectorAll('*')].filter(e =>
        e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1).map(e => e.className),
      clipped: [...graph.querySelectorAll('.task-dag-node-deps, .task-dag-node-title')].some(
        e => e.clientHeight < 10 || e.scrollHeight > e.clientHeight + 1)
    }
  })
  for (const zh of [true, false]) {
    const lang = zh ? 'zh' : 'en'
    await draw(zh)
    check((await page.$eval('.task-dag-empty-title', e => e.textContent)) === (zh ? '暂无任务图' : 'No task graph yet'),
      lang + ' empty')
    for (const width of [240, 320, 360, 740]) {
      const theme = width === 320 || width === 740 ? 'light' : 'dark'
      const label = lang + ' ' + width
      await page.setViewport({ width, height: 820 })
      const dag = execution(zh)
      await draw(zh, dag, theme, theme === 'light' ? 'comfortable' : 'compact')
      const s = await snapshot()
      const card = i => s.cards[dag.tasks[i].task.title]
      check(s.announced && s.counts.success === 1 && s.counts.running === 1 && s.counts.waiting === 5 &&
            s.counts.failed === 3 && Object.keys(s.cards).length === 10, label + ' live scope and counts')
      check(!s.private && !/ETA|空闲席位|free slots/i.test(s.text), label + ' public metadata only')
      check(card(0).meta.endsWith(zh ? '0 秒' : '0s') && card(2).meta.endsWith(zh ? '<1 秒' : '<1s'), label + ' zero timestamps')
      check(card(1).meta.includes(zh ? '重试 1/2' : 'Retry 1/2') && card(1).button, label + ' retry number')
      check(card(3).note.endsWith(dag.tasks[1].task.title) && !card(3).note.includes(dag.tasks[0].task.title),
        label + ' waits for only pending dependency')
      check(card(4).note === (zh ? '依赖已就绪，待调度' : 'Dependencies met. Awaiting dispatch'), label + ' ready')
      check([5, 9].every(i => !card(i).button && card(i).note.includes(zh ? '未执行' : 'Not run')) &&
        card(5).note.includes(dag.tasks[2].task.title) && card(9).note.includes(dag.tasks[5].task.title),
        label + ' required and transitive upstream failures')
      check(card(6).note.includes(zh ? '可继续汇总' : 'Can proceed') &&
        card(6).note.includes(dag.tasks[2].task.title), label + ' optional upstream failure')
      check(card(7).note === (zh ? '待重试 1/2' : 'Awaiting retry 1/2') &&
        !/\d+( 秒|s)/.test(card(7).meta), label + ' no stale retry timer')
      check(card(8).note === (zh ? '待调度' : 'Awaiting dispatch'), label + ' ready without dependencies')
      check(s.merge.includes(zh ? '未执行' : 'Not run') && (zh || !/[\u4e00-\u9fff]/.test(s.text)), label + ' localization')
      check(!s.overflow.length && !s.clipped, label + ' readable layout ' + s.overflow.join(','))
      await page.$eval('.task-dag-graph', g => g.scrollIntoView({ block: 'start' }))
      if (width === 360 || width === 740) await shot(lang + '-' + width)
      dag.dag.title = 'long-title-'.repeat(22)
      dag.tasks[1].task.title = 'very-long-upstream-'.repeat(9)
      await draw(zh, dag, theme)
      const long = await snapshot()
      check(!long.overflow.length && !long.clipped && long.cards[dag.tasks[3].task.title].note.endsWith(dag.tasks[1].task.title),
        label + ' unbroken dependency title wraps')
    }

    const dag = execution(zh)
    await draw(zh, dag)
    await page.evaluate(() => { window.selected = [] })
    const button = 'button.task-dag-node'
    await page.focus(button)
    await page.keyboard.press('Enter')
    await page.click(button)
    check(await page.evaluate(() => window.selected.join('|') === 'current|current'), lang + ' keyboard and pointer select latest session')
    const before = await page.$eval(button + ' .task-dag-node-meta', el => el.textContent)
    await page.waitForFunction((selector, text) => document.querySelector(selector).textContent !== text,
      { timeout: 5000 }, button + ' .task-dag-node-meta', before)
    check((await snapshot()).counts.running === 1, lang + ' live timer remains outside announcement')
    Object.assign(dag.tasks[1], { status: 'success', startedAt: 0, completedAt: 3200 })
    dag.status = 'waiting'
    await draw(zh, dag)
    const done = await snapshot()
    check(done.counts.running === 0 && done.counts.success === 2 && done.status === (zh ? '等待中' : 'Waiting') &&
      done.cards[dag.tasks[1].task.title].meta.endsWith(zh ? '3 秒' : '3s') &&
      done.cards[dag.tasks[3].task.title].note.startsWith(zh ? '依赖已就绪' : 'Dependencies met'), lang + ' event update unblocks downstream')
    check(await page.$eval(button, el => document.activeElement === el), lang + ' focus retained after event update')
    dag.status = 'failed'
    await draw(zh, dag)
    const halted = await snapshot()
    check(halted.cards[dag.tasks[4].task.title].note === (zh ? '调度已停止' : 'Scheduling stopped') &&
      !halted.text.includes(zh ? '待重试' : 'Awaiting retry'), lang + ' stopped graph gives no dispatch promise')
    dag.dag.title = '<analysis>PRIVATE-CONTENT</analysis>'
    dag.tasks[1].task.title = '<think>PRIVATE-CONTENT'
    dag.tasks[1].task.role = 'legacy'
    dag.tasks[1].status = 'running'
    dag.status = 'running'
    await draw(zh, dag)
    const restored = await snapshot()
    check(!restored.private && restored.text.includes(zh ? '未知角色' : 'Unknown role') &&
      restored.cards[dag.tasks[3].task.title].note.includes(zh ? '未命名任务' : 'Untitled task'),
      lang + ' legacy roles and private markers in titles and dependencies')
  }
}, [entry])
