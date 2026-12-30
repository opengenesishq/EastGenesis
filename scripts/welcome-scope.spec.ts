// P0-01: the one-sentence home screen must expose three explicit routing scopes
// (provider-internal auto, cross-provider auto, fixed model) and map them to the
// correct session routingScope so cross-provider failover is reachable.
// Run with: node --import ./scripts/run-spec.mjs scripts/welcome-scope.spec.ts
import {
  welcomeSessionOptions,
  resolveWelcomeComputeSelection,
  hasAvailableCompute,
  welcomeCredentialIssue,
  type WelcomeSessionDraft,
  type WelcomeStoredComputeSelection
} from '../src/renderer/src/components/experience/welcome-session-projection'
import { AUTO_MODEL, AUTO_PROVIDER_ID } from '../src/shared/types'

let passed = 0
let failed = 0
function check(label: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) passed += 1
  else { failed += 1; console.error(`  ✗ ${label}\n      expected: ${JSON.stringify(expected)}\n      actual:   ${JSON.stringify(actual)}`) }
}

const PROVIDER_A = { id: 'prov-a', name: '主线路', ready: true, models: ['m1', 'm2'] }
const PROVIDER_B = { id: 'prov-b', name: '备用线路', ready: true, models: ['n1', 'n2'] }

function draft(routingMode: WelcomeSessionDraft['routingMode'], overrides: Partial<WelcomeSessionDraft> = {}): WelcomeSessionDraft {
  return {
    cwd: '', driveMode: 'core', model: AUTO_MODEL, taskStrategy: 'execute',
    providerId: 'prov-a', routingMode, unassigned: true, ...overrides
  }
}

console.log('== welcomeSessionOptions 路由作用域映射 ==')
const g = welcomeSessionOptions('assistant', draft('global'), '测试')
check('global → 作用域为 global', g.routingScope, 'global')
check('global → 使用自动 Provider 哨兵', g.providerId, AUTO_PROVIDER_ID)
check('global → 模型为自动', g.model, AUTO_MODEL)

const p = welcomeSessionOptions('assistant', draft('provider'), '测试')
check('provider → 作用域为 provider', p.routingScope, 'provider')
check('provider → 绑定当前厂商', p.providerId, 'prov-a')

const f = welcomeSessionOptions('assistant', draft('fixed', { model: 'm1' }), '测试')
check('fixed → 作用域为 fixed', f.routingScope, 'fixed')
check('fixed → 使用固定模型', f.model, 'm1')

console.log('== resolveWelcomeComputeSelection：双厂商保留显式 global ==')
const storedGlobal: WelcomeStoredComputeSelection = {
  computeSelectionSource: 'user', providerId: 'prov-a', model: null, routingMode: 'global'
}
const resolvedGlobal = resolveWelcomeComputeSelection([PROVIDER_A, PROVIDER_B], 'prov-a', AUTO_MODEL, storedGlobal, true)
check('双厂商时显式 global 不被收窄', resolvedGlobal.routingMode, 'global')
check('跨厂商选择保留已选厂商', resolvedGlobal.providerId, 'prov-a')

console.log('== 切换 mode 保留已选厂商 ==')
const storedProvider: WelcomeStoredComputeSelection = {
  computeSelectionSource: 'user', providerId: 'prov-b', model: null, routingMode: 'provider'
}
const afterGlobal = resolveWelcomeComputeSelection([PROVIDER_A, PROVIDER_B], 'prov-a', AUTO_MODEL, { ...storedProvider, routingMode: 'global' }, true)
check('从 provider 切到 global 仍带 prov-b', afterGlobal.providerId, 'prov-b')

console.log('== 临时阻断与授权账户 ==')
const cooling = { ...PROVIDER_A, credentialSelectable: false, credentialRouteReason: '失败冷却中，12:13:14 后可重试' }
const stopped = { ...cooling, ready: false, credentialRouteReason: '凭据已禁用' }
const account = { ...PROVIDER_B, ready: false, credentialSelectable: true }
check('冷却时不误当可用', hasAvailableCompute([cooling]), false)
check('已授权账号无需 API Key', hasAvailableCompute([account]), true)
check('单一厂商不改用户显式 global', resolveWelcomeComputeSelection(
  [PROVIDER_A], PROVIDER_A.id, AUTO_MODEL, storedGlobal, true).routingMode, 'global')
check('单一合格连接时不改用户显式 global', resolveWelcomeComputeSelection(
  [cooling, account], PROVIDER_A.id, AUTO_MODEL, storedGlobal, true).routingMode, 'global')
check('固定选择被禁用时保留原厂商和原模型', resolveWelcomeComputeSelection(
  [stopped, account], PROVIDER_A.id, AUTO_MODEL, { ...storedGlobal, routingMode: 'fixed', model: 'm2' }, true),
  { providerId: PROVIDER_A.id, model: 'm2', routingMode: 'fixed' })
check('默认固定选择被禁用时不改为跨厂商', resolveWelcomeComputeSelection(
  [stopped, account], PROVIDER_A.id, 'm1', { ...storedGlobal, computeSelectionSource: 'default' }, true),
  { providerId: PROVIDER_A.id, model: 'm1', routingMode: 'fixed' })
check('厂商限定显示冷却时间', welcomeCredentialIssue([cooling, account], PROVIDER_A.id, 'provider'), cooling.credentialRouteReason)
check('全局选择有备用可继续', welcomeCredentialIssue([cooling, account], PROVIDER_A.id, 'global'), undefined)
check('无备选显示凭据原因', welcomeCredentialIssue([stopped], '', 'global'), stopped.credentialRouteReason)

console.log(`\n== RESULT: ${passed} passed, ${failed} failed ==`)
if (failed > 0) process.exit(1)
