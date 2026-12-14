import Fastify from 'fastify'

import type { FastifyInstance } from 'fastify'
import type {
  Approval,
  Attachment,
  Diff,
  FileChange,
  ListEnvelope,
  Project,
  TreeNode,
  TurnInput,
  Workspace,
  WorkspaceFile,
} from '@infinia/v2-protocol'
import { initialState } from '@infinia/v2-agent'
import type {
  ApprovalDecision,
  QueuedAcceptance,
  SessionPatch,
  SessionState,
  StartedTurn,
} from '@infinia/v2-agent'

import { addBearerAuth } from '../auth.js'
import { installErrorHandler } from '../errors.js'
import type { PageQuery, SessionRoutesDeps, TreeQuery } from './helpers.js'
import { CodedError, T0, TOKEN } from './session-test-errors.js'
import { FakeQuestions, questionFixture } from './session-test-questions.js'

/**
 * Hand-written fakes behind the `SessionRoutesDeps` seam (S-15 examples E2–E28
 * for the session/approval/question/workspace/upload domains): they raise the
 * same coded errors the real agent-side services throw, so the route-level
 * contract tests stay valid when the implementations land. 〔2026-12-04 补〕
 * the error/constants leaf and the question fake live in sibling files and
 * are re-exported so existing import sites stay unchanged.
 */

export { CodedError, T0, TOKEN } from './session-test-errors.js'
export { FakeQuestions, questionFixture } from './session-test-questions.js'

/** Bare Fastify instance with the global error envelope and bearer auth. */
export function buildTestApp(register: (app: FastifyInstance) => void): FastifyInstance {
  const app = Fastify({ logger: false })
  installErrorHandler(app)
  addBearerAuth(app, TOKEN)
  register(app)
  return app
}

/** Authenticated request helper; `payload` is JSON-serialized when given. */
export function call(
  app: FastifyInstance,
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  url: string,
  payload?: string | object | Buffer,
) {
  return app.inject({
    method,
    url,
    ...(payload === undefined ? {} : { payload }),
    headers: { authorization: `Bearer ${TOKEN}` },
  })
}

/** Session fold fixture with the mandatory timestamps filled in. */
export function sessionState(partial?: Partial<SessionState>): SessionState {
  return { ...initialState(), id: 's_1', createdAt: T0, updatedAt: T0, ...(partial ?? {}) }
}

/** Fake of the agent `SessionService` seam: same signatures, same coded errors
 * (`SESSION_NOT_FOUND`, `SESSION_BUSY`, `UNPROCESSABLE_*`, queue/rewind codes). */
export class FakeSessionService {
  private readonly states = new Map<string, SessionState>()
  private readonly busyIds = new Set<string>()
  private turnSeq = 0
  /** R20 宿主接线: false makes every message entry throw BUDGET_EXHAUSTED. */
  budgetOpen = true
  readonly started: { sessionId: string; input: TurnInput }[] = []
  readonly cleared: string[] = []
  readonly exported: string[] = []
  /** R11 collapse: one toggle that `UNPROCESSABLE_NO_MODEL` exercises. */
  private modelAvailable = true

  seed(state: SessionState): void {
    this.states.set(state.id, state)
  }

  /** Marks the session busy without going through `startTurn` (no turn id). */
  markBusy(sessionId: string): void {
    const state = this.get(sessionId)
    this.busyIds.add(sessionId)
    state.status = 'running'
  }

  async create(projectId?: string): Promise<SessionState> {
    const id = `s_${this.states.size + 1}`
    const state = { ...initialState(), id, createdAt: T0, updatedAt: T0, projectId: projectId ?? null }
    this.states.set(id, state)
    return state
  }

  get(sessionId: string): SessionState {
    const state = this.states.get(sessionId)
    if (state === undefined) throw new CodedError('SESSION_NOT_FOUND', `session '${sessionId}' not found`)
    return state
  }

  list(): SessionState[] {
    return [...this.states.values()].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      const at = a.updatedAt ?? ''
      const bt = b.updatedAt ?? ''
      if (at !== bt) return at > bt ? -1 : 1
      return a.id < b.id ? -1 : 1
    })
  }

  async update(sessionId: string, patch: SessionPatch): Promise<SessionState> {
    const state = this.get(sessionId)
    Object.assign(state, patch)
    return state
  }

  async remove(sessionId: string): Promise<void> {
    this.get(sessionId)
    this.states.delete(sessionId)
  }

  async startTurn(sessionId: string, input: TurnInput): Promise<StartedTurn> {
    this.assertBudget()
    const state = this.get(sessionId)
    if (this.busyIds.has(sessionId)) throw new CodedError('SESSION_BUSY', 'session has an active turn')
    if (!this.modelAvailable) throw new CodedError('UNPROCESSABLE_NO_MODEL', 'no model configured for session')
    this.busyIds.add(sessionId)
    const turnId = this.nextTurnId()
    state.status = 'running'
    state.turnId = turnId
    state.turnStartedAt[turnId] = T0
    this.started.push({ sessionId, input })
    return { turnId, status: 'running', done: Promise.resolve({ turnId, status: 'completed' }) }
  }

  async steer(sessionId: string, input: TurnInput): Promise<QueuedAcceptance> {
    this.assertBudget()
    return this.acceptPending(sessionId, input)
  }

  async queue(sessionId: string, input: TurnInput): Promise<QueuedAcceptance> {
    this.assertBudget()
    return this.acceptPending(sessionId, input)
  }

  /** R20 宿主接线: a closed gate refuses before any frame (fail closed). */
  private assertBudget(): void {
    if (!this.budgetOpen) throw new CodedError('BUDGET_EXHAUSTED', 'the budget is exhausted')
  }

  cancelTurn(sessionId: string): void {
    const state = this.get(sessionId)
    if (!this.busyIds.has(sessionId)) throw new CodedError('UNPROCESSABLE_SESSION_IDLE', 'session is idle')
    this.busyIds.delete(sessionId)
    state.status = 'idle'
    state.turnId = null
  }

  updateQueuedTurn(sessionId: string, turnId: string, text: string): { turnId: string; position: number } {
    const item = this.queuedItem(sessionId, turnId)
    item.text = text
    return { turnId, position: item.position }
  }

  dropQueuedTurn(sessionId: string, turnId: string): void {
    const state = this.get(sessionId)
    const before = state.queue.length
    state.queue = state.queue.filter((item) => item.turnId !== turnId)
    if (state.queue.length === before) {
      throw new CodedError('QUEUED_TURN_NOT_FOUND', `no queued turn '${turnId}'`)
    }
  }

  steerQueuedTurn(sessionId: string, turnId: string): void {
    this.queuedItem(sessionId, turnId)
  }

  async editAndResend(sessionId: string, turnId: string, input: TurnInput): Promise<StartedTurn> {
    this.assertBudget()
    const state = this.get(sessionId)
    if (this.busyIds.has(sessionId)) throw new CodedError('SESSION_BUSY', 'session has an active turn')
    if (state.turnStartedAt[turnId] === undefined) {
      throw new CodedError('UNPROCESSABLE_REWIND_TARGET', `no user input to rewind at '${turnId}'`)
    }
    return this.startTurn(sessionId, input)
  }

  async clear(sessionId: string): Promise<void> {
    this.get(sessionId)
    this.cleared.push(sessionId)
  }

  async exportMarkdown(sessionId: string): Promise<string> {
    const state = this.get(sessionId)
    this.exported.push(sessionId)
    return `# ${state.title}\n`
  }

  setModelAvailable(available: boolean): void {
    this.modelAvailable = available
  }

  private acceptPending(sessionId: string, input: TurnInput): QueuedAcceptance {
    const state = this.get(sessionId)
    if (!this.busyIds.has(sessionId)) throw new CodedError('UNPROCESSABLE_SESSION_IDLE', 'session is idle')
    const turnId = this.nextTurnId()
    const position = state.queue.length + 1
    state.queue.push({ turnId, position, text: input.text })
    return { turnId, position }
  }

  private queuedItem(sessionId: string, turnId: string): { turnId: string; position: number; text: string } {
    const item = this.get(sessionId).queue.find((candidate) => candidate.turnId === turnId)
    if (item === undefined) throw new CodedError('QUEUED_TURN_NOT_FOUND', `no queued turn '${turnId}'`)
    return item
  }

  private nextTurnId(): string {
    this.turnSeq += 1
    return `t_${this.turnSeq}`
  }
}

/** Fake upload store (R28): id lookup, message-reference conflict. */
export class FakeUploads {
  private readonly stored = new Map<string, Attachment>()
  private readonly referenced = new Set<string>()
  private seq = 0
  readonly saved: { name: string; mediaType: string; byteLength: number }[] = []

  /** Marks an upload as referenced by a message (`UPLOAD_CONFLICT` case). */
  refer(uploadId: string): void {
    this.referenced.add(uploadId)
  }

  async save(input: { name: string; mediaType: string; data: Uint8Array }): Promise<Attachment> {
    this.seq += 1
    const attachment: Attachment = {
      id: `at_${this.seq}`,
      name: input.name,
      sizeBytes: input.data.byteLength,
      mediaType: input.mediaType,
    }
    this.stored.set(attachment.id, attachment)
    this.saved.push({ name: input.name, mediaType: input.mediaType, byteLength: input.data.byteLength })
    return attachment
  }

  async get(uploadId: string): Promise<Attachment> {
    const attachment = this.stored.get(uploadId)
    if (attachment === undefined) throw new CodedError('UPLOAD_NOT_FOUND', `upload '${uploadId}' not found`)
    return attachment
  }

  async remove(uploadId: string): Promise<void> {
    await this.get(uploadId)
    if (this.referenced.has(uploadId)) {
      throw new CodedError('UPLOAD_CONFLICT', `upload '${uploadId}' is referenced by a message`)
    }
    this.stored.delete(uploadId)
  }
}

/** Approval fixture without decision fields (pending). */
export function approvalFixture(id: string, overrides?: Partial<Approval>): Approval {
  return {
    id,
    sessionId: 's_1',
    turnId: 't_1',
    callId: 'c_1',
    title: 'Run command',
    reason: 'the synchronous decision asked',
    options: ['allow-once', 'allow-always', 'deny'],
    ...(overrides ?? {}),
  }
}

/** HTTP-adapted approval resolve: resource out, conflict detection in. */
export class FakeApprovals {
  private readonly records = new Map<string, Approval>()
  /** R12a: every resolve call, for the form pass-through assertion. */
  readonly resolvedCalls: { approvalId: string; decision: ApprovalDecision; form: Record<string, string | number | boolean> | undefined }[] = []

  constructor(initial: Approval[]) {
    for (const record of initial) this.records.set(record.id, record)
  }

  async resolve(
    approvalId: string,
    decision: ApprovalDecision,
    form?: Record<string, string | number | boolean>,
  ): Promise<Approval> {
    this.resolvedCalls.push({ approvalId, decision, form })
    const record = this.records.get(approvalId)
    if (record === undefined) throw new CodedError('APPROVAL_NOT_FOUND', `no approval '${approvalId}'`)
    if (record.decision !== undefined) {
      throw new CodedError('APPROVAL_CONFLICT', `approval '${approvalId}' is already resolved`)
    }
    const resolved: Approval = { ...record, decision, by: 'user', resolvedAt: T0 }
    this.records.set(approvalId, resolved)
    return resolved
  }
}

/** Fake app-level workspace service (R16–R18): bound root, fixtures, coded errors. */
export class FakeWorkspace {
  private bound: { rootPath: string; name: string } | null = null
  readonly existingDirs = new Set<string>(['/tmp/ws'])
  readonly revertedPaths: (string | null)[] = []
  readonly treeQueries: TreeQuery[] = []
  readonly changeQueries: PageQuery[] = []
  /**
   * specs/projects R10 (card P1): per-session effective bindings a test seeds
   * (project-rooted sessions); a session absent from the map reads as the
   * host-level binding (legacy sessions, E10).
   */
  readonly sessionRoots = new Map<string, { rootPath: string; name: string }>()

  async get(sessionId?: string): Promise<Workspace> {
    if (sessionId !== undefined) {
      const root = this.sessionRoots.get(sessionId)
      if (root !== undefined) return { ...root }
    }
    return this.bound === null ? { rootPath: null, name: null } : { ...this.bound }
  }

  async bind(rootPath: string): Promise<Workspace> {
    if (!this.existingDirs.has(rootPath)) {
      throw new CodedError('UNPROCESSABLE_WORKSPACE_ROOT', `workspace root '${rootPath}' is not an existing directory`)
    }
    this.bound = { rootPath, name: rootPath.split('/').pop() ?? rootPath }
    return { ...this.bound }
  }

  private requireBound(): void {
    if (this.bound === null) {
      throw new CodedError('UNPROCESSABLE_WORKSPACE_UNBOUND', 'no workspace root is bound')
    }
  }

  async tree(query: TreeQuery): Promise<ListEnvelope<TreeNode>> {
    this.requireBound()
    this.treeQueries.push(query)
    return fakePage(
      [
        { name: 'docs', path: 'docs', kind: 'dir', childCount: 2 },
        { name: 'notes', path: 'notes', kind: 'dir', childCount: 0 },
        { name: 'a.txt', path: 'a.txt', kind: 'file', sizeBytes: 3 },
      ],
      query,
      (node) => node.path,
    )
  }

  async file(path: string): Promise<WorkspaceFile> {
    this.requireBound()
    if (path === 'missing.txt') throw new CodedError('FILE_NOT_FOUND', `no file '${path}' in the workspace`)
    if (path === 'pic.png') {
      return { path, kind: 'image', contentBase64: 'aGk=', mediaType: 'image/png', sizeBytes: 2, truncated: false }
    }
    return { path, kind: 'text', content: 'hello', mediaType: 'text/plain', sizeBytes: 5, truncated: false }
  }

  async changes(query: PageQuery): Promise<ListEnvelope<FileChange>> {
    this.requireBound()
    this.changeQueries.push(query)
    return fakePage(
      [
        { path: 'a.txt', status: 'modified', additions: 2, deletions: 1 },
        { path: 'b.txt', status: 'added', additions: 10, deletions: 0 },
      ],
      query,
      (change) => change.path,
    )
  }

  async diff(path: string): Promise<Diff> {
    this.requireBound()
    if (path === 'missing.txt') throw new CodedError('FILE_NOT_FOUND', `no file '${path}' in the workspace`)
    return { path, diff: `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n+new\n`, truncated: false }
  }

  async revert(path: string | undefined): Promise<void> {
    this.requireBound()
    if (path !== undefined && path === 'missing.txt') {
      throw new CodedError('FILE_NOT_FOUND', `no file '${path}' in the workspace`)
    }
    this.revertedPaths.push(path ?? null)
  }
}

/** Cursor = last returned key; `null` when the list is exhausted (R5). */
function fakePage<T>(items: T[], query: PageQuery, keyOf: (item: T) => string): ListEnvelope<T> {
  let start = 0
  if (query.cursor !== undefined) {
    const index = items.findIndex((item) => keyOf(item) === query.cursor)
    if (index >= 0) start = index + 1
  }
  const page = items.slice(start, start + query.limit)
  const more = start + query.limit < items.length
  const last = page[page.length - 1]
  return { items: page, nextCursor: more && last !== undefined ? keyOf(last) : null }
}

/** Project fixture with the mandatory timestamps (specs/projects, card P1). */
export function projectFixture(id: string, overrides?: Partial<Project>): Project {
  return {
    id,
    name: id.slice(2),
    directory: `/tmp/${id.slice(2)}`,
    createdAt: T0,
    updatedAt: T0,
    ...(overrides ?? {}),
  }
}

/**
 * Fake of the project route facet (specs/projects R3/R9, card P1): raises the
 * same coded errors the agent's `ProjectService` throws. `resolveDefault`
 * mirrors R9 — the seeded `defaultProjectId` when set, else
 * `UNPROCESSABLE_NO_PROJECT`; `setLastProjectId` records the R9 writes.
 */
export class FakeProjects {
  private readonly records = new Map<string, Project>()
  /** The R9 pointer a `resolveDefault` read returns. */
  defaultProjectId: string | null = null
  readonly lastProjectIdWrites: string[] = []

  seed(project: Project): void {
    this.records.set(project.id, project)
  }

  /** The full `SessionRoutesDeps['projects']` facet over this fake. */
  facet(): NonNullable<SessionRoutesDeps['projects']> {
    return {
      get: async (projectId) => {
        const project = this.records.get(projectId)
        if (project === undefined) throw new CodedError('PROJECT_NOT_FOUND', `project '${projectId}' not found`)
        return { ...project }
      },
      resolveDefault: async () => {
        const id = this.defaultProjectId
        if (id === null) {
          throw new CodedError('UNPROCESSABLE_NO_PROJECT', 'no project to default to; create a project first (specs/projects R9)')
        }
        return this.facet().get(id)
      },
      setLastProjectId: async (projectId) => {
        await this.facet().get(projectId)
        this.lastProjectIdWrites.push(projectId)
      },
    }
  }
}

export interface TestDeps {
  sessions: FakeSessionService
  uploads: FakeUploads
  workspace: FakeWorkspace
  approvals: FakeApprovals
  questions: FakeQuestions
  projects: FakeProjects
  deps: SessionRoutesDeps
}

/** The full `SessionRoutesDeps` object wired from every fake. */
export function makeDeps(): TestDeps {
  const sessions = new FakeSessionService()
  const uploads = new FakeUploads()
  const approvals = new FakeApprovals([approvalFixture('a_1'), approvalFixture('a_2', { decision: 'deny', by: 'user', resolvedAt: T0 })])
  const questions = new FakeQuestions([questionFixture('q_1'), questionFixture('q_2', { cardinality: 'single', allowFreeText: false })])
  const workspace = new FakeWorkspace()
  const projects = new FakeProjects()
  // specs/projects (card P1): the projects facet stays UNWIRED by default so
  // the pre-projects session tests keep their behaviour; tests that exercise
  // the project rules assign `deps.projects = projects.facet()` themselves.
  const deps: SessionRoutesDeps = {
    sessions,
    models: { exists: async (modelId) => modelId === 'm_1' },
    approvals: { resolve: (id, decision, form) => approvals.resolve(id, decision, form) },
    questions: {
      get: (id) => questions.get(id),
      answer: (id, answer) => questions.answer(id, answer),
      answerBatch: (items) => questions.answerBatch(items),
    },
    workspace,
    uploads,
  }
  return { sessions, uploads, workspace, approvals, questions, projects, deps }
}
