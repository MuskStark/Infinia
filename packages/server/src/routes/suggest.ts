import type { FastifyInstance } from 'fastify'

import type { SessionState, SuggestEntry } from '@infinia/v2-agent'
import type { SuggestResult } from '@infinia/v2-protocol'

import { ApiError } from '../errors.js'
import type { SessionRoutesDeps } from './helpers.js'

/**
 * Input suggestion (〔2026-12-15 补〕`POST /api/v1/sessions/:id/suggest`,
 * specs/http R47, specs/web R161, card W-A): the composer's ghost
 * suggestion. The route reads the session fold, takes the last ≤4
 * user/assistant entries (each text's final 1000 characters, R47) as the
 * context and forwards one plain-text model request through the injected
 * service (快速模型 → 默认模型 chain). Nothing is written to the session
 * log (R47 — same accounting as the translate route R45); the answer is
 * `{text, modelId}` with an empty text when the model produced nothing
 * usable. An unknown session is the fold's coded `SESSION_NOT_FOUND`; a
 * session that is running or awaiting approval is 409 `SESSION_BUSY`.
 */

/** The last conversation entries the suggestion context keeps (R47). */
export const SUGGEST_CONTEXT_ENTRIES = 4
/** Per-entry text budget: the tail of each context entry (R47). */
export const SUGGEST_CONTEXT_TAIL = 1000

export interface SuggestRouteDeps {
  /** The session fold the context derives from (unknown id → coded 404). */
  readonly sessions: SessionRoutesDeps['sessions']
  /** The one-shot model request; the chain and its 422 live behind it. */
  readonly suggest: (entries: readonly SuggestEntry[], signal: AbortSignal) => Promise<SuggestResult>
}

/**
 * The suggestion context from the fold (R47): the last ≤4 timeline entries
 * of kind `user`/`message` in chronological order — a user entry contributes
 * its text's final 1000 characters, a message entry the session's text parts
 * of that message joined with newlines (same tail).
 */
export function suggestEntries(state: SessionState): SuggestEntry[] {
  const picked: SuggestEntry[] = []
  for (let index = state.timeline.length - 1; index >= 0 && picked.length < SUGGEST_CONTEXT_ENTRIES; index -= 1) {
    const entry = state.timeline[index]!
    if (entry.kind === 'user') {
      picked.push({ role: 'user', text: entry.text.slice(-SUGGEST_CONTEXT_TAIL) })
    } else if (entry.kind === 'message') {
      const text = state.parts
        .filter((part) => part.messageId === entry.messageId && part.part === 'text')
        .map((part) => part.text)
        .join('\n')
        .slice(-SUGGEST_CONTEXT_TAIL)
      picked.push({ role: 'assistant', text })
    }
  }
  return picked.reverse()
}

export function registerSuggestRoutes(app: FastifyInstance, deps: SuggestRouteDeps): void {
  app.post('/api/v1/sessions/:id/suggest', async (request) => {
    const { id } = request.params as { id: string }
    const state = deps.sessions.get(id)
    if (state.status !== 'idle') {
      throw new ApiError({
        code: 'SESSION_BUSY',
        message: `session '${id}' has an active turn; suggestions need an idle session (R47)`,
      })
    }
    return deps.suggest(suggestEntries(state), request.raw.signal)
  })
}
