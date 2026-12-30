import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

// Close over the newly created directory so callers cannot pass a different
// deletion target. Retry at the root only: per-entry retries on a locked
// Windows descendant can multiply the time spent in recursive removal.
export async function createLoopbackProfile(kind) {
  assert(kind === 'task' || kind === 'failover')
  const userData = await mkdtemp(path.join(await realpath(tmpdir()), 'eastgenesis-' + kind + '-loopback-'))
  const delays = [100, 200, 400, 800]
  let cleanup
  async function remove() {
    for (let attempt = 0; ; attempt++) {
      try {
        await rm(userData, { recursive: true, force: true, maxRetries: 0 })
        return attempt + 1
      } catch (error) {
        if (attempt >= delays.length || !['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) throw error
        await pause(delays[attempt])
      }
    }
  }
  return { userData, dispose: () => (cleanup ??= remove()) }
}

// Source runs load the built app through the standalone loopback fixture. It
// owns a fresh profile, blocks non-fixture traffic and quits Electron cleanly.
// The --artifact path still exercises the supplied application executable.
export async function runSourceDesktop(repoRoot, userData, ports, report, exercise) {
  const require = createRequire(path.join(repoRoot, 'package.json'))
  const { profileEnvironment, withDesktop } = require('./scripts/session-restart-loopback-required.cjs')
  const env = profileEnvironment(userData, ...ports)
  const session = { exits: [] }
  try {
    await withDesktop(env, session, async (_, page) => {
      const empty = await page.evaluate(async () =>
        !(await window.agentDesk.listProviders()).length && !(await window.agentDesk.listSessions()).length)
      assert(empty, 'A loopback test requires an empty local profile')
      await exercise(page)
    })
  } finally {
    report.sourceExits = session.exits
  }
}

// Hidden test windows throttle animation frames. Poll actual geometry instead
// and use native mouse events, including the hit test at the click point.
export async function waitForElement(page, selector, { hidden = false, timeout = 12000 } = {}) {
  try {
    await page.waitForFunction((selector, hidden) => {
      const node = document.querySelector(selector)
      const visible = Boolean(node?.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')
      return visible !== hidden
    }, { timeout, polling: 80 }, selector, hidden)
  } catch (error) {
    throw new Error('Expected ' + (hidden ? 'hidden' : 'visible') + ' selector ' + selector, { cause: error })
  }
}

export async function click(page, selector) {
  await waitForElement(page, selector)
  const point = await page.$eval(selector, node => {
    node.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = node.getBoundingClientRect()
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    return { x, y, reachable: !node.matches(':disabled') && node.contains(document.elementFromPoint(x, y)) }
  })
  assert(point.reachable, 'Obscured or disabled click target ' + selector)
  await page.mouse.click(point.x, point.y)
}
