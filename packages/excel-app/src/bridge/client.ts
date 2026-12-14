import type { ToolResult } from './result.js'
import type { Plan } from '../types.js'

/** One recorded model call the host replays to us via tool-input/tool-result (S-07 R27). */
export interface InitialCall {
  tool: string
  input: Record<string, unknown>
  result: ToolResult | null
}

/**
 * Everything the wizard may do goes through this one interface, so tests substitute a fake.
 * Tool calls go through the official MCP App bridge only — never fetch, never hand-rolled postMessage.
 */
export interface BridgeClient {
  /** The ui/initialize handshake is done. */
  ready: boolean
  locale: 'zh' | 'en'
  theme: 'light' | 'dark'
  /** First host-replayed tool-input/tool-result pair, when the App card opened on a model call. */
  initial?: InitialCall | null
  analyze(path: string): Promise<ToolResult>
  estimate(plan: Plan): Promise<ToolResult>
  split(plan: Plan, outputDir: string): Promise<ToolResult>
  browse(options: { path?: string; kind?: 'workbook' | 'directory' }): Promise<ToolResult>
  /** The host declared `infinia/pick-path` (specs/excel R36, card R9.9): the native pickers are offered. */
  canPickPath: boolean
  /** Asks the host to open the native picker; the chosen absolute path, or null when cancelled or unavailable. */
  pickPath(kind: 'file' | 'directory'): Promise<string | null>
  /** ui/message with a draft for the input box; rejects when the user declines. */
  tellAssistant(text: string): Promise<void>
}
