import type { StudioResultSnapshot } from '../../../../shared/studio-result-types'

/** A ready snapshot also exists for plain chat turns with no deliverable to review. */
export function hasCurrentResult(snapshot: Pick<StudioResultSnapshot, 'state' | 'artifacts' | 'acceptances'>): boolean {
  return snapshot.state === 'ready' && (
    snapshot.artifacts.some((item) => item.deliveryScope === 'current') ||
    snapshot.acceptances.some((item) => item.deliveryScope !== 'historical')
  )
}
