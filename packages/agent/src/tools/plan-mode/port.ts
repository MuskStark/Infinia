import type { SessionMode } from '@infinia/v2-protocol'

/**
 * Session-mode seam of the plan-mode tools (specs/tools/builtin.md
 * enter/exit-plan-mode 〔2026-12-04 补〕; design reference ZCode
 * `apps/zcode-cli/docs/design/v2/tool/16-plan-mode.md`「Runtime 和事件」):
 * the tool handlers never touch the session resource directly — a mode
 * change is a session patch through the host's normal append→publish path
 * (S-04 R25), reached only through this injected port. The registry is
 * shared across sessions, so the composition root hands the tools a
 * {@link SessionModePortSource} and each call resolves its own port from the
 * `ToolContext.sessionId`.
 */

/** Per-session read/write view of the session's interaction mode. */
export interface SessionModePort {
  /** The session's current mode; `default` when the fold never carried one. */
  get(): SessionMode
  /**
   * Patches the session's mode (S-04 R25). Resolves once the
   * `session.updated` frame is appended and published; rejects when the
   * patch fails (unknown session, log append failure) — the tool maps that
   * onto its coded error.
   */
  set(mode: SessionMode): Promise<void> | void
  /**
   * True when this session must not leave plan mode (specs/subagents R15
   * 〔2026-12-04 补 · card C34〕: a `task` child that inherited its parent's
   * `plan` mode). `exit-plan-mode` refuses with `PLAN_MODE_LOCKED` before any
   * patch; absent (every ordinary session) → behaviour unchanged.
   */
  locked?: boolean
}

/** What the tool factories take: a port lookup per session id. */
export interface SessionModePortSource {
  portFor(sessionId: string): SessionModePort
}

/** Tool error codes (builtin.md; INVALID_INPUT comes from the runner). */
export const PLAN_MODE_ERROR_CODES = {
  /** No `SessionModePortSource` is wired into the tool factory (config error). */
  unavailable: 'PLAN_MODE_UNAVAILABLE',
  /** The port lookup or the session patch failed; the message carries the reason. */
  setFailed: 'PLAN_MODE_SET_FAILED',
  /** C34: a plan-locked child session cannot exit plan mode (subagents R15). */
  locked: 'PLAN_MODE_LOCKED',
} as const

/**
 * R41: the single model-facing line the system prompt gains while the
 * session is in plan mode (turn/SPEC.md R41; injected by the session
 * wiring's prompt wrapper, `machine-builder.ts`).
 */
export const PLAN_MODE_PROMPT_LINE =
  'Plan mode is active: research with read-only tools, then call exit-plan-mode with the plan; do not attempt changes.'
