import type { HookDefinition, HookInput, HookRunResult } from '@infinia/v2-protocol'

/**
 * Hooks port (specs/hooks/SPEC.md 接口, card C16): the I/O boundary of the
 * hook subsystem. The core builds the per-hook `HookInput` and interprets the
 * structured `HookRunResult`; an adapter spawns the process. The agent never
 * touches `node:child_process` — this interface is the seam (architecture
 * gate enforces it).
 */
export interface HooksPort {
  /**
   * Run one hook definition once: write `input` (its `hookId` already set to
   * `def.id`) to the process's stdin, apply `def.timeoutMs`, and resolve with
   * the structured result. Never rejects per contract (spawn failure resolves
   * with `exitCode: null`); a rejection is still tolerated by the aggregator
   * as a failed hook (R4).
   */
  run(def: HookDefinition, input: HookInput, signal: AbortSignal): Promise<HookRunResult>
}

/**
 * Everything the tool runner needs: the loaded definitions plus the port.
 * Absent from the runner deps → the hook steps are skipped without awaiting
 * (specs/hooks/SPEC.md R11, zero-overhead fast path).
 */
export interface HooksRuntime {
  definitions: readonly HookDefinition[]
  port: HooksPort
}
