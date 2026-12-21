import {
  SessionListSchema,
  SessionPreviewSchema,
  SessionSchema,
  SuggestResultSchema,
  TurnSchema,
  type CreateSessionBody,
  type EditMessageBody,
  type SendMessageBody,
  type Session,
  type SessionList,
  type SessionPreview,
  type SuggestResult,
  type Turn,
  type UpdateQueuedTurnBody,
  type UpdateSessionBody,
} from '@infinia/v2-protocol'

import {
  buildQuery,
  fetchResource,
  fetchText,
  fetchVoid,
  type ApiContext,
  type PageParams,
  type RequestOptions,
} from './http.js'

/**
 * Session routes (S-15 路由表「会话」域, 12 routes). Semantics of turn state
 * machines, steer/queue and clear live in S-01/S-04.
 */

export interface ListSessionsParams extends PageParams {
  /** Case-insensitive substring filter on the title (R29). */
  query?: string | undefined
  /** Omitted = only unarchived sessions come back (R29). */
  archived?: boolean | undefined
}

export function createSessionsApi(ctx: ApiContext) {
  return {
    /** GET /sessions — pinned first, then updatedAt desc (R29). */
    listSessions(
      params: ListSessionsParams = {},
      options: RequestOptions = {},
    ): Promise<SessionList> {
      return fetchResource(
        ctx,
        SessionListSchema,
        'GET',
        '/api/v1/sessions',
        {
          query: buildQuery({
            query: params.query,
            archived: params.archived,
            cursor: params.cursor,
            limit: params.limit,
          }),
        },
        options.signal,
      )
    },

    /** POST /sessions — 201 with the full Session (E2). */
    createSession(body: CreateSessionBody = {}, options: RequestOptions = {}): Promise<Session> {
      return fetchResource(ctx, SessionSchema, 'POST', '/api/v1/sessions', { body }, options.signal)
    },

    getSession(id: string, options: RequestOptions = {}): Promise<Session> {
      return fetchResource(
        ctx,
        SessionSchema,
        'GET',
        `/api/v1/sessions/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** PATCH /sessions/:id — escalate to full-access only with confirm (R8). */
    updateSession(
      id: string,
      body: UpdateSessionBody,
      options: RequestOptions = {},
    ): Promise<Session> {
      return fetchResource(
        ctx,
        SessionSchema,
        'PATCH',
        `/api/v1/sessions/${encodeURIComponent(id)}`,
        { body },
        options.signal,
      )
    },

    deleteSession(id: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/sessions/${encodeURIComponent(id)}`,
        {},
        options.signal,
      )
    },

    /** POST …/messages — 201 when idle, 202 when queued with mode (R9). */
    sendMessage(
      sessionId: string,
      body: SendMessageBody,
      options: RequestOptions = {},
    ): Promise<Turn> {
      return fetchResource(
        ctx,
        TurnSchema,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
        { body },
        options.signal,
      )
    },

    /** PATCH …/queue/:turnId — edit the queued text (R10). */
    updateQueuedTurn(
      sessionId: string,
      turnId: string,
      body: UpdateQueuedTurnBody,
      options: RequestOptions = {},
    ): Promise<Turn> {
      return fetchResource(
        ctx,
        TurnSchema,
        'PATCH',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(turnId)}`,
        { body },
        options.signal,
      )
    },

    /** POST …/queue/:turnId/steer — insert into the running turn now (R10). */
    steerQueuedTurn(sessionId: string, turnId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(turnId)}/steer`,
        {},
        options.signal,
      )
    },

    /** DELETE …/queue/:turnId — drop the queued turn, no events (E11). */
    dropQueuedTurn(sessionId: string, turnId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'DELETE',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(turnId)}`,
        {},
        options.signal,
      )
    },

    /** POST …/cancel — cancel the active turn, 204; the turn ends `cancelled`
     * via `turn.cancelled`. 404 SESSION_NOT_FOUND, 422 when idle (R30). */
    cancelTurn(sessionId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/cancel`,
        {},
        options.signal,
      )
    },

    /**
     * POST …/messages/:turnId/edit — rewind to the turn and resend (S-15
     * E26/E27, R31; body widened by specs/web R166, card W-A): 201 with the
     * fresh Turn when idle; 409 SESSION_BUSY for a busy session or a queued
     * target, 404 TURN_NOT_FOUND, 400 on an empty text or an unknown
     * attachment id (INVALID_ATTACHMENTS). `mentions` are not accepted.
     */
    editAndResend(
      sessionId: string,
      turnId: string,
      body: EditMessageBody,
      options: RequestOptions = {},
    ): Promise<Turn> {
      return fetchResource(
        ctx,
        TurnSchema,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(turnId)}/edit`,
        { body },
        options.signal,
      )
    },

    /**
     * POST …/suggest — the composer's next-input suggestion (specs/http R47,
     * card W-A): 200 with the trimmed ≤120-character text (`''` when there
     * is none) and the answering model; 409 SESSION_BUSY, 404
     * SESSION_NOT_FOUND, 422 UNPROCESSABLE_NO_MODEL. No request body.
     */
    suggest(sessionId: string, options: RequestOptions = {}): Promise<SuggestResult> {
      return fetchResource(
        ctx,
        SuggestResultSchema,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/suggest`,
        {},
        options.signal,
      )
    },

    /**
     * GET …/preview — the sidebar hover-preview texts (specs/http R48, card
     * W-A): first user text and last assistant text, whitespace-folded and
     * code-point-capped at 200; either is `null` when the fold has none.
     * Read-only, no frames.
     */
    preview(sessionId: string, options: RequestOptions = {}): Promise<SessionPreview> {
      return fetchResource(
        ctx,
        SessionPreviewSchema,
        'GET',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/preview`,
        {},
        options.signal,
      )
    },

    /**
     * specs/http R43〔2026-12-13 补 · 代码审查〕: rewind the session to the
     * turn's start and have the model answer the SAME input again (201 Turn
     * running). Busy → 409; unknown turn → 404.
     */
    regenerateTurn(sessionId: string, turnId: string, options: RequestOptions = {}): Promise<Turn> {
      return fetchResource(
        ctx,
        TurnSchema,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(turnId)}/regenerate`,
        {},
        options.signal,
      )
    },

    /** POST …/clear — truncate messages and context, keep the session (R20). */
    clearSession(sessionId: string, options: RequestOptions = {}): Promise<void> {
      return fetchVoid(
        ctx,
        'POST',
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/clear`,
        {},
        options.signal,
      )
    },

    /** GET …/export — markdown session log (R19). */
    exportSession(sessionId: string, options: RequestOptions = {}): Promise<string> {
      return fetchText(
        ctx,
        `/api/v1/sessions/${encodeURIComponent(sessionId)}/export`,
        {},
        options.signal,
      )
    },
  }
}

export type SessionsApi = ReturnType<typeof createSessionsApi>
