// Only send invalidations across windows. Plans and their decisions always come from IPC.
type Change = 'plan' | 'goal' | 'continuation'
const sender = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36)

function channelFor(sessionId: string): BroadcastChannel | undefined {
  if (typeof window === 'undefined' || !window.BroadcastChannel) return
  try { return new BroadcastChannel('eg.task-review.' + sessionId) }
  catch { return undefined } // Focus and explicit refresh remain available.
}

export function notifyTaskReview(sessionId: string, change: Change): void {
  const channel = channelFor(sessionId)
  if (!channel) return
  try { channel.postMessage({ sender, change }) }
  catch { /* A closed channel cannot invalidate a successful IPC write. */ }
  finally { channel.close() }
}

export function watchTaskReview(sessionId: string, refresh: (change: Change) => void): () => void {
  const channel = channelFor(sessionId)
  if (!channel) return () => {}
  channel.onmessage = ({ data }) => {
    if (data?.sender !== sender && ['plan', 'goal', 'continuation'].includes(data?.change)) refresh(data.change)
  }
  return () => channel.close()
}
