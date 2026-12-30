import { basename, isAbsolute } from 'node:path'
import { once } from 'node:events'

async function bounded(operation, milliseconds) {
  let timer
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('Fixture shutdown timeout'), { code: 'ETIMEDOUT' })), milliseconds)
    })
    await Promise.race([Promise.resolve().then(operation), deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Close only the page and browser created by this fixture. In pipe mode a CDP
 * close can wait indefinitely for the native shell. Keep the original child
 * handle, never search for processes or signal a PID from the environment.
 * A forced or incomplete shutdown always invalidates the run.
 */
export async function closeRendererFixture(browser, page, shell, timeout = 120_000) {
  const child = browser.process()
  const owned = Boolean(child && child.pid > 0 && child.pid !== process.pid && shell && isAbsolute(shell) &&
    /^chrome-headless-shell(?:\.exe)?$/i.test(basename(shell)) && child.spawnfile === shell)
  const alive = () => Boolean(child && child.exitCode === null && child.signalCode === null)
  const started = performance.now()
  const issues = []
  let forced = false
  let attempted = false
  async function attempt(phase, operation) {
    try {
      const remaining = Math.max(1, timeout - (performance.now() - started))
      await bounded(operation, phase === 'child' ? Math.min(timeout, 2000) : remaining)
    } catch (error) {
      issues.push({ phase, code: error?.code || 'CLOSE_FAILED' })
    }
  }
  if (page && !page.isClosed()) await attempt('page', () => page.close({ runBeforeUnload: false }))
  await attempt('browser', () => browser.close())
  if (alive()) {
    if (!issues.length) issues.push({ phase: 'browser', code: 'CHILD_STILL_RUNNING' })
    if (owned && !child.killed) {
      await attempt('child', async () => {
        attempted = true
        forced = child.kill('SIGTERM')
        if (forced && alive()) await once(child, 'exit')
      })
    }
  }
  if (child && !alive() && !forced && (child.exitCode !== 0 || child.signalCode)) {
    issues.push({ phase: 'child', code: 'ABNORMAL_EXIT' })
  }
  return {
    ok: !issues.length && !alive(), owned, attempted, forced, exited: !alive(), exitCode: child?.exitCode,
    elapsedMs: Math.round(performance.now() - started), issues
  }
}
