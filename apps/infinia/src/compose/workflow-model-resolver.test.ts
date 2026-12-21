import { describe, expect, it } from 'vitest'

import type { ChatPort, ChatRequest } from '@infinia/v2-protocol'
import type { ProviderService } from '@infinia/v2-agent'

import { NoModelConfiguredError } from './chat.js'
import { createDefaultModelResolver } from './workflows.js'

/**
 * The default-model resolver (specs/workflow R26〔2026-12-15 补〕/ R28): with
 * a model id — the copilot's picker — resolution enters at that model; with
 * none at the settings `chat.defaultModelId` leg of the R11 chain
 * (`resolveChat(null)`), and an unresolvable model raises
 * `NoModelConfiguredError` (§3.2 `UNPROCESSABLE_NO_MODEL`).
 */

/** What the stubbed `resolveChat` answers with. */
type Answer = { ok: true; modelId: string } | { ok: false; message: string }

/** A providers stub recording its `resolveChat` entry ids, answering `answer`. */
function providersOf(answer: Answer): { providers: ProviderService; entries: Array<string | null | undefined> } {
  const entries: Array<string | null | undefined> = []
  const port: ChatPort = {
    async *stream(_request: ChatRequest) {
      yield { type: 'text.delta', delta: 'x' }
    },
  }
  const providers = {
    resolveChat: async (modelId: string | null | undefined) => {
      entries.push(modelId)
      return answer.ok
        ? { port, modelId: answer.modelId, providerId: 'p_alpha', contextWindow: 8192, maxOutput: 4096, reasoning: false, compat: [] }
        : { error: 'UNPROCESSABLE_NO_MODEL' as const, message: answer.message }
    },
  } as unknown as ProviderService
  return { providers, entries }
}

describe('createDefaultModelResolver (specs/workflow R26/R28)', () => {
  it('with a model id resolution enters at that model', async () => {
    const { providers, entries } = providersOf({ ok: true, modelId: 'm_picked' })
    const resolved = await createDefaultModelResolver(providers)('m_picked')
    expect(entries).toEqual(['m_picked'])
    expect(resolved.modelId).toBe('m_picked')
  })

  it('without a model id resolution enters at the settings default (null)', async () => {
    const { providers, entries } = providersOf({ ok: true, modelId: 'm_default' })
    const resolved = await createDefaultModelResolver(providers)()
    expect(entries).toEqual([null])
    expect(resolved.modelId).toBe('m_default')
  })

  it('an unresolvable model raises NoModelConfiguredError', async () => {
    const { providers } = providersOf({ ok: false, message: 'no model: unset' })
    await expect(createDefaultModelResolver(providers)('m_ghost')).rejects.toThrow(NoModelConfiguredError)
  })
})
