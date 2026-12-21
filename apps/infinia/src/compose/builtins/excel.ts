import { createExcelBuiltinDefinition, createNodeFsPort, EXCEL_SERVER_ID } from '@infinia/v2-adapters'
import { callReachesOutside } from '@infinia/v2-agent'
import type { McpBuiltinDefinition } from '@infinia/v2-agent'

import type { BuiltinContext, BuiltinEntry } from './types.js'

/** The built-in `excel` server (specs/excel, cards R6.3b / R7.2 / R9.9). */
export function excelBuiltin(context: BuiltinContext): BuiltinEntry {
  return {
    id: EXCEL_SERVER_ID,
    name: 'Excel Splitter',
    reachesOutside: callReachesOutside,
    definition: createExcelBuiltinDefinition({
      fs: context.fs,
      resolveWorkspaceRoot: context.resolveWorkspaceRoot,
      uiHtml: context.uiHtmlOverride ?? context.appBundle('excel'),
      appVersion: context.version,
    }),
  }
}
