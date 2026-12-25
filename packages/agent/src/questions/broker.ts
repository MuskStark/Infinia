import type {
  Clock,
  ClockTimer,
  Event,
  Logger,
  Question,
  QuestionAnswer,
  QuestionCardinality,
  QuestionChoice,
} from '@infinia/v2-protocol'

import { QuestionAnswerSchema } from '@infinia/v2-protocol'

/**
 * Question broker (builtin.md §ask-user 〔2026-12-03 补〕, S-15 R14/R15): the
 * pending table behind the `ask-user` tool. `ask` produces the
 * `question.asked` frame and parks the call until `answer`, the deadline or
 * the turn signal settles it. The core never publishes: produced frames are
 * handed back — the asked frame through the `emit` callback (the tool
 * runner's event channel), the answered frame as the `answer()` return value
 * for the session service to append and publish (the two channels never
 * carry the same frame). Timeout and cancellation produce no question frame
 * (R37〔2026-12-03 补〕: the closure rides the runner's `tool.call.failed` —
 * QUESTION_TIMEOUT / CANCELLED — or `turn.cancelled`, and the fold clears
 * `pendingQuestion` at the turn's terminal frame); they move the entry to
 * the settled table (a later `answer` then conflicts) and settle the ask.
 *
 * Batch questions (builtin.md §ask-user 〔2026-12-04 补〕, S-15 R42): asks
 * sharing a `groupId` form one card. The card gets ONE deadline armed at its
 * first ask (later members do not re-arm it); the turn signal cancels every
 * pending member; `answerBatch` is the "user submitted the card" entry —
 * answered members settle with their frames, members left unanswered (in the
 * request or not covered by it at all) settle as `skipped` with a
 * `{questionId, skipped:true}` close frame (〔2026-12-04 补 · card C34〕;
 * supersedes the earlier no-frame rule — the UI needs the frame to settle the
 * card's "waiting" state).
 */

/** Default question deadline (builtin.md: 30 minutes, configurable). */
export const DEFAULT_QUESTION_TIMEOUT_MS = 1_800_000

/** Settled questions remembered for QUESTION_CONFLICT answers (FIFO cap). */
export const QUESTION_SETTLED_MEMORY = 100

/** What a caller asks: the Question resource fields minus ids. */
export interface AskQuestionSpec {
  /** Question text (the resource's `text`). */
  text: string
  /** Options; empty for free-text-only questions. */
  choices: readonly QuestionChoice[]
  /** Meaningless while `choices` is empty. */
  cardinality: QuestionCardinality
  /** Whether a free-text answer is acceptable. */
  allowFreeText: boolean
  /**
   * R42〔2026-12-04 补〕: short UI chip label (≤12 chars, tool-validated).
   * Rides the Question resource and the asked frame when set.
   */
  header?: string
  /**
   * R42〔2026-12-04 补〕: members sharing a `groupId` form one ask-user card
   * (one deadline, cancelled together, completed by a batch submission).
   * `index` is 1-based within the card, `total` its size; all three ride the
   * resource and the asked frame and are absent on solo questions.
   */
  groupId?: string
  index?: number
  total?: number
}

/** Session context of one ask; frames are built from it. */
export interface QuestionAskContext {
  sessionId: string
  turnId: string
  /** Supplies each produced frame's `seq`; called per frame. */
  nextSeq: () => number
  /**
   * Called synchronously when the `question.asked` frame is produced, so the
   * runner's event channel carries it into the log while the ask is pending.
   */
  emit?: (event: Event) => void
  /** Aborting settles the wait as `cancelled` (turn cancellation). */
  signal?: AbortSignal
}

/** How one ask ended (`skipped`: the card was submitted without this answer). */
export type QuestionOutcome =
  | { status: 'answered'; answer: QuestionAnswer }
  | { status: 'skipped' }
  | { status: 'timeout' }
  | { status: 'cancelled' }

/** What `ask` resolves with: the outcome plus its produced frames. */
export interface QuestionAskResult {
  outcome: QuestionOutcome
  /** The produced `question.asked` frame (answered frames go through `answer`). */
  events: Event[]
}

/** One R42 batch item: `answer` absent (or the id unknown to the card) = skip. */
export interface QuestionBatchAnswerItem {
  questionId: string
  answer?: QuestionAnswer
}

/** What `answer` hands back to the caller that resolves a question. */
export interface QuestionResolution {
  /** The Question resource with `answer` and `answeredAt` filled in. */
  question: Question
  /** The `question.answered` frame; the caller appends and publishes it. */
  events: Event[]
}

/** What `answerBatch` returns: per-item resources plus the answered frames. */
export interface QuestionBatchResolution {
  /** One Question per request item, aligned by order (skipped: no `answer`). */
  questions: Question[]
  /** The `question.answered` frames, in request order; the caller appends and publishes them. */
  events: Event[]
}

/** Error codes the broker raises (builtin.md; HTTP mapping stays server-side). */
export type QuestionBrokerErrorCode =
  | 'QUESTION_NOT_FOUND'
  | 'QUESTION_CONFLICT'
  | 'INVALID_ANSWER'

/** Coded error so server layers can map by `.code` like SessionError. */
export class QuestionBrokerError extends Error {
  readonly code: QuestionBrokerErrorCode

  constructor(code: QuestionBrokerErrorCode, message: string) {
    super(message)
    this.name = 'QuestionBrokerError'
    this.code = code
  }
}

/** Bookkeeping for one R42 card: its pending members and the shared deadline. */
interface PendingGroup {
  members: Set<string>
  /** Armed once at the first ask; null until then. */
  timer: ClockTimer | null
}

interface PendingEntry {
  question: Question
  turnId: string
  /** The ask context, kept so the answered frame gets a seq from the same counter. */
  ctx: QuestionAskContext
  /** Settles exactly once; returns the answered frame (null otherwise). */
  settle(outcome: QuestionOutcome): Event | null
}

export interface QuestionBrokerServiceOptions {
  clock: Clock
  logger?: Logger
  /** Deadline in ms; defaults to {@link DEFAULT_QUESTION_TIMEOUT_MS}. */
  timeoutMs?: number
}

export class QuestionBrokerService {
  private readonly clock: Clock
  private readonly logger: Logger | undefined
  private readonly timeoutMs: number
  private readonly pending = new Map<string, PendingEntry>()
  private readonly settledQuestions = new Map<string, Question>()
  private readonly groups = new Map<string, PendingGroup>()
  private nextId = 1

  constructor(options: QuestionBrokerServiceOptions) {
    this.clock = options.clock
    this.logger = options.logger
    this.timeoutMs = options.timeoutMs ?? DEFAULT_QUESTION_TIMEOUT_MS
  }

  /** Ids of questions waiting for an answer, in ask order. */
  pendingQuestionIds(): string[] {
    return [...this.pending.keys()]
  }

  /** Whether this broker ever asked the id (pending or already settled). */
  knows(questionId: string): boolean {
    return this.pending.has(questionId) || this.settledQuestions.has(questionId)
  }

  /**
   * Asks one question (builtin.md §ask-user): emits `question.asked`, parks
   * until `answer` / deadline / cancellation, and resolves with the outcome.
   * Frames are produced, never published. Grouped asks (R42) join their
   * card's shared deadline instead of arming their own.
   */
  ask(question: AskQuestionSpec, ctx: QuestionAskContext): Promise<QuestionAskResult> {
    const id = `q_${this.nextId}`
    this.nextId += 1
    const events: Event[] = []
    const asked: Question = {
      id,
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      text: question.text,
      choices: [...question.choices],
      cardinality: question.cardinality,
      allowFreeText: question.allowFreeText,
      ...(question.header === undefined ? {} : { header: question.header }),
      ...(question.groupId === undefined
        ? {}
        : { groupId: question.groupId, index: question.index, total: question.total }),
    }
    const deliver = (event: Event): void => {
      events.push(event)
      ctx.emit?.(event)
    }
    deliver({
      seq: ctx.nextSeq(),
      ts: this.nowIso(),
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      type: 'question.asked',
      payload: asked,
    })

    let finish!: (result: QuestionAskResult) => void
    const settled = new Promise<QuestionAskResult>((resolve) => {
      finish = resolve
    })
    let done = false
    // R42: one deadline per card, armed once at its first ask; solo asks keep
    // their own timer (the entry's cleanup only clears it when set).
    let timer: ClockTimer | null = null
    if (asked.groupId === undefined) {
      timer = this.armSoloTimer(id, ctx)
    } else {
      this.joinGroup(asked.groupId, id, ctx)
    }
    const onAbort = (): void => {
      entry.settle({ status: 'cancelled' })
    }
    const entry: PendingEntry = {
      question: asked,
      turnId: ctx.turnId,
      ctx,
      settle: (outcome) => {
        if (done) return null
        done = true
        this.pending.delete(id)
        if (timer !== null) this.clock.clearTimeout(timer)
        this.leaveGroup(id, asked.groupId)
        ctx.signal?.removeEventListener('abort', onAbort)
        if (outcome.status === 'answered') {
          this.rememberSettled(this.withAnswer(asked, outcome.answer))
        } else {
          this.rememberSettled(asked)
        }
        finish({ outcome, events })
        return null
      },
    }
    this.pending.set(id, entry)
    // Only now may the signal fire: `onAbort` settles `entry`, which must exist.
    if (ctx.signal !== undefined) {
      if (ctx.signal.aborted) onAbort()
      else ctx.signal.addEventListener('abort', onAbort, { once: true })
    }
    return settled
  }

  /**
   * Answers a pending question (S-15 R15): validates the answer against the
   * question, settles the waiting `ask`, and returns the `question.answered`
   * frame plus the updated Question resource — the caller appends and
   * publishes the frame (append order = publish order = `seq` order).
   */
  answer(questionId: string, answer: QuestionAnswer): QuestionResolution {
    const checked = QuestionAnswerSchema.safeParse(answer)
    if (!checked.success) {
      throw new QuestionBrokerError('INVALID_ANSWER', `answer of '${questionId}' is malformed: ${checked.error.issues[0]?.message ?? 'schema mismatch'}`)
    }
    const entry = this.pending.get(questionId)
    if (entry !== undefined) {
      this.validateAnswer(entry.question, questionId, checked.data)
      const resolvedQuestion = this.withAnswer(entry.question, checked.data)
      entry.settle({ status: 'answered', answer: checked.data })
      return {
        question: resolvedQuestion,
        events: [this.buildAnswered(entry, questionId, checked.data)],
      }
    }
    const settledQuestion = this.settledQuestions.get(questionId)
    if (settledQuestion !== undefined) {
      throw new QuestionBrokerError('QUESTION_CONFLICT', `question '${questionId}' is already closed`)
    }
    throw new QuestionBrokerError('QUESTION_NOT_FOUND', `no pending question '${questionId}'`)
  }

  /**
   * R42 batch submission (builtin.md §ask-user 〔2026-12-04 补〕): the "user
   * submitted the card" entry point. Every item is validated BEFORE anything
   * settles (all-or-nothing); answered items settle with their
   * `question.answered` frames, items without an answer settle as `skipped`
   * WITH a `{questionId, skipped:true}` close frame, and pending same-group
   * siblings the request does not cover are skipped with their own skipped
   * frames (〔2026-12-04 补 · card C34, S-15 R42 补注 / E44〕 — supersedes the
   * earlier "skipped items take no frames": the UI needs the frame to stop
   * showing "waiting"). Returns one Question per request item (aligned by
   * order) plus the frames in settle order — the caller appends and
   * publishes them.
   */
  answerBatch(items: readonly QuestionBatchAnswerItem[]): QuestionBatchResolution {
    const planned: { entry: PendingEntry; answer: QuestionAnswer | null }[] = []
    for (const item of items) {
      const entry = this.pending.get(item.questionId)
      if (entry === undefined) {
        if (this.settledQuestions.has(item.questionId)) {
          throw new QuestionBrokerError('QUESTION_CONFLICT', `question '${item.questionId}' is already closed`)
        }
        throw new QuestionBrokerError('QUESTION_NOT_FOUND', `no pending question '${item.questionId}'`)
      }
      if (item.answer === undefined) {
        planned.push({ entry, answer: null })
        continue
      }
      const checked = QuestionAnswerSchema.safeParse(item.answer)
      if (!checked.success) {
        throw new QuestionBrokerError('INVALID_ANSWER', `answer of '${item.questionId}' is malformed: ${checked.error.issues[0]?.message ?? 'schema mismatch'}`)
      }
      this.validateAnswer(entry.question, item.questionId, checked.data)
      planned.push({ entry, answer: checked.data })
    }

    const questions: Question[] = []
    const events: Event[] = []
    // The cards the submission covers, captured before settling removes the
    // entries from the pending table.
    const groupIds = new Set<string>()
    for (const { entry } of planned) {
      if (entry.question.groupId !== undefined) groupIds.add(entry.question.groupId)
    }
    for (const { entry, answer } of planned) {
      const questionId = entry.question.id
      if (answer !== null) {
        questions.push(this.withAnswer(entry.question, answer))
        events.push(this.buildAnswered(entry, questionId, answer))
        entry.settle({ status: 'answered', answer })
      } else {
        questions.push(entry.question)
        events.push(this.buildSkipped(entry, questionId))
        entry.settle({ status: 'skipped' })
      }
    }
    events.push(...this.skipUncoveredSiblings(groupIds, new Set(planned.map(({ entry }) => entry.question.id))))
    return { questions, events }
  }

  /**
   * Settles every pending question of a cancelled turn as `cancelled` and
   * clears them (no question frame — R37〔2026-12-03 补〕: the closure rides
   * `turn.cancelled`, whose fold clears `pendingQuestion`).
   */
  cancelTurn(turnId: string): void {
    for (const entry of [...this.pending.values()]) {
      if (entry.turnId !== turnId) continue
      entry.settle({ status: 'cancelled' })
    }
  }

  // --- internals ---------------------------------------------------------------

  private armSoloTimer(id: string, ctx: QuestionAskContext): ClockTimer {
    return this.clock.setTimeout(() => {
      this.logger?.warn('question timed out unanswered', { questionId: id, sessionId: ctx.sessionId })
      this.pending.get(id)?.settle({ status: 'timeout' })
    }, this.timeoutMs)
  }

  /** R42: join the card's group table, arming its single deadline once. */
  private joinGroup(groupId: string, id: string, ctx: QuestionAskContext): void {
    let group = this.groups.get(groupId)
    if (group === undefined) {
      group = { members: new Set(), timer: null }
      this.groups.set(groupId, group)
    }
    group.members.add(id)
    if (group.timer === null) {
      group.timer = this.clock.setTimeout(() => {
        this.logger?.warn('question group timed out unanswered', { groupId, sessionId: ctx.sessionId })
        this.settleGroupTimeout(groupId)
      }, this.timeoutMs)
    }
  }

  /** R42: the card's deadline elapsed — every still-pending member times out. */
  private settleGroupTimeout(groupId: string): void {
    const group = this.groups.get(groupId)
    if (group === undefined) return
    for (const memberId of [...group.members]) {
      this.pending.get(memberId)?.settle({ status: 'timeout' })
    }
  }

  /** R42: drop a settled member; the last one clears the card's deadline. */
  private leaveGroup(id: string, groupId: string | undefined): void {
    if (groupId === undefined) return
    const group = this.groups.get(groupId)
    if (group === undefined) return
    group.members.delete(id)
    if (group.members.size > 0) return
    if (group.timer !== null) this.clock.clearTimeout(group.timer)
    this.groups.delete(groupId)
  }

  /**
   * R42: a submission covers the card — skip the members it did not mention.
   * C34: each skipped sibling also produces its `{questionId, skipped:true}`
   * close frame (returned so the caller appends and publishes it).
   */
  private skipUncoveredSiblings(groupIds: ReadonlySet<string>, coveredIds: ReadonlySet<string>): Event[] {
    const events: Event[] = []
    for (const groupId of groupIds) {
      const group = this.groups.get(groupId)
      if (group === undefined) continue
      for (const memberId of [...group.members]) {
        if (coveredIds.has(memberId)) continue
        const entry = this.pending.get(memberId)
        if (entry === undefined) continue
        events.push(this.buildSkipped(entry, memberId))
        entry.settle({ status: 'skipped' })
      }
    }
    return events
  }

  private validateAnswer(question: Question, questionId: string, answer: QuestionAnswer): void {
    const fail = (message: string): never => {
      throw new QuestionBrokerError('INVALID_ANSWER', `answer of '${questionId}' is invalid: ${message}`)
    }
    const knownIds = new Set(question.choices.map((choice) => choice.id))
    if (!answer.choiceIds.every((id) => knownIds.has(id))) fail('choiceIds must be a subset of the question choices')
    if (question.cardinality === 'single' && answer.choiceIds.length > 1) {
      fail('a single-choice question takes at most one choiceId')
    }
    const hasText = answer.text !== undefined && answer.text.length > 0
    if (!question.allowFreeText && answer.text !== undefined) fail('this question does not allow free text')
    if (answer.choiceIds.length === 0 && !hasText) fail('choiceIds and text cannot both be empty')
  }

  private withAnswer(question: Question, answer: QuestionAnswer): Question {
    return { ...question, answer, answeredAt: this.nowIso() }
  }

  private buildAnswered(entry: PendingEntry, questionId: string, answer: QuestionAnswer): Event {
    return {
      seq: entry.ctx.nextSeq(),
      ts: this.nowIso(),
      sessionId: entry.question.sessionId,
      turnId: entry.question.turnId,
      type: 'question.answered',
      payload: { questionId, answer },
    }
  }

  /** C34 close frame of a skipped member: no answer, only the skip fact. */
  private buildSkipped(entry: PendingEntry, questionId: string): Event {
    return {
      seq: entry.ctx.nextSeq(),
      ts: this.nowIso(),
      sessionId: entry.question.sessionId,
      turnId: entry.question.turnId,
      type: 'question.answered',
      payload: { questionId, skipped: true },
    }
  }

  private rememberSettled(question: Question): void {
    this.settledQuestions.delete(question.id)
    this.settledQuestions.set(question.id, question)
    if (this.settledQuestions.size <= QUESTION_SETTLED_MEMORY) return
    const oldest = this.settledQuestions.keys().next()
    if (oldest.done !== true) this.settledQuestions.delete(oldest.value)
  }

  private nowIso(): string {
    return new Date(this.clock.now()).toISOString()
  }
}
