import type { FastifyInstance } from 'fastify'

import type { SessionPreview } from '@infinia/v2-protocol'

import type { SessionRoutesDeps } from './helpers.js'

/**
 * Session preview (〔2026-12-15 补〕`GET /api/v1/sessions/:id/preview`,
 * specs/http R48, specs/web R162, card W-A): the sidebar hover-preview's two
 * excerpts, exported honestly from the session fold — the first user
 * timeline text and the last assistant text-part text, each with runs of
 * whitespace collapsed to single spaces and code-point-truncated to 200.
 * Read-only (no frames); an unknown session is the fold's coded
 * `SESSION_NOT_FOUND`.
 */

/** Code-point cap of each preview field (R48). */
export const PREVIEW_MAX_CHARS = 200

/** Whitespace-folded, code-point-truncated preview text (R48); absent → null. */
function previewText(raw: string | undefined): string | null {
  if (raw === undefined) return null
  const folded = raw.replace(/\s+/g, ' ')
  return [...folded].slice(0, PREVIEW_MAX_CHARS).join('')
}

export interface PreviewRouteDeps {
  /** The session fold the payload derives from (unknown id → coded 404). */
  readonly sessions: SessionRoutesDeps['sessions']
}

export function registerPreviewRoutes(app: FastifyInstance, deps: PreviewRouteDeps): void {
  app.get('/api/v1/sessions/:id/preview', async (request) => {
    const { id } = request.params as { id: string }
    const state = deps.sessions.get(id)
    const firstUser = state.timeline.find((entry) => entry.kind === 'user')
    let lastAssistant: string | undefined
    for (let index = state.parts.length - 1; index >= 0; index -= 1) {
      const part = state.parts[index]!
      if (part.part === 'text') {
        lastAssistant = part.text
        break
      }
    }
    const preview: SessionPreview = {
      firstUserText: previewText(firstUser?.kind === 'user' ? firstUser.text : undefined),
      lastAssistantText: previewText(lastAssistant),
    }
    return preview
  })
}
