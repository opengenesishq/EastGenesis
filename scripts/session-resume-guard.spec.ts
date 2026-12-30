// P0 (2026-12-17): a resume that targets a session already live on the main
// process must surface that existing identity so the caller/UI opens it instead
// of spawning a duplicate. This is what lets a restored conversation be re-opened
// on restart (the main process already holds it) and resolves the simultaneous
// create race by returning the existing session id for the renderer to select.
// Run with: node --import tsx scripts/session-resume-guard.spec.ts
import type { CreateSessionOptions, SessionMeta } from '../src/shared/types'
import { SessionResumeCreationGuard } from '../src/main/session-resume-guard'

let passed = 0
let failed = 0
function check(label: string, cond: boolean, detail = ''): void {
  if (cond) { passed++; console.log(`PASS ${label}`) }
  else { failed++; console.error(`FAIL ${label} ${detail}`) }
}
function meta(id: string, status: SessionMeta['status'], sdkSessionId?: string): SessionMeta {
  return { id, status, sdkSessionId } as unknown as SessionMeta
}
function opts(sdkSessionId?: string): CreateSessionOptions {
  return { resumeSdkSessionId: sdkSessionId } as unknown as CreateSessionOptions
}

async function main(): Promise<void> {
  // Resume of an already-active session returns the existing identity, does not create.
  {
    const active = meta('sess-active', 'idle', 'sdk-1')
    const guard = new SessionResumeCreationGuard(() => [active])
    let created = false
    const result = await guard.run(opts('sdk-1'), async () => { created = true; return meta('sess-new', 'starting', 'sdk-1') })
    check('resume of active session returns the existing session id', result.id === 'sess-active', `got ${result.id}`)
    check('the caller receives a projection rather than the mutable engine metadata', result !== active)
    check('resume of active session does not create a duplicate', created === false)
    let invalidRejected = false
    try { await guard.run({ ...opts('sdk-1'), forkFromSdkSessionId: 'sdk-1' }, async () => active) } catch { invalidRejected = true }
    check('invalid combined resume/fork is rejected even for a live SDK', invalidRejected)
  }
  // A closed engine is never returned to the caller. Its replacement can
  // retain the same durable task id after the history checks.
  {
    const closed = meta('sess-closed', 'closed', 'sdk-2')
    const guard = new SessionResumeCreationGuard(() => [closed])
    const result = await guard.run(opts('sdk-2'), async () => meta('sess-closed', 'starting', 'sdk-2'))
    check('resume of a closed session delegates to creation', result.id === closed.id && result.status === 'starting')
  }
  // Resume with no sdk id always creates.
  {
    const guard = new SessionResumeCreationGuard(() => [])
    let created = false
    await guard.run(opts(undefined), async () => { created = true; return meta('x', 'starting') })
    check('resume without a sdk id creates', created)
  }
  // A session mid-recovery (pending) blocks a second concurrent resume.
  {
    const guard = new SessionResumeCreationGuard(() => [])
    const first = guard.run(opts('sdk-p'), async () => { await new Promise((r) => setTimeout(r, 20)); return meta('p', 'running', 'sdk-p') })
    let secondThrew = false
    try { await guard.run(opts('sdk-p'), async () => meta('p2', 'starting', 'sdk-p')) } catch { secondThrew = true }
    await first
    check('concurrent resume during an in-flight recovery is blocked', secondThrew)
  }
  {
    const live = [meta('a', 'running', 'sdk-a'), meta('b', 'idle', 'sdk-a')]
    const guard = new SessionResumeCreationGuard(() => live)
    let ambiguous = false
    try { await guard.run(opts('sdk-a'), async () => live[1]) } catch { ambiguous = true }
    check('two owners of one SDK session are never guessed', ambiguous)
  }
  {
    const installing: SessionMeta[] = []
    const guard = new SessionResumeCreationGuard(() => installing)
    let rejected = false
    await guard.run(opts(' sdk-p '), async () => {
      installing.push(meta('pending', 'starting', 'sdk-p'))
      try { await guard.run(opts('sdk-p'), async () => installing[0]) } catch { rejected = true }
      installing.length = 0
      throw new Error('fixture rollback')
    }).catch(() => undefined)
    check('an installed but uncommitted engine is not exposed', rejected)
    const retried = await guard.run(opts('sdk-p'), async () => meta('retry', 'idle', 'sdk-p'))
    check('a rolled-back claim can be retried', retried.id === 'retry')
  }
  console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
  if (failed > 0) process.exit(1)
}

void main()
