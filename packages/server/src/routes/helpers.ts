import { ApiError } from '../errors.js'

import type {
  Approval,
  AnswerQuestionBody,
  Attachment,
  BatchAnswerItem,
  Diff,
  FileChange,
  ListEnvelope,
  Project,
  Question,
  SandboxLevel,
  Session,
  TreeNode,
  TurnInput,
  Workspace,
  WorkspaceFile,
} from '@infinia/v2-protocol'
import type { ApprovalDecision, QueuedAcceptance, SessionPatch, SessionState, StartedTurn } from '@infinia/v2-agent'

/**
 * The service seam of card R2.1b (S-15 session/approval/question/workspace/
 * upload domains): routes parse the request, call these operations and render
 * the response — no business logic lives here. The `sessions` facet mirrors
 * the method signatures of the agent's `SessionService` (R1.6); the other
 * facets are operations no core service exposes yet, defined here so a later
 * card can provide the implementations.
 */
export interface SessionRoutesDeps {
  /** Mirrors `SessionService` (R1.6); `clear`/`exportMarkdown` have no core method yet. */
  readonly sessions: {
    /**
     * specs/projects R3 (card P1): the optional project the session is
     * created in — appended as the `session.project.set` frame by the core.
     */
    create(projectId?: string): Promise<SessionState>
    get(sessionId: string): SessionState
    list(): SessionState[]
    update(sessionId: string, patch: SessionPatch): Promise<SessionState>
    remove(sessionId: string): Promise<void>
    /** R20 宿主接线〔2026-12-13 补〕: async — the budget gate precedes the start. */
    startTurn(sessionId: string, input: TurnInput): Promise<StartedTurn>
    /** Async for the same gate; rejects with the agent's coded errors. */
    steer(sessionId: string, input: TurnInput): Promise<QueuedAcceptance>
    queue(sessionId: string, input: TurnInput): Promise<QueuedAcceptance>
    cancelTurn(sessionId: string): void
    updateQueuedTurn(sessionId: string, turnId: string, text: string): { turnId: string; position: number }
    dropQueuedTurn(sessionId: string, turnId: string): void
    steerQueuedTurn(sessionId: string, turnId: string): void
    editAndResend(sessionId: string, turnId: string, input: TurnInput): Promise<StartedTurn>
    /** R20 clear: truncates the log to the start and keeps the session. New seam method. */
    clear(sessionId: string): Promise<void>
    /** R19 export: the rendered markdown body. New seam method. */
    exportMarkdown(sessionId: string): Promise<string>
    /**
     * Sync settings default sandbox (`chat.defaultSandbox`, S-14) backing the
     * rendered Session resource of sessions without an explicit sandbox
     * (walkthrough fix 〔2026-12-03 补〕: render and runtime must agree).
     * Absent → the resource falls back to `workspace-write` (S-15 E2).
     */
    defaultSandbox?(): SandboxLevel
  }
  /**
   * specs/projects (card P1): the project operations `POST /sessions` needs —
   * the R3 existence check for an explicit `projectId`, the R9 default
   * resolution for an omitted one, and the R9 `lastProjectId` write. Optional:
   * without it the create route keeps its pre-projects behaviour (no
   * validation, no default resolution).
   */
  readonly projects?: {
    /** R3: resolves or raises PROJECT_NOT_FOUND. */
    get(projectId: string): Promise<Project>
    /** R9/E12: resolves the default project or raises UNPROCESSABLE_NO_PROJECT. */
    resolveDefault(): Promise<Project>
    /** R9: records the "most recently used" pointer (written on create). */
    setLastProjectId(projectId: string): Promise<void>
  }
  /** R7 model reference check backing `INVALID_MODEL`; new seam facet. */
  readonly models: {
    exists(modelId: string): Promise<boolean>
  }
  /**
   * HTTP-adapted approval resolve (R12): returns the materialized Approval
   * resource and distinguishes `APPROVAL_CONFLICT` from `APPROVAL_NOT_FOUND`
   * — `SessionService.resolveApproval` only exposes the pending set. New seam.
   * R12a〔2026-12-03 补〕: `form` carries the elicitation answers (S-07 R16);
   * semantic validation against the requested schema happens in the facet.
   */
  readonly approvals: {
    resolve(
      approvalId: string,
      decision: ApprovalDecision,
      form?: Record<string, string | number | boolean>,
    ): Promise<Approval>
  }
  /**
   * R14/R15 question read and answer; the core has no question-asking
   * machinery in this build (no `ask` tool), so the facet is optional and the
   * question routes register only when the composition root wires it.
   * R42〔2026-12-04 补〕: `answerBatch` is the "user submitted the card"
   * entry for ask-user batch questions (one Question per item, aligned by
   * request order). Optional: without it the batch route degrades to
   * sequential single answers and cannot settle skipped group siblings.
   */
  readonly questions?: {
    get(questionId: string): Promise<Question>
    answer(questionId: string, answer: AnswerQuestionBody): Promise<Question>
    answerBatch?(items: readonly BatchAnswerItem[]): Promise<Question[]>
  }
  /** R16–R18 app-level workspace operations; defined here, implemented later. New seam. */
  readonly workspace: {
    /**
     * specs/projects R10 (card P1): with `sessionId` the binding of that
     * session's effective root (project directory or host level); without it
     * the host-level binding, unchanged. Unknown ids raise SESSION_NOT_FOUND.
     */
    get(sessionId?: string): Promise<Workspace>
    bind(rootPath: string): Promise<Workspace>
    /**
     * specs/projects R10 (card P2): with `sessionId` and the session has a
     * project, the operation runs against that project's directory; otherwise
     * the host-level binding. Unknown ids raise SESSION_NOT_FOUND.
     */
    tree(query: TreeQuery, sessionId?: string): Promise<ListEnvelope<TreeNode>>
    file(path: string, sessionId?: string): Promise<WorkspaceFile>
    changes(query: PageQuery, sessionId?: string): Promise<ListEnvelope<FileChange>>
    diff(path: string, sessionId?: string): Promise<Diff>
    revert(path: string | undefined, sessionId?: string): Promise<void>
  }
  /** R28 upload persistence (octet-stream request form); new seam. */
  readonly uploads: {
    save(input: { name: string; mediaType: string; data: Uint8Array }): Promise<Attachment>
    get(uploadId: string): Promise<Attachment>
    remove(uploadId: string): Promise<void>
  }
}

/** R5/R16 pagination parameters after route-side parsing. */
export interface PageQuery {
  cursor?: string
  limit: number
}

/**
 * The delivery-ledger pagination (S-11 R18/R20〔2026-12-14 补〕): `limit`
 * clamps into 1–100 (default 20) and the cursor is the opaque next-page key.
 * Both delivery routes (webhooks + schedules) parse their query with
 * {@link parseDeliveryQuery}.
 */
export interface DeliveryPageQuery {
  cursor?: string
  limit?: number
}

/** `?cursor=&limit=` for the delivery lists (1–100, default 20); malformed values are INVALID_QUERY. */
export function parseDeliveryQuery(query: Record<string, unknown>): DeliveryPageQuery {
  const rawLimit = query['limit']
  let limit: number | undefined
  if (rawLimit !== undefined) {
    if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit)) throw invalidQuery('limit')
    limit = Math.min(100, Math.max(1, Number(rawLimit)))
  }
  const rawCursor = query['cursor']
  let cursor: string | undefined
  if (rawCursor !== undefined) {
    if (typeof rawCursor !== 'string' || rawCursor === '') throw invalidQuery('cursor')
    cursor = rawCursor
  }
  return { ...(cursor === undefined ? {} : { cursor }), ...(limit === undefined ? {} : { limit }) }
}

/** Tree listing adds the optional sub-directory filter. */
export interface TreeQuery extends PageQuery {
  path?: string
}

const EPOCH_ISO = '1970-01-01T00:00:00.000Z'
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

/**
 * Structural view of a zod parse failure — this package never imports zod;
 * protocol schemas are used through their `safeParse` results only.
 */
export interface SchemaIssueLike {
  path: readonly (string | number | symbol)[]
  /** zod reports strict-object unknown keys at the object level via `keys`. */
  keys?: readonly string[]
}
export interface SchemaFailureLike {
  issues: readonly SchemaIssueLike[]
}

/** `details.path` points at the first offending field (R6); `body` when the failure carries no path. */
export function firstIssuePath(failure: SchemaFailureLike): string {
  const issue = failure.issues[0]
  if (issue === undefined) return 'body'
  if (issue.path.length > 0) return issue.path.map((part) => String(part)).join('.')
  const unknownKey = issue.keys?.[0]
  return unknownKey !== undefined ? unknownKey : 'body'
}

/** 400 INVALID_BODY with `details.path` from the first schema issue (R6). */
export function invalidBody(failure: SchemaFailureLike): ApiError {
  return new ApiError({
    code: 'INVALID_BODY',
    message: 'request body failed schema validation',
    details: { path: firstIssuePath(failure) },
  })
}

/** 400 INVALID_BODY pointing at an explicit field. */
export function invalidBodyField(path: string, message: string): ApiError {
  return new ApiError({ code: 'INVALID_BODY', message, details: { path } })
}

/** 400 INVALID_QUERY pointing at the offending query parameter (R16). */
export function invalidQuery(field: string): ApiError {
  return new ApiError({
    code: 'INVALID_QUERY',
    message: `query parameter '${field}' is not a valid value`,
    details: { path: field },
  })
}

/** Required string query parameter; absent or empty fails (R16). */
export function requireString(query: Record<string, unknown>, field: string): string {
  const value = query[field]
  if (typeof value !== 'string' || value === '') throw invalidQuery(field)
  return value
}

/** Optional string query parameter; present-but-malformed fails (R16). */
export function optionalString(query: Record<string, unknown>, field: string): string | undefined {
  const value = query[field]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value === '') throw invalidQuery(field)
  return value
}

/**
 * R5 pagination: `limit` defaults to 50 and clamps into 1–200; `cursor` is an
 * opaque string echoed by the client. Malformed values are INVALID_QUERY.
 */
export function parsePageQuery(query: Record<string, unknown>): PageQuery {
  const rawLimit = query['limit']
  let limit = DEFAULT_LIMIT
  if (rawLimit !== undefined) {
    if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit)) throw invalidQuery('limit')
    limit = Math.min(MAX_LIMIT, Math.max(1, Number(rawLimit)))
  }
  const rawCursor = query['cursor']
  let cursor: string | undefined
  if (rawCursor !== undefined) {
    if (typeof rawCursor !== 'string' || rawCursor === '') throw invalidQuery('cursor')
    cursor = rawCursor
  }
  return { ...(cursor === undefined ? {} : { cursor }), limit }
}

/**
 * Slices a fully ordered, filtered list into one page. The cursor carries the
 * last returned key; an unknown cursor restarts from the top of the list.
 */
export function slicePage<T>(
  items: readonly T[],
  cursor: string | undefined,
  limit: number,
  keyOf: (item: T) => string,
): { items: T[]; nextCursor: string | null } {
  let start = 0
  if (cursor !== undefined) {
    const index = items.findIndex((item) => keyOf(item) === cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + limit)
  const more = start + limit < items.length
  const last = page[page.length - 1]
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null }
}

/**
 * Materializes the HTTP Session resource from the fold state (S-04: the fold
 * never invents defaults, the server layer applies them when rendering — the
 * sandbox/approvalPolicy defaults follow S-15 E2). `defaultSandbox` is the
 * settings `chat.defaultSandbox` when the caller knows it, so the rendered
 * sandbox matches what the permission decision and the port pruning use.
 */
export function toSessionResource(state: SessionState, defaultSandbox?: SandboxLevel): Session {
  return {
    id: state.id,
    title: state.title,
    model: state.model,
    // specs/session R27〔2026-12-26 补〕: the sub-agent model; `null` follows
    // the global role, then this session's own model (specs/subagents R16).
    subagentModel: state.subagentModel ?? null,
    // specs/economy R1〔2026-12-27 补〕: the economy switch renders like
    // `pinned` — the fold always carries the boolean (default false), so the
    // key is always present on the resource.
    economy: state.economy,
    sandbox: state.sandbox ?? defaultSandbox ?? 'workspace-write',
    // S-04 R23: the fold already carries `null` for "follow provider default".
    reasoningEffort: state.reasoningEffort,
    // S-04 R25: the fold's `null` renders as the `default` resource value.
    mode: state.mode ?? 'default',
    // specs/projects R3 (card P1): the folded owning project; `null` only on
    // legacy logs created before the frame existed (specs/projects R8).
    projectId: state.projectId,
    approvalPolicy: state.approvalPolicy ?? 'on-request',
    pinned: state.pinned,
    archived: state.archived,
    // specs/http R46 / specs/session R26 (card W-A): the sort key renders
    // only when a patch carried one — absent stays absent (E26 缺省 = 无键).
    ...(state.order === undefined ? {} : { order: state.order }),
    status: state.status,
    createdAt: state.createdAt ?? EPOCH_ISO,
    updatedAt: state.updatedAt ?? state.createdAt ?? EPOCH_ISO,
  }
}
