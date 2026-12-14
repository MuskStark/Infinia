import type { ChatPort, ContextSettings } from '@infinia/v2-protocol'
import { contextPolicyOf } from '@infinia/v2-agent'
import type { ContextPolicy, ProviderService } from '@infinia/v2-agent'

import { createForwardingChatPort } from './chat.js'

/**
 * The context-policy seam of the composition root (specs/context R25/R27,
 * specs/settings R35; card 上下文设置接线〔2026-12-13 补〕): derives the core
 * `ContextPolicy` from the settings holder kept fresh by every settings
 * patch (compose/host-services.ts + routes.ts) and resolves the configured
 * compression model's chat port. Pure mapping and provider resolution —
 * the document itself is never read here.
 */

export interface ContextPolicyWiring {
  /** The settings holder kept fresh at boot and by every settings patch. */
  contextSettingsRef: { current: ContextSettings }
  /** The provider service behind the compression model resolution (R27). */
  providers: ProviderService
  /**
   * The 快速模型 role (specs/settings R43): when the group names no
   * compression model, a summary request runs on it.
   */
  quickModel?: () => string | null
}

export interface ContextPolicySeam {
  /** The live policy read the session stack consults per turn / per tool. */
  contextPolicy: () => ContextPolicy
  /**
   * R27: the compression model's port for the next summary request;
   * `null` (unset model, or unresolvable — no provider/key) = the session's
   * own port. The returned port re-resolves per stream like every other
   * forwarding port, so provider edits apply from the next compaction.
   */
  compactionChat: () => Promise<ChatPort | null>
}

export function createContextPolicySeam(wiring: ContextPolicyWiring): ContextPolicySeam {
  return {
    contextPolicy: () => contextPolicyOf(wiring.contextSettingsRef.current),
    compactionChat: async () => {
      // R27 + specs/settings R43: the group's own model, else the quick role.
      const model = wiring.contextSettingsRef.current.compressModel ?? wiring.quickModel?.() ?? null
      if (model === null) return null
      const resolved = await wiring.providers.resolveChat(model)
      if ('error' in resolved) return null
      return createForwardingChatPort(wiring.providers, () => model)
    },
  }
}
