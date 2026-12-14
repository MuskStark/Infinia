/// <reference types="node" />

import { z } from 'zod'

import { JsonValueSchema } from './http/workflow.js'

/**
 * Hooks contract (specs/hooks/SPEC.md, card C16 phase 1): Zod schemas for the
 * hook definitions, the stdin/stdout JSON contracts and the structured run
 * result. Design direction from ZCode v2 `docs/design/v2/hooks.md` (P0 event
 * set, JSON stdin/stdout, decision aggregation) — written fresh; no upstream
 * code. Phase 1 wires only the three tool events; the other four names exist
 * so definitions may already be written, but nothing triggers them yet.
 */

/** Every P0 hook event (specs/hooks/SPEC.md 接口). Phase 1 wires the first three. */
export const HOOK_EVENTS = [
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'UserPromptSubmit',
  'Stop',
  'SessionStart',
  'PermissionRequest',
] as const

/** HookEvent — the event a definition subscribes to. */
export const HookEventSchema = z.enum(HOOK_EVENTS)
export type HookEvent = z.infer<typeof HookEventSchema>

/** Hook events wired into the tool pipeline in phase 1. */
export const TOOL_HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const
export type ToolHookEvent = (typeof TOOL_HOOK_EVENTS)[number]

/** One hook definition as persisted in `<dataDir>/hooks.json`. */
export const HookDefinitionSchema = z.strictObject({
  /** Stable id, echoed back in every HookInput and failure reason. */
  id: z.string().min(1),
  /** The event this definition subscribes to. */
  event: HookEventSchema,
  /**
   * Regex SOURCE matched (partially, `new RegExp(source)`) against the tool
   * name for tool events. Omitted or empty matches everything. An invalid
   * regex source fails the schema, so a file carrying one loads as no hooks.
   */
  matcher: z
    .string()
    .refine((source) => {
      try {
        new RegExp(source)
        return true
      } catch {
        return false
      }
    })
    .optional(),
  /**
   * argv to spawn directly — never a shell string (specs/hooks/SPEC.md R10).
   */
  command: z.array(z.string()).min(1),
  /** Per-hook kill timeout; 1 s .. 2 min, default one minute. */
  timeoutMs: z.number().int().min(1).max(120_000).default(60_000),
  /** Disabled definitions are skipped at match time (R5). */
  enabled: z.boolean().default(true),
})
export type HookDefinition = z.infer<typeof HookDefinitionSchema>

/** The `{"hooks": [...]}` envelope of `<dataDir>/hooks.json` (R1). */
export const HooksFileSchema = z.strictObject({
  hooks: z.array(HookDefinitionSchema),
})
export type HooksFile = z.infer<typeof HooksFileSchema>

/** One hook's stdin payload (specs/hooks/SPEC.md R9). */
export const HookInputSchema = z.strictObject({
  /** The subscribed event (equals `def.event`). */
  event: HookEventSchema,
  /** The target hook's id (per-definition; the only field that varies). */
  hookId: z.string(),
  sessionId: z.string(),
  turnId: z.string(),
  /** Tool events only: the registry tool name the matcher hit. */
  toolName: z.string().optional(),
  /** PreToolUse: the validated input. Later hooks still see the ORIGINAL input (R7). */
  toolInput: z.record(z.string(), JsonValueSchema).optional(),
  /** PostToolUse: the completed frame's output as a JSON value (R9). */
  toolResult: JsonValueSchema.optional(),
  /** PostToolUseFailure: `{code, message}` of the failed frame; no toolResult (R9). */
  error: z.object({ code: z.string(), message: z.string() }).optional(),
  /** Working directory the hook spawns in (the call's workspace root). */
  cwd: z.string(),
})
export type HookInput = z.infer<typeof HookInputSchema>

/** One hook's stdout JSON (specs/hooks/SPEC.md 接口). Parsed leniently: unknown keys are stripped, never a failure. */
export const HookOutputSchema = z.object({
  decision: z.enum(['allow', 'ask', 'deny']).optional(),
  /** Human-readable reason, surfaced on deny / recorded on post events. */
  reason: z.string().optional(),
  /**
   * Complete replacement input; honoured on PreToolUse only, ignored on the
   * other events (R3.5). Re-validated by the runner before use (R7).
   */
  updatedInput: z.record(z.string(), z.unknown()).optional(),
})
export type HookOutput = z.infer<typeof HookOutputSchema>

/** The three hook decisions, in aggregation priority order deny > ask > allow. */
export type HookDecision = 'allow' | 'ask' | 'deny'

/** stderr kept in a HookRunResult is truncated to this many characters (R10). */
export const HOOK_STDERR_MAX_CHARS = 2000

/**
 * Structured outcome of one hook run (specs/hooks/SPEC.md 接口). `exitCode`
 * null means the child could not spawn or died by signal; `output` null means
 * stdout carried no parseable JSON object (an invalid-output failure, R3.4).
 */
export interface HookRunResult {
  hookId: string
  exitCode: number | null
  timedOut: boolean
  output: HookOutput | null
  stderr: string
}
