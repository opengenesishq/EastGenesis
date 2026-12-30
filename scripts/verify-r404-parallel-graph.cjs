'use strict'
// Render the real task graph to a string. No browser, display, IPC or user data.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('No network') }
const { isTaskDagExecutionView } = require('../src/main/task/task-snapshot-validation.ts')
const build = require('esbuild').buildSync({
  entryPoints: [join(__dirname, '../src/renderer/src/components/TaskDagGraph.tsx')],
  bundle: true, write: false, platform: 'node', external: ['react', 'react-dom'], format: 'cjs',
  loader: { '.css': 'empty' }, jsx: 'automatic', logLevel: 'silent'
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', build.outputFiles[0].text)(mod, mod.exports, require)
const TaskDagGraph = mod.exports.default
const secret = 'never-show-raw-execution-detail'
const task = { id: 'first', title: 'Review', description: secret, role: 'general', prompt: secret, dependencies: [] }
function view(status, hint) {
  return { id: 'graph', parentSessionId: 'owner', startedAt: 1, maxRetries: 2, status, layers: [['first']],
    dag: { id: 'graph', title: 'Fixture', source: secret, complexity: 'single', createdAt: 1, tasks: [task] },
    tasks: [{ task, attempts: 1, status, sessionIds: ['session'], resultText: secret, error: secret, recoveryHint: hint }],
    error: secret }
}
const draw = (execution, zh) => renderToStaticMarkup(React.createElement(TaskDagGraph, {
  execution, zh, onSelectSession: () => assert.fail('render must not open any session')
}))
let passed = 0
for (const zh of [true, false]) {
  for (const hint of ['reconcile', 'stopped', 'confirming-stop']) {
    const execution = view(hint === 'confirming-stop' ? 'running' : 'failed', hint)
    assert(isTaskDagExecutionView(execution))
    const html = draw(execution, zh)
    assert.doesNotMatch(html, new RegExp(secret))
    assert.match(html, /<button/)
    assert.match(html, zh ? /查看最近一次会话/ : /Open latest session/)
    assert.match(html, zh ? /恢复中心|核对原结果/ : /Recovery|check the original result/)
    if (hint !== 'confirming-stop') {
      assert.match(html, zh ? /自动重试/ : /automatic retry/i)
      assert.match(html, zh ? /规划.*新版本.*重新审批/ : /create and approve a new version in Plan/)
    } else assert.match(html, zh ? /等待停止确认/ : /Waiting for stop confirmation/)
    passed++
  }
  for (const [status, hint] of [['success', 'reconcile'], ['waiting', undefined], ['failed', secret]]) {
    const execution = view(status, hint)
    assert.equal(isTaskDagExecutionView(execution), hint !== secret)
    const html = draw(execution, zh)
    assert.doesNotMatch(html, new RegExp(secret))
    assert.doesNotMatch(html, /恢复中心|自动重试|automatic retry|new version in Plan|Waiting for stop confirmation/)
    passed++
  }
}
console.log(JSON.stringify({ suite: 'r404-parallel-graph', passed }))
