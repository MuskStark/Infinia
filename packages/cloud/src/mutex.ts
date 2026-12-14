/**
 * Serialises the read-modify-write sequences of the cloud services (token
 * exchange, refresh rotation, a version upload). The document store makes
 * each of its own calls atomic but has no compare-and-swap, and the cloud is
 * one process (specs/cli R14) — so the sequences run one at a time here.
 * Tokens and codes are additionally consumed by an atomic `delete`, which is
 * what makes "one-time" hold even if a caller forgets the lock.
 */
export interface Mutex {
  /** Runs `task` after every task queued before it. */
  run<T>(task: () => Promise<T>): Promise<T>
}

export function createMutex(): Mutex {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run(task) {
      const next = tail.then(task, task)
      // A failing task must not stall the queue: the chain swallows here,
      // the caller still gets the rejection through `next`.
      tail = next.catch(() => undefined)
      return next
    },
  }
}
