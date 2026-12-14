// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/types/healthCheck.ts` — the single-key path only: the
// four-state per-model status the R69 UI renders (`unchecked | checking |
// ok | error`); the per-key credential/`ApiKeyWithStatus` union, the skip
// reasons and the persisted-cache types were dropped, and results are plain
// views kept in page memory (specs/web R69: never persisted).

/** The per-model health status the model list rows and the dialog render. */
export type ModelHealthStatus = 'unchecked' | 'checking' | 'ok' | 'error'

/** One model's check result as kept in page state (never persisted, R69). */
export interface ModelHealthView {
  status: ModelHealthStatus
  /** Round-trip latency of the probe route answer (`ok` only). */
  latencyMs?: number
  /** Server developer message, truncated to 300 chars (`error` only). */
  errorText?: string
}
