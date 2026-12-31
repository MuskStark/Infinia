import type { FastifyInstance } from 'fastify'

import {
  CreateSessionBodySchema,
  EditMessageBodySchema,
  SendMessageBodySchema,
  UpdateQueuedTurnBodySchema,
  UpdateSessionBodySchema,
} from '@infinia/v2-protocol'
import type { Attachment, Turn, TurnAttachment, TurnInput } from '@infinia/v2-protocol'
import type { SessionPatch } from '@infinia/v2-agent'

import { ApiError } from '../errors.js'
import {
  invalidBody,
  invalidBodyField,
  invalidQuery,
  optionalString,
  parsePageQuery,
  slicePage,
  toSessionResource,
} from './helpers.js'
import type { SessionRoutesDeps } from './helpers.js'

/**
 * Session-domain routes (S-15 route table「会话」): list with R29 filters and
 * R5 pagination, create/read/update/delete, send message with the R9 mode
 * rules, the R10 queue management, cancel (R30), clear (R20), markdown export
 * (R19) and edit-and-resend (R31). Handlers parse the request, call the
 * injected `SessionRoutesDeps.sessions` service and render the resource —
 * the state machines live in the agent (S-01/S-04).
 */

type SessionRouteDeps = Pick<SessionRoutesDeps, 'models' | 'sessions' | 'uploads' | 'projects'> & {
  /**
   * The DELETE /sessions/:id cascade (宿主接线卡 item 3): called after the
   * session itself is gone — the composition root drops the session's
   * session-scope memories (S-09 R9/E11) and its rollback snapshots
   * (S-15 R32). Absent → no cascade (route tests).
   */
  readonly onSessionDeleted?: (sessionId: string) => Promise<void>
}

export function registerSessionRoutes(app: FastifyInstance, deps: SessionRouteDeps): void {
  // The rendered sandbox default follows the settings `chat.defaultSandbox`
  // when the caller supplies it (walkthrough fix 〔2026-12-03 补〕); absent the
  // resource falls back to `workspace-write` (S-15 E2).
  const renderSession = (state: Parameters<typeof toSessionResource>[0]): ReturnType<typeof toSessionResource> =>
    toSessionResource(state, deps.sessions.defaultSandbox?.())

  // GET /api/v1/sessions — R29 (pinned first, updatedAt desc from the service;
  // title substring filter; archived sessions only come back when the query
  // explicitly asks for them: `archived=true` includes them, absent/false
  // return the unarchived only — R29〔2026-12-03 补〕) + R5 pagination.
  app.get('/api/v1/sessions', async (request) => {
    const query = request.query as Record<string, unknown>
    const page = parsePageQuery(query)
    const search = optionalString(query, 'query')
    const archived = parseArchivedFilter(query)
    const needle = search === undefined ? undefined : search.toLowerCase()
    const filtered = deps.sessions.list().filter((state) => {
      if (archived !== true && state.archived) return false
      if (needle !== undefined && !state.title.toLowerCase().includes(needle)) return false
      return true
    })
    const sliced = slicePage(filtered, page.cursor, page.limit, (state) => state.id)
    return { items: sliced.items.map(renderSession), nextCursor: sliced.nextCursor }
  })

  // POST /api/v1/sessions — 201; model references must exist (R7). specs/
  // projects R3/R9 (card P1): an explicit `projectId` must exist and the
  // omitted one resolves through the R9 default; the resolved project is
  // recorded as the "most recently used" one. Without a wired projects facet
  // the route keeps its pre-projects behaviour.
  app.post('/api/v1/sessions', async (request, reply) => {
    const parsed = CreateSessionBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const body = parsed.data
    await assertModelExists(deps, body.model)
    const projectId = await resolveCreateProjectId(deps, body.projectId)
    const created = await deps.sessions.create(projectId)
    const patch: SessionPatch = {
      ...(body.title === undefined ? {} : { title: body.title }),
      ...(body.model === undefined ? {} : { model: body.model }),
      ...(body.sandbox === undefined ? {} : { sandbox: body.sandbox }),
      ...(body.reasoningEffort === undefined ? {} : { reasoningEffort: body.reasoningEffort }),
      ...(body.approvalPolicy === undefined ? {} : { approvalPolicy: body.approvalPolicy }),
      // specs/session R27〔2026-12-26 补〕: the sub-agent model rides the same patch.
      ...(body.subagentModel === undefined ? {} : { subagentModel: body.subagentModel }),
      // specs/economy R1: the economy switch rides the same patch (E1).
      ...(body.economy === undefined ? {} : { economy: body.economy }),
    }
    const state = Object.keys(patch).length === 0 ? created : await deps.sessions.update(created.id, patch)
    if (projectId !== undefined) await deps.projects?.setLastProjectId(projectId)
    reply.code(201)
    return renderSession(state)
  })

  // GET /api/v1/sessions/:id
  app.get('/api/v1/sessions/:id', async (request) => {
    const { id } = request.params as { id: string }
    return renderSession(deps.sessions.get(id))
  })

  // PATCH /api/v1/sessions/:id — R8 escalation guard runs before any change.
  app.patch('/api/v1/sessions/:id', async (request) => {
    const { id } = request.params as { id: string }
    const parsed = UpdateSessionBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const body = parsed.data
    const current = renderSession(deps.sessions.get(id))
    await assertModelExists(deps, body.model)
    if (body.sandbox === 'full-access' && current.sandbox !== 'full-access' && body.confirm !== true) {
      throw new ApiError({
        code: 'FORBIDDEN_SANDBOX_ESCALATION',
        message: 'switching the sandbox to full-access requires confirm: true (plan §3.4)',
        details: { path: 'confirm' },
      })
    }
    const patch: SessionPatch = {
      ...(body.title === undefined ? {} : { title: body.title }),
      ...(body.pinned === undefined ? {} : { pinned: body.pinned }),
      ...(body.archived === undefined ? {} : { archived: body.archived }),
      ...(body.model === undefined ? {} : { model: body.model }),
      ...(body.sandbox === undefined ? {} : { sandbox: body.sandbox }),
      // specs/session R27〔2026-12-26 补〕: string pins, explicit `null` follows.
      ...(body.subagentModel === undefined ? {} : { subagentModel: body.subagentModel }),
      // specs/economy R1: boolean only — the schema rejects anything else
      // before this point (E2), so the frame carries the value verbatim.
      ...(body.economy === undefined ? {} : { economy: body.economy }),
      ...(body.reasoningEffort === undefined ? {} : { reasoningEffort: body.reasoningEffort }),
      ...(body.mode === undefined ? {} : { mode: body.mode }),
      ...(body.approvalPolicy === undefined ? {} : { approvalPolicy: body.approvalPolicy }),
      // specs/http R46 / specs/session R26 (card W-A): the sidebar sort key
      // rides the frame verbatim; the fold ignores a non-finite one (E26).
      ...(body.order === undefined ? {} : { order: body.order }),
    }
    return renderSession(await deps.sessions.update(id, patch))
  })

  // DELETE /api/v1/sessions/:id — 204, then the wiring card's cascade: the
  // session's session-scope memories (S-09 R9) and rollback snapshots
  // (S-15 R32) go with it. A cascade failure surfaces as 500; the session
  // itself is already deleted (keyed deletions, no transaction seam).
  app.delete('/api/v1/sessions/:id', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.sessions.remove(id)
    if (deps.onSessionDeleted !== undefined) await deps.onSessionDeleted(id)
    return reply.code(204).send()
  })

  // POST /api/v1/sessions/:id/messages — R9 mode dispatch: absent mode starts
  // a turn (201); `steer`/`queue` accept only while busy (202) and raise
  // UNPROCESSABLE_SESSION_IDLE when idle. Model/budget failures come from the
  // service as coded errors (R11).
  app.post('/api/v1/sessions/:id/messages', async (request, reply) => {
    const { id } = request.params as { id: string }
    const parsed = SendMessageBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const body = parsed.data
    // Card V-F: body ids become {id, name, mediaType} from the upload store.
    const attachments = body.attachments === undefined ? undefined : await resolveUploaded(deps, body.attachments)
    const input: TurnInput = {
      text: body.text,
      ...(attachments === undefined ? {} : { attachments }),
      ...(body.mentions === undefined ? {} : { mentions: body.mentions }),
    }
    if (body.mode === undefined) {
      // R20 宿主接线: startTurn awaits the budget gate; a closed gate rejects
      // with BUDGET_EXHAUSTED (→ 429) before any frame is written.
      const started = await deps.sessions.startTurn(id, input)
      reply.code(201)
      return turnResource(id, started.turnId, 'running')
    }
    const accepted =
      body.mode === 'steer'
        ? await deps.sessions.steer(id, input)
        : await deps.sessions.queue(id, input)
    reply.code(202)
    return turnResource(id, accepted.turnId, 'queued', accepted.position)
  })

  // POST /api/v1/sessions/:id/messages/:turnId/edit — R31 with the specs/web
  // R166 body `{text, attachments?}` (card W-A): rewind to the turn and
  // resend; busy → 409 (queued targets included, R31), unknown turn → 404.
  // The attachment ids enrich through the same resolveUploaded call as the
  // send path; `mentions` are not accepted (strict body, R31/R43 amendment).
  app.post('/api/v1/sessions/:id/messages/:turnId/edit', async (request, reply) => {
    const { id, turnId } = request.params as { id: string; turnId: string }
    const parsed = EditMessageBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    if (parsed.data.text === '') throw invalidBodyField('text', 'text must be a non-empty string (R31)')
    const body = parsed.data
    // specs/web R166 (card W-A): the edit path enriches body ids exactly like
    // the send path below, so the resent `turn.started` input carries the
    // rich `{id, name, mediaType}` objects.
    const attachments = body.attachments === undefined ? undefined : await resolveUploaded(deps, body.attachments)
    const state = deps.sessions.get(id)
    if (state.queue.some((item) => item.turnId === turnId)) {
      throw new ApiError({
        code: 'SESSION_BUSY',
        message: `turn '${turnId}' is queued; edit its text via PATCH /api/v1/sessions/${id}/queue/${turnId} (R31)`,
      })
    }
    try {
      const input: TurnInput = {
        text: body.text,
        ...(attachments === undefined ? {} : { attachments }),
      }
      const started = await deps.sessions.editAndResend(id, turnId, input)
      reply.code(201)
      return turnResource(id, started.turnId, 'running')
    } catch (error) {
      // The core signals a missing rewind target with UNPROCESSABLE_REWIND_
      // TARGET; the HTTP contract names it TURN_NOT_FOUND (R31).
      if (hasCode(error, 'UNPROCESSABLE_REWIND_TARGET')) {
        throw new ApiError({
          code: 'TURN_NOT_FOUND',
          message: `turn '${turnId}' does not exist in session '${id}' (R31)`,
        })
      }
      throw error
    }
  })

  // POST /api/v1/sessions/:id/messages/:turnId/regenerate — specs/http R43
  // 〔2026-12-13 补 · 代码审查〕: rewind the session to the turn's start and
  // have the model answer the SAME input again. Idle required (busy → 409
  // SESSION_BUSY, queued targets included); unknown turn → 404 TURN_NOT_FOUND.
  // The resent text is the turn's original user input from the fold (the
  // timeline's user entry); the R43 amendment 〔2026-12-15 · specs/web R166〕
  // keeps regenerate TEXT-ONLY — attachments ride the edit route only.
  app.post('/api/v1/sessions/:id/messages/:turnId/regenerate', async (request, reply) => {
    const { id, turnId } = request.params as { id: string; turnId: string }
    const state = deps.sessions.get(id)
    if (state.queue.some((item) => item.turnId === turnId)) {
      throw new ApiError({
        code: 'SESSION_BUSY',
        message: `turn '${turnId}' is queued; drop it via DELETE /api/v1/sessions/${id}/queue/${turnId}`,
      })
    }
    const original = state.timeline.find((entry) => entry.kind === 'user' && entry.turnId === turnId)
    if (original === undefined || original.kind !== 'user') {
      throw new ApiError({
        code: 'TURN_NOT_FOUND',
        message: `turn '${turnId}' does not exist in session '${id}'`,
      })
    }
    try {
      const started = await deps.sessions.editAndResend(id, turnId, { text: original.text })
      reply.code(201)
      return turnResource(id, started.turnId, 'running')
    } catch (error) {
      // Same mapping as the edit route: the core's UNPROCESSABLE_REWIND_TARGET
      // is the HTTP contract's TURN_NOT_FOUND.
      if (hasCode(error, 'UNPROCESSABLE_REWIND_TARGET')) {
        throw new ApiError({
          code: 'TURN_NOT_FOUND',
          message: `turn '${turnId}' does not exist in session '${id}'`,
        })
      }
      throw error
    }
  })

  // POST /api/v1/sessions/:id/cancel — R30: 204, idle → 422.
  app.post('/api/v1/sessions/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string }
    deps.sessions.cancelTurn(id)
    return reply.code(204).send()
  })

  // PATCH /api/v1/sessions/:id/queue/:turnId — R10 edit, 200 Turn(queued).
  app.patch('/api/v1/sessions/:id/queue/:turnId', async (request) => {
    const { id, turnId } = request.params as { id: string; turnId: string }
    const parsed = UpdateQueuedTurnBodySchema.safeParse(request.body)
    if (!parsed.success) throw invalidBody(parsed.error)
    const updated = deps.sessions.updateQueuedTurn(id, turnId, parsed.data.text)
    return turnResource(id, updated.turnId, 'queued', updated.position)
  })

  // POST /api/v1/sessions/:id/queue/:turnId/steer — R10 promote, 204.
  app.post('/api/v1/sessions/:id/queue/:turnId/steer', async (request, reply) => {
    const { id, turnId } = request.params as { id: string; turnId: string }
    deps.sessions.steerQueuedTurn(id, turnId)
    return reply.code(204).send()
  })

  // DELETE /api/v1/sessions/:id/queue/:turnId — R10 drop, 204, no events.
  app.delete('/api/v1/sessions/:id/queue/:turnId', async (request, reply) => {
    const { id, turnId } = request.params as { id: string; turnId: string }
    deps.sessions.dropQueuedTurn(id, turnId)
    return reply.code(204).send()
  })

  // POST /api/v1/sessions/:id/clear — R20 truncate, keep the session, 204.
  app.post('/api/v1/sessions/:id/clear', async (request, reply) => {
    const { id } = request.params as { id: string }
    await deps.sessions.clear(id)
    return reply.code(204).send()
  })

  // GET /api/v1/sessions/:id/export — R19 markdown body from the service.
  app.get('/api/v1/sessions/:id/export', async (request, reply) => {
    const { id } = request.params as { id: string }
    const markdown = await deps.sessions.exportMarkdown(id)
    reply.header('content-type', 'text/markdown; charset=utf-8')
    return markdown
  })
}

/** `archived` query parameter: `true` includes archived sessions; absent or `false` = unarchived only (R29〔2026-12-03 补〕). */
function parseArchivedFilter(query: Record<string, unknown>): boolean | undefined {
  const value = query['archived']
  if (value === undefined) return undefined
  if (value === 'true') return true
  if (value === 'false') return false
  throw invalidQuery('archived')
}

/**
 * specs/projects R3/R9 (card P1): the project id a new session belongs to —
 * the body's explicit `projectId` after the existence check, else the R9
 * default resolution. `undefined` = no project (no facet wired, or the facet
 * signalled the pre-projects behaviour).
 */
async function resolveCreateProjectId(
  deps: SessionRouteDeps,
  explicit: string | undefined,
): Promise<string | undefined> {
  if (deps.projects === undefined) return undefined
  if (explicit !== undefined) {
    await deps.projects.get(explicit)
    return explicit
  }
  return (await deps.projects.resolveDefault()).id
}

/** R7: a body-referenced model that does not exist is INVALID_MODEL, not 404. */
async function assertModelExists(deps: SessionRouteDeps, model: string | null | undefined): Promise<void> {
  if (model === undefined || model === null) return
  if (await deps.models.exists(model)) return
  throw new ApiError({
    code: 'INVALID_MODEL',
    message: `model '${model}' does not exist`,
    details: { path: 'model' },
  })
}

/**
 * R7 + card V-F: every referenced attachment must exist as an upload
 * resource, and the route enriches each body id into the wire's rich
 * `{id, name, mediaType}` object from the store record, so the emitted
 * `turn.started` input carries the real file (the sent cards read it).
 * The R7 rejection is unchanged: an unknown id is 400 INVALID_ATTACHMENTS
 * (specs/turn/SPEC.md route table).
 */
async function resolveUploaded(deps: SessionRouteDeps, attachmentIds: readonly string[]): Promise<TurnAttachment[]> {
  const resolved: TurnAttachment[] = []
  for (const attachmentId of attachmentIds) {
    let record: Attachment
    try {
      record = await deps.uploads.get(attachmentId)
    } catch {
      throw new ApiError({
        code: 'INVALID_ATTACHMENTS',
        message: `attachment '${attachmentId}' has not been uploaded`,
        details: { path: 'attachments' },
      })
    }
    resolved.push({ id: record.id, name: record.name, mediaType: record.mediaType })
  }
  return resolved
}

/** The Turn resource of the 201/202 answers (S-15「Turn」). */
function turnResource(sessionId: string, turnId: string, status: 'queued' | 'running', queuePosition?: number): Turn {
  return {
    id: turnId,
    sessionId,
    status,
    ...(queuePosition === undefined ? {} : { queuePosition }),
  }
}

/** Coded-carrier probe (`error.code === code`) for the agent's error classes. */
function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}
