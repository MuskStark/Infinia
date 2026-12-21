/*
 * Runtime environment of the builder's canvas cards (card E2): the node
 * cards and the gradient edge read the catalog, the live run states and the
 * two canvas-level callbacks (note text commits, edge delete) and the
 * highlight set of the last AI edit (R30) from this
 * context — the adapter's node `data` stays the document projection, so no
 * graph change is needed to refresh run badges.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react'

import type { CatalogTool, NodeRunState } from '../contracts.js'

export interface CanvasEnv {
  readonly catalog: readonly CatalogTool[]
  /** Node id → run state of the watched run (the status badges). */
  readonly runStates: ReadonlyMap<string, NodeRunState>
  /** The note currently in inline text edit, if any. */
  readonly editingNoteId: string | null
  /** Commits a note's text (one history step). */
  onCommitNote(id: string, text: string): void
  /** Deletes the document edge stored at `index` (one history step). */
  onDeleteEdge(index: number): void
  /**
   * The nodes an AI edit just touched (ui-workflow R30): they draw an accent
   * ring until the shell clears the set.
   */
  readonly highlightedIds: ReadonlySet<string>
}

const CanvasEnvContext = createContext<CanvasEnv | null>(null)

const ENV_ERROR = 'useCanvasEnv must be used inside <CanvasEnvProvider>: the canvas cards need the builder environment.'

export function useCanvasEnv(): CanvasEnv {
  const env = useContext(CanvasEnvContext)
  if (env === null) throw new Error(ENV_ERROR)
  return env
}

export function CanvasEnvProvider({ value, children }: { value: CanvasEnv; children: ReactNode }): ReactNode {
  // The provider memoizes on the value identity the stage already keeps
  // stable (handlers via refs), so cards do not re-render spuriously.
  const memo = useMemo(() => value, [value])
  return <CanvasEnvContext.Provider value={memo}>{children}</CanvasEnvContext.Provider>
}
