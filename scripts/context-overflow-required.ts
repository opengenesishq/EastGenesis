import assert from 'node:assert/strict'
import { OpenAIEngine } from '../src/main/openaiEngine'
import { AnthropicEngine } from '../src/main/anthropicEngine'
import { commitProviderProfileStore } from '../src/main/providers'
import { ModelRouteError } from '../src/main/model/model-route-error'
import { assertNativeRequestContext, NativeContextOverflowError } from '../src/main/model/native-request-cost'
import { nativeTurnRejection } from '../src/main/model/native-turn-rejection'
import type { AgentEvent, ContextOverflow, Provider, SessionMeta } from '../src/shared/types'

type Protocol = 'chat' | 'responses' | 'anthropic'
type TurnResult = Extract<AgentEvent, { kind: 'turn-result' }>

/** Isolated Electron process. Use the production send, capacity, transcript and
 * event paths. Intercept the attempt and the tool before either can run. */
export async function contextOverflowChecks(root: string): Promise<string[]> {
  globalThis.fetch = async () => { throw new Error('fixture cannot use the network') }
  const checks: string[] = []
  const model = 'offline-context'
  const make = (protocol: Protocol, name: string, limit = 8000, maxOutputTokens?: number) => {
    const id = 'overflow-' + protocol + '-' + name
    const provider: Provider = {
      id, name: id, engine: protocol === 'anthropic' ? 'anthropic' : 'openai',
      baseUrl: 'http://127.0.0.1:1/v1', createdAt: 1, models: [model], authMode: 'none', encryptedToken: '',
      openaiProtocol: protocol === 'anthropic' ? undefined : protocol,
      advancedConfig: { schemaVersion: 1, modelProfiles: [{ model, contextWindow: limit }], runtime: { maxOutputTokens } }
    }
    commitProviderProfileStore([provider])
    const meta = {
      id, sdkSessionId: id, model, engine: provider.engine, providerId: id, title: id, cwd: root,
      status: 'idle', routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default',
      costUsd: 0, createdAt: 1, contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }
    } as SessionMeta
    const events: AgentEvent[] = []
    const emit = (event: AgentEvent) => events.push(event)
    const engine: any = protocol === 'anthropic' ? new AnthropicEngine(meta, emit) : new OpenAIEngine(meta, emit)
    engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
    const counts = { attempts: 0, tools: 0 }
    const tool = { type: 'tool_use', id: 'file-1', name: 'read_file', input: { path: 'fixture' } }
    const attempt = async () => {
      counts.attempts++
      if (counts.attempts > 1 || !['tool', 'remote'].includes(name)) throw new Error('unexpected attempt')
      if (protocol === 'anthropic') {
        return {
          text: '', thinking: '', contentBlocks: name === 'tool' ? [tool] : [],
          stopReason: name === 'tool' ? 'tool_use' : 'model_context_window_exceeded',
          usage: meta.usage, reportedUsage: null
        }
      }
      if (name === 'remote') throw new Error('context_length_exceeded')
      const calls = protocol === 'chat' ? engine.pendingToolCalls : engine.pendingResponseCalls
      calls.push({ id: tool.id, callId: tool.id, name: tool.name, argsText: JSON.stringify(tool.input) })
    }
    if (protocol === 'anthropic') engine.dependencies.modelAttempts.execute = attempt
    else engine.modelAttempts.fetch = attempt
    engine.nativeToolRuntime.describeSideEffectTarget = async () => null
    engine.nativeToolRuntime.executeToolWithPermission = async () => {
      counts.tools++
      return { ok: true, output: '界'.repeat(limit) }
    }
    const messageId = id + '-draft'
    async function send(text: string, source?: ContextOverflow['source']): Promise<TurnResult> {
      assert.equal(engine.send({ text, messageId, images: [], documents: [] }), true, meta.lastError)
      await engine.activeTurn
      const results = events.filter((event): event is TurnResult => event.kind === 'turn-result')
      assert.equal(results.length, 1, id)
      const result = results[0]
      assert.equal(result.isError, true, id)
      if (source) {
        assert.equal(result.subtype, 'routing-blocked', result.resultText)
        const detail = result.contextOverflow
        assert(detail && detail.used > limit, result.resultText)
        assert.deepEqual(detail, { source, messageId, used: detail.used, limit })
        if (name === 'summary') assert.match(result.resultText ?? '', /摘要请求/)
        else if (protocol === 'chat') assert.equal(detail.used, meta.contextTokens + (maxOutputTokens ?? Math.floor(limit / 4)))
        if (source === 'tool') assert(!('messageId' in result))
        else assert.equal(result.messageId, messageId)
        assert.deepEqual(counts, source === 'tool' ? { attempts: 1, tools: 1 } : { attempts: 0, tools: 0 })
      } else {
        assert(!('contextOverflow' in result))
        assert.equal(counts.attempts, 1)
      }
      const persisted = engine.getTranscript().find((entry: any) => entry.event.kind === 'turn-result')
      assert.deepEqual(persisted.event.contextOverflow, result.contextOverflow)
      return result
    }
    return { engine, send }
  }

  const wire = { messages: [{ role: 'user', content: '测试' }], max_output_tokens: 420 }
  const used = Buffer.byteLength(JSON.stringify(wire)) + wire.max_output_tokens
  assert.doesNotThrow(() => assertNativeRequestContext(wire, used))
  assert.throws(() => assertNativeRequestContext(wire, used - 1), error => {
    assert(error instanceof NativeContextOverflowError && error instanceof ModelRouteError)
    assert.deepEqual(nativeTurnRejection(error, 'id')?.contextOverflow,
      { source: 'request', messageId: 'id', used, limit: used - 1 })
    assert.equal(nativeTurnRejection(error)?.contextOverflow, undefined)
    const ordinary = new ModelRouteError(error.code, error.message)
    assert.equal(nativeTurnRejection(ordinary, 'id')?.contextOverflow, undefined)
    assert.equal(nativeTurnRejection(new Error(error.message), 'id'), undefined)
    return true
  })
  checks.push('exact local limit, output reservation, missing identity and matching error text')

  const long = '消息'.repeat(4000)
  await make('chat', 'message').send(long, 'message')
  await make('chat', 'output', 8000, 9000).send('short', 'request')
  for (const name of ['history', 'both', 'summary']) {
    const { engine, send } = make('chat', name)
    engine.emitSyntheticEvent({ kind: 'user-message', text: long, messageId: 'old' })
    engine.emitSyntheticEvent({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'previous' }] })
    engine.chatHistory.push({ role: 'user', content: long }, { role: 'assistant', content: 'previous' })
    engine.summarize = async (_older: unknown, auth: unknown) => name === 'summary'
      ? engine.summarizeChunk(long, auth, { windowTokens: 8000, declared: true }) : null
    await send(name === 'both' ? long : 'short', name === 'both' ? 'message' : 'history')
    assert.equal(engine.chatHistory.length, 2)
  }
  checks.push('chat message, history, both oversized, summary and output alone classified before transport')

  for (const protocol of ['chat', 'responses', 'anthropic'] as const) {
    if (protocol !== 'chat') await make(protocol, 'request').send(long, 'request')
    const limit = protocol === 'chat' ? 8000 : 160000
    await make(protocol, 'tool', limit).send('read_file', 'tool')
    const remote = await make(protocol, 'remote', limit).send('short')
    assert.equal(remote.subtype, protocol === 'anthropic' ? 'context-window' : 'error')
    checks.push(protocol + ' tool continuation refused once, nested ID persisted, remote error unmarked')
  }
  return checks
}
