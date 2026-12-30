import { createHash, randomUUID } from 'node:crypto'
import type { CheckpointRestoreMode, RewindResult } from '../shared/types'
import type { Engine } from './engine'

type Action = CheckpointRestoreMode | 'rewindFiles'
interface Preview {
  messageId: string
  action: Action
  boundary: string
}

// A resumed conversation keeps the same session and SDK IDs. Binding receipts
// to the Engine object invalidates an older window's receipt on replacement.
const issued = new WeakMap<Engine, Map<string, Preview>>()
const MAX_PREVIEWS_PER_ENGINE = 32

export const checkpointPreviewChanged = '回退预览已失效，任务或对话可能已变化。请重新预览后再确认。'

function boundary(engine: Engine): string | undefined {
  try {
    const { id, createdAt, sdkSessionId, cwd } = engine.meta
    const digest = createHash('sha256').update(JSON.stringify([id, createdAt, sdkSessionId, cwd]))
    // New ledgers chain the tail digest to the preceding entries. Include the
    // replay window itself so legacy entries without a digest are covered too.
    for (const entry of engine.getTranscript()) digest.update(JSON.stringify(entry))
    return digest.digest('hex')
  } catch {
    return undefined
  }
}

/** Called inside the session queue. Never attach a newer transcript to an
 * earlier preview if the engine yielded while assembling its response. */
export async function previewCheckpoint<T extends RewindResult>(
  engine: Engine, messageId: string, action: Action, current: () => boolean,
  read: () => Promise<T>, stale: T
): Promise<T> {
  const before = current() ? boundary(engine) : undefined
  if (!before) return stale
  const result = await read()
  if (!result.canRewind || result.error) return result
  if (!current() || boundary(engine) !== before) return stale
  const tokens = issued.get(engine) ?? new Map<string, Preview>()
  const previewToken = randomUUID()
  if (tokens.size >= MAX_PREVIEWS_PER_ENGINE) tokens.delete(tokens.keys().next().value!)
  tokens.set(previewToken, { messageId, action, boundary: before })
  issued.set(engine, tokens)
  return { ...result, previewToken }
}

/** Consume synchronously to disallow a second submit. Recheck the boundary
 * inside the effect queue, immediately before the actual restore. */
export function claimCheckpointPreview(
  engine: Engine, messageId: string, action: Action, token: string | undefined, current: () => boolean
): (() => boolean) | undefined {
  if (typeof token !== 'string' || !token || !current()) return undefined
  const tokens = issued.get(engine)
  const preview = tokens?.get(token)
  if (!preview || preview.messageId !== messageId || preview.action !== action) return undefined
  tokens!.delete(token)
  return () => current() && boundary(engine) === preview.boundary
}
