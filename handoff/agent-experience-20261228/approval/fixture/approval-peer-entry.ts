// Test-only main entry point. Must never be linked by the product config.
import '../src/main/index'
import { join } from 'node:path'
import { realpathSync, writeFileSync } from 'node:fs'
import { sessionManager } from '../src/main/sessionManager'
import type { NativeToolRuntime } from '../src/main/native-tool-runtime'

const user = process.env.USERPROFILE!
const fixture = join(user, 'Documents', 'c')
const status = (phase: string) => writeFileSync(join(process.env.TEMP!, 'fixture-state.json'), JSON.stringify({ phase }))
const off = sessionManager.subscribe(({ sessionId, event }) => {
  if (event.kind !== 'permission-request' || event.request.toolUseId !== 'call_fixture_C') return
  if (process.env.EG_APR_PEER_SCENARIO !== 'fixed-approval-test') return
  const bound = sessionManager.getPermissionEngine(sessionId)
  if (!bound?.emitSyntheticEvent || bound.meta.permissionMode !== 'default' ||
      realpathSync(bound.meta.cwd) !== realpathSync(fixture) || bound.meta.model !== 'eg-approval-loopback') return
  off()
  setImmediate(() => {
    void (async () => {
      if (sessionManager.getPermissionEngine(sessionId) !== bound) throw Error('Replaced')
      // Only the test source of the sibling request differs. Use the actual
      // running engine's permission queue and the unmodified native executor.
      const runtime = (bound as unknown as { engine: { nativeToolRuntime: NativeToolRuntime } }).engine.nativeToolRuntime
      const emit = bound.emitSyntheticEvent!.bind(bound)
      if (runtime.pendingPermissions().length !== 1) throw Error('Wrong baseline')
      const name = 'write_file'
      const input = { path: 'second.txt', content: 'D' }
      const toolUseId = 'call_fixture_C2'
      status('before-native-request')
      emit({ kind: 'tool-start', toolUseId, name })
      emit({ kind: 'assistant-message', blocks: [{ type: 'tool_use', id: toolUseId, name, input }] })
      const result = await runtime.executeToolWithPermission(name, input, toolUseId, AbortSignal.timeout(45000))
      status('returned-' + (result.reasonKind ?? result.effectStatus ?? 'other'))
      emit({ kind: 'tool-result', toolUseId, content: result.output, isError: !result.ok,
        permissionOutcome: result.permissionOutcome, effectStatus: result.effectStatus })
      status('recorded-' + (result.reasonKind ?? result.effectStatus ?? 'other'))
    })().catch(() => status('fixture-failed'))
  })
})

