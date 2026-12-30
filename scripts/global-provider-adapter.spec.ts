// Standalone test for the global (cloud-native) provider adapter — the thin,
// read-only routing-layer shim that bridges Codex (OpenAI) / Claude (Anthropic)
// cloud models, without touching provider authentication. Pure functions over
// plain data, zero network / Electron / secrets.
// Run with: node --import ./scripts/run-spec.mjs scripts/global-provider-adapter.spec.ts
import {
  detectGlobalProviderFamily,
  isGlobalProviderSupported,
  buildGlobalProviderPromptAppend,
  adaptGlobalChatCompletionRequest,
  evaluateProviderEndpointSanity,
  evaluateGlobalProviderReadiness,
  GLOBAL_PROVIDER_FAMILIES
} from '../src/main/model/llm-providers/global-provider-adapter'

let passed = 0
let failed = 0

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else {
    failed += 1
    console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`)
  }
}
function checkTrue(label: string, actual: unknown): void {
  check(label, actual, true)
}

// Minimal ProviderHealthView-shaped inputs (runtime-only; types are erased).
const HEALTHY = { providerId: 'anthropic', healthy: true, circuitState: 'closed', lastProbeSuccessAt: 1_700_000_000_000, probeSuccesses: 3, recentFailures: [] }
const UNHEALTHY = { providerId: 'anthropic', healthy: false, circuitState: 'closed', probeFailures: 2, recentFailures: ['probe_timeout'] }

console.log('== DoD1: detect the cloud family (Codex=OpenAI, Claude=Anthropic) ==')
check('Claude / api.anthropic -> anthropic', detectGlobalProviderFamily({ provider: { id: 'anthropic', name: 'Claude', baseUrl: 'https://api.anthropic.com' }, model: 'claude-3' }), 'anthropic')
check('Codex / gpt / api.openai -> openai', detectGlobalProviderFamily({ provider: { id: 'openai', baseUrl: 'https://api.openai.com' }, model: 'gpt-4' }), 'openai')
check('unknown family -> generic', detectGlobalProviderFamily({ provider: { id: 'foo' }, model: 'bar' }), 'generic')
check('supported families list', [...GLOBAL_PROVIDER_FAMILIES].sort(), ['anthropic', 'generic', 'openai'])
check('isGlobalProviderSupported', isGlobalProviderSupported('anthropic') && isGlobalProviderSupported('openai') && !isGlobalProviderSupported('nope'), true)

console.log('== DoD1: prompt append guidance per family ==')
check('generic prompt append', buildGlobalProviderPromptAppend({ provider: { id: 'foo' }, model: 'bar' }), '工具调用要求:如需调用工具,必须使用接口提供的 tool_calls / function calling 结构;arguments 必须是可解析的 JSON 对象字符串,不要把工具名或参数写进普通文本、Markdown 代码块或中文说明里。')
check('anthropic prompt append adds family line', buildGlobalProviderPromptAppend({ provider: { id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, model: 'claude-3' }).includes('按 anthropic / OpenAI Chat Completions 兼容端点处理'), true)

console.log('== DoD1: request-body shaping decision ==')
check('Anthropic lifts system to top level', adaptGlobalChatCompletionRequest({}, { provider: { id: 'anthropic' }, model: 'claude-3' }).movesSystemToTopLevel, true)
check('OpenAI keeps body as-is', adaptGlobalChatCompletionRequest({ system: 'x' }, { provider: { id: 'openai' }, model: 'gpt-4' }).movesSystemToTopLevel, false)
check('adaptation family propagates', adaptGlobalChatCompletionRequest({}, { provider: { id: 'anthropic' }, model: 'claude-3' }).family, 'anthropic')

console.log('== DoD1: endpoint sanity (connectivity precondition) ==')
check('healthy baseUrl + model -> ready', evaluateProviderEndpointSanity({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'claude-3').ready, true)
check('missing baseUrl -> not ready', evaluateProviderEndpointSanity({ id: 'anthropic', baseUrl: '' }, 'claude-3').ready, false)
check('missing model -> not ready', evaluateProviderEndpointSanity({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, '').ready, false)

console.log('== DoD1: end-to-end readiness = endpoint sanity + passing health check ==')
const connected = evaluateGlobalProviderReadiness({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'claude-3', HEALTHY)
check('connected when endpoint sane + health passed', connected.connected, true)
check('health check reports healthy', connected.healthCheck.state, 'healthy')
check('health check reason ready', connected.healthCheck.reason, 'ready')

const blocked = evaluateGlobalProviderReadiness({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'claude-3', UNHEALTHY)
check('NOT connected when health failed', blocked.connected, false)
check('health check reports unhealthy', blocked.healthCheck.state, 'unhealthy')

const noEndpoint = evaluateGlobalProviderReadiness({ id: 'anthropic', baseUrl: '' }, 'claude-3', HEALTHY)
check('NOT connected when endpoint missing', noEndpoint.connected, false)

const unprobed = evaluateGlobalProviderReadiness({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'claude-3', undefined)
check('NOT connected when unprobed', unprobed.connected, false)
check('unprobed health reason', unprobed.healthCheck.reason, 'missing_observation')

console.log('== DoD2: thin routing layer — never exposes auth / secrets ==')
const probeOut = evaluateGlobalProviderReadiness({ id: 'anthropic', baseUrl: 'https://api.anthropic.com' }, 'claude-3', HEALTHY)
const secretKeys = ['apiKey', 'api_key', 'secret', 'token', 'authorization', 'password']
const leaks = secretKeys.filter((key) => key in (probeOut.endpoint as Record<string, unknown>) || key in (probeOut.healthCheck as Record<string, unknown>))
check('readiness output carries no secret fields', leaks, [])
check('endpoint sanity has no secret fields', Object.keys(probeOut.endpoint).filter((k) => secretKeys.includes(k)), [])

console.log('== boundaries: unknown/undefined model is tolerated (generic) ==')
check('undefined provider -> generic (tolerates missing provider id/name/baseUrl)', detectGlobalProviderFamily({ model: 'baseline' }), 'generic')

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
