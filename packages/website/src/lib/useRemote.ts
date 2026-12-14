import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError } from './api.js'

/*
 * The one way a page reads from the API (S-25 R15, R17): a loader that is
 * re-run when its inputs change, a `failed` state that carries the error
 * (pages translate it with `errorKeyOf`), and `retry`. A response that
 * arrives after a newer request was started is dropped, so slow earlier
 * calls never overwrite fresher data. While a refresh is in flight the
 * previous data stays in `data`, so a list does not blink to a skeleton.
 */

export type Remote<T> =
  | { status: 'loading'; data: T | null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'failed'; data: null; error: unknown }

export interface UseRemoteOptions {
  /** Set false while an input (a search term being debounced) is not final: nothing loads. */
  enabled?: boolean
}

export function useRemote<T>(load: () => Promise<T>, deps: readonly unknown[], options: UseRemoteOptions = {}): Remote<T> & { retry: () => void } {
  const enabled = options.enabled !== false
  const [state, setState] = useState<Remote<T>>({ status: 'loading', data: null, error: null })
  const [attempt, setAttempt] = useState(0)
  // The loader is read through a ref so the effect's dependencies stay the
  // caller's inputs alone — a new closure with the same inputs re-runs nothing.
  const loadRef = useRef(load)
  loadRef.current = load
  const run = useCallback(() => {
    if (!enabled) return
    let live = true
    setState((previous) => ({ status: 'loading', data: previous.data, error: null }))
    loadRef
      .current()
      .then((data) => {
        if (live) setState({ status: 'ready', data, error: null })
      })
      .catch((error: unknown) => {
        if (live) setState({ status: 'failed', data: null, error })
      })
    return () => {
      live = false
    }
  }, [...deps, enabled, attempt])
  useEffect(() => run(), [run])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  return { ...state, retry }
}

/** True when `error` is a failed call with that status — pages use it for "not found". */
export function hasStatus(error: unknown, status: number): boolean {
  return error instanceof ApiError && error.status === status
}
