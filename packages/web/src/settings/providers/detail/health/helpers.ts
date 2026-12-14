// Portions Copyright (c) Cherry Studio contributors — AGPL-3.0 (see
// third_party/port-manifest.json); MODIFIED: ported from upstream
// `ProviderSettings/utils/healthCheck.ts` + `ModelList/errorMessage.ts` —
// only the two helpers the single-key R69 UI needs survive: the latency
// display and the error summarising (upstream `healthCheckErrorToDisplayString`
// becomes the raw server developer message truncated to 300 chars; the
// credential policy, multi-key aggregation, skip reasons and the i18n
// summary toast were dropped — specs/web R69).

/** Failure reasons render at most this many characters (specs/web R69). */
export const HEALTH_ERROR_MAX_CHARS = 300

/** The server's developer message, truncated (never translated, R69). */
export function truncateReason(text: string, max = HEALTH_ERROR_MAX_CHARS): string {
  return text.length <= max ? text : text.slice(0, max)
}

/** The latency segment of a checked row: `{{latency}} ms`. */
export function formatLatencyMs(latencyMs: number): string {
  return `${Math.round(latencyMs)} ms`
}
