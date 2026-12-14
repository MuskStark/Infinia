import type { SystemPromptProvider } from './types.js'

/**
 * Per-runtime system prompt snapshot (S-01 R33, 〔2026-12-04 补〕; design
 * reference: ZCode `loop/prompt-snapshot.md`, `loop/system-prompt-contract.md`):
 * provider prompt caches match the request prefix byte for byte, so the
 * system prompt is rendered once per runtime and every later request — across
 * turns — reuses those exact bytes instead of re-rendering per round and
 * busting the cache on skills/memory text changes. A re-render happens only
 * when {@link invalidate} tombstones the snapshot (a successful compaction —
 * the next request renders once and freezes again), when the resolve key
 * differs from the render's (model id + R41〔2026-12-04 补〕 session-mode
 * variant — a plan-mode flip re-renders exactly once), or when the runtime
 * is rebuilt (a new machine instance starts empty). A null/'' render freezes
 * the no-system-message shape the same way. A throwing render caches
 * nothing, so the failure path stays the per-round retry behaviour that
 * existed before.
 */
export class PromptSnapshot {
  private cached: { modelId: string; variant: string; text: string | null } | null = null

  constructor(private readonly provider: SystemPromptProvider) {}

  /** Tombstone (R33a): the next {@link resolve} re-renders exactly once. */
  invalidate(): void {
    this.cached = null
  }

  /** The frozen bytes for the (modelId, variant) key; renders at most once per invalidation/key change. */
  async resolve(modelId: string, variant = ''): Promise<string | null> {
    const cached = this.cached
    if (cached !== null && cached.modelId === modelId && cached.variant === variant) return cached.text
    const text = (await this.provider()) ?? null
    this.cached = { modelId, variant, text }
    return text
  }
}
