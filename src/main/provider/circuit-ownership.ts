import type { ProviderHealth } from '../providerHealth'

type Receipt = 'current' | 'late' | 'invalid'
interface Admission {
  health: ProviderHealth
  generation: number
  settled: boolean
}

// A provider ID can occur in several profiles and over many cooldowns.
// Bind an in-flight call to its exact health object and circuit generation.
// Weak keys avoid keeping disposed profiles, requests or gateway state alive.
const admitted = new WeakMap<object, Admission>()
const generations = new WeakMap<ProviderHealth, number>()
const trials = new WeakMap<ProviderHealth, object>()
const legacy = {}

export function advanceCircuit(health: ProviderHealth): void {
  generations.set(health, (generations.get(health) ?? 0) + 1)
  trials.delete(health)
}

export function admitRequest(health: ProviderHealth, owner?: object): boolean {
  if (health.circuitState === 'open' || (owner && admitted.has(owner))) return false
  if (health.circuitState === 'half_open') {
    if (trials.has(health)) return false
    trials.set(health, owner ?? legacy)
  }
  if (owner) admitted.set(owner, { health, generation: generations.get(health) ?? 0, settled: false })
  return true
}

/** Only the one matching completion can change a trial. Older admitted
 * calls still count towards lifetime totals, never towards recovery. */
export function settleRequest(health: ProviderHealth, owner?: object): Receipt {
  const active = trials.get(health)
  if (owner) {
    const admission = admitted.get(owner)
    if (!admission || admission.health !== health || admission.settled) return 'invalid'
    admission.settled = true
    if (admission.generation !== (generations.get(health) ?? 0)) return 'late'
  } else if (health.circuitState === 'open') {
    return 'late'
  }
  if (active && active !== (owner ?? legacy)) return 'invalid'
  if (active) trials.delete(health)
  return 'current'
}
