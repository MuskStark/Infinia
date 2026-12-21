import type { Clock, FsPort, Logger, StorePort } from '@infinia/v2-protocol'
import type { McpBuiltinDefinition } from '@infinia/v2-agent'

import type { BuiltinAppName } from '../app-bundles.js'

/**
 * What the composition root hands every built-in server definition
 * (specs/mcp R31/R32a): the real `FsPort`, the host's key-value store, the
 * per-call workspace resolver and the built App HTML.
 */
export interface BuiltinContext {
  fs: FsPort
  store: StorePort
  clock: Clock
  logger: Logger
  /** Client version advertised by the builtin server. */
  version: string
  /** The workspace root of a call's session — the owning project's directory, else the host binding; `''` = none. */
  resolveWorkspaceRoot: (sessionId: string | null) => Promise<string>
  /** The built HTML of a built-in App; never throws. */
  appBundle(name: BuiltinAppName): string
  /** Test seam: overrides the excel wizard HTML (card R6.5). */
  uiHtmlOverride?: string
  /**
   * specs/mail (S-28): the host's data directory — the mail builtin keeps its
   * AES-256-GCM credential key file under `<dataDir>/mail/credential.key`.
   * The composition root always provides it; the box touches the file only
   * when a password is first sealed.
   */
  dataDir?: string
}

/** One built-in server: its definition plus its declaration-table row. */
/** The adapter's built-in definition: id, name and a per-connect `attach`. */
export interface BuiltinServerDefinition {
  id: string
  name: string
  attach: (transport: import('@modelcontextprotocol/sdk/shared/transport.js').Transport) => Promise<void>
}

export interface BuiltinEntry {
  id: string
  name: string
  reachesOutside: McpBuiltinDefinition['reachesOutside']
  definition: BuiltinServerDefinition
}
