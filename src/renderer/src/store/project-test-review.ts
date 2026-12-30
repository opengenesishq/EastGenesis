const observers = new Set<(sessionId: string) => void>()

export function observeProjectChanges(listener: (sessionId: string) => void): () => void {
  observers.add(listener)
  return () => { observers.delete(listener) }
}

/** A test belongs to the workspace revision it started on. */
export function invalidateProjectTestResult(sessionId?: string): void {
  if (sessionId) for (const listener of observers) listener(sessionId)
}
