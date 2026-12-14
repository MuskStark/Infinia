import { useEffect, useRef, useState } from 'react'
import type { BridgeClient } from '../bridge/client.js'
import { ROOT_DIR, withDirectory, WORKBOOK_CAP, type PickerData } from '../browse.js'
import { parseDirectoryNames, parseEntries } from '../parse.js'

export type DirState = { status: 'loading' } | { status: 'ready'; names: string[] } | { status: 'error'; code: string }

export interface BrowseApi {
  data: PickerData | null
  loading: boolean
  error: string | null
  dirs: Record<string, DirState>
  loadWorkbooks(): void
  loadDir(path: string): void
}

interface BrowseState {
  data: PickerData | null
  loading: boolean
  error: string | null
  dirs: Record<string, DirState>
}

const INITIAL: BrowseState = { data: null, loading: false, error: null, dirs: {} }

/**
 * The pickers' shared cache over the `browse` tool (specs/excel R30, R33): the workbook list is
 * fetched once per wizard, folder listings are remembered per path. Failed fetches stay retryable.
 * The hook is mounted once in Wizard and outlives every step and picker.
 */
export function useBrowse(bridge: BridgeClient): BrowseApi {
  const [state, setState] = useState<BrowseState>(INITIAL)
  const ref = useRef<BrowseState>(INITIAL)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  function commit(next: BrowseState): void {
    // The two listings arrive in either order, so `data.dirs` is rebuilt from the listings that
    // are there: a folder listing that beats the workbook list is not lost.
    let data = next.data
    if (data !== null) {
      for (const [path, entry] of Object.entries(next.dirs)) {
        if (entry.status === 'ready') data = withDirectory(data, path, entry.names)
      }
    }
    ref.current = data === next.data ? next : { ...next, data }
    if (alive.current) setState(ref.current)
  }

  function loadWorkbooks(): void {
    const current = ref.current
    if (current.data !== null || current.loading) return
    commit({ ...current, loading: true, error: null })
    void bridge.browse({ kind: 'workbook' }).then(result => {
      if (!alive.current) return
      const latest = ref.current
      if (result.ok) {
        const entries = parseEntries(result.data) ?? []
        commit({
          ...latest,
          loading: false,
          data: { workbooks: entries, dirs: {}, capped: entries.length >= WORKBOOK_CAP },
        })
      } else {
        commit({ ...latest, loading: false, error: result.code })
      }
    })
  }

  function loadDir(path: string): void {
    const known = ref.current.dirs[path]
    if (known !== undefined && known.status !== 'error') return
    commit({ ...ref.current, dirs: { ...ref.current.dirs, [path]: { status: 'loading' } } })
    const request = path === ROOT_DIR ? bridge.browse({ kind: 'directory' }) : bridge.browse({ kind: 'directory', path })
    void request.then(result => {
      if (!alive.current) return
      const latest = ref.current
      if (!result.ok) {
        commit({ ...latest, dirs: { ...latest.dirs, [path]: { status: 'error', code: result.code } } })
        return
      }
      const names = parseDirectoryNames(result.data)
      const entry: DirState = names === null ? { status: 'error', code: 'ERROR_GENERIC' } : { status: 'ready', names }
      commit({ ...latest, dirs: { ...latest.dirs, [path]: entry } })
    })
  }

  return { data: state.data, loading: state.loading, error: state.error, dirs: state.dirs, loadWorkbooks, loadDir }
}
