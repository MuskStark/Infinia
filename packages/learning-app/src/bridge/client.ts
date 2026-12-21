import type { LessonKind } from '../types.js'
import type { ToolResult } from './result.js'

/** One recorded model call the host replays to us via tool-input/tool-result (S-07 R27). */
export interface InitialCall {
  tool: string
  input: Record<string, unknown>
  result: ToolResult | null
}

/**
 * Everything the learning App may do goes through this one interface, so tests substitute a
 * fake. Tool calls go through the official MCP App bridge only — never fetch, never
 * postMessage. All eight tools are read-only towards the platform: the config and PASSKEY
 * writes only ever touch local state, and the host answers them after its own in-card
 * approval round-trip, which this client sees simply as a slower call.
 */
export interface LearningBridgeClient {
  /** The ui/initialize handshake is done. */
  ready: boolean
  locale: 'zh' | 'en'
  theme: 'light' | 'dark'
  /** First host-replayed tool-input/tool-result pair, when the App card opened on a model call. */
  initial?: InitialCall | null
  /** R4: `{configured, baseUrl, passkeyConfigured}` — no secrets come back. */
  configGet(): Promise<ToolResult>
  /** R1/R4: stores the exported JSON text verbatim after validation. */
  configSave(configJson: string): Promise<ToolResult>
  /** R4: clears the config together with the PASSKEY. */
  configClear(): Promise<ToolResult>
  /** R5/R7: normalises and seals the cookie string; rejects one without the token. */
  passkeySet(passkey: string): Promise<ToolResult>
  /** R7: forgets the PASSKEY. */
  passkeyClear(): Promise<ToolResult>
  /** R10: major / elective hours and the platform's own pass strings. */
  progress(): Promise<ToolResult>
  /** R11/R12: one 16-item page of the given kind. */
  lessons(args: { kind: LessonKind; page?: number }): Promise<ToolResult>
  /** R13/R14: one lesson with its coursewares; `businessType` 64 = 专业, 1 = 选修. */
  lesson(args: { lessonId: number; businessType?: 1 | 64; businessId?: number }): Promise<ToolResult>
}
