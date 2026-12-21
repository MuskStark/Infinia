import { createQrsyncBuiltinDefinition, QRSYNC_SERVER_ID, qrsyncReachesOutside } from '@infinia/v2-adapters'

import type { BuiltinContext, BuiltinEntry } from './types.js'

/**
 * The built-in `qrsync` server (specs/qrsync, S-27 R31): the offline
 * QR-transfer engine — `prepare`/`frames`/`end` for the send side, the save
 * three-step and the history for the receive side — with the built App HTML
 * as `ui://qrsync/app`. The history rides the host's key-value store; the
 * send/save session TTLs ride the host clock.
 */
export function qrsyncBuiltin(context: BuiltinContext): BuiltinEntry {
  return {
    id: QRSYNC_SERVER_ID,
    name: 'Offline Transfer',
    reachesOutside: qrsyncReachesOutside,
    definition: createQrsyncBuiltinDefinition({
      fs: context.fs,
      store: context.store,
      clock: context.clock,
      resolveWorkspaceRoot: context.resolveWorkspaceRoot,
      uiHtml: context.appBundle('qrsync'),
      appVersion: context.version,
    }),
  }
}
