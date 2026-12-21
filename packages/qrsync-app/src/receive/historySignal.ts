/**
 * "A transfer history row may have been written" — fired after the server
 * recorded a send (`end {played: true}`) or a receive (`save_commit`). The
 * history panel reloads on it, so its count is never the stale number it
 * loaded on mount (real-host finding: the panel read 「传输历史（0）」 right
 * after a completed receive).
 */
type Listener = () => void

const listeners = new Set<Listener>()

export function notifyHistoryChanged(): void {
  for (const listener of listeners) listener()
}

export function onHistoryChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
