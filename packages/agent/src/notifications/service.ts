import { z } from 'zod'

import {
  JsonValueSchema,
  NotificationKindSchema,
  NotificationLevelSchema,
  NotificationSchema,
  type Clock,
  type Event,
  type Notification,
  type NotificationKind,
  type NotificationLevel,
  type NotificationPolicy,
  type StorePort,
} from '@infinia/v2-protocol'

/**
 * Notification store (spec S-14 rules R8–R16): list, read-marking and the
 * single `create()` entry point shared by every automatic producer. Items are
 * one `StorePort` key each (`notifications/item/<zero-padded seq>`), so the
 * key order is the creation order and the cursor is a plain storage key.
 * `create()` also produces the `notification.created` frame for the caller to
 * publish — global events carry `sessionId: ''`, `turnId: null` (F1.6
 * convention) and a service-local monotonic `seq`.
 */

/** Key holding the item sequence counter (S-14 R16). */
export const NOTIFICATION_SEQ_KEY = 'notifications/seq'
/** Prefix of per-item keys, oldest-first under `StorePort.list`. */
export const NOTIFICATION_ITEM_PREFIX = 'notifications/item/'
/** `n_`-prefixed public ids; the zero-padded part stays internal. */
export const NOTIFICATION_ID_PREFIX = 'n_'
export const DEFAULT_NOTIFICATION_LIMIT = 50
export const MAX_NOTIFICATION_LIMIT = 200

/** Zero-padding width of the per-item key so lexicographic order equals time order. */
const ITEM_KEY_WIDTH = 10

/** Error code raised for producer-side input validation (S-15 error table). */
export type NotificationErrorCode = 'INVALID_BODY'

/** Error with a stable machine-readable `code` and offending `path`. */
export class NotificationError extends Error {
  readonly code: NotificationErrorCode
  readonly path: string | undefined

  constructor(code: NotificationErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'NotificationError'
    this.code = code
    this.path = path
  }
}

/** Levels automatic producers may use; `question` is protocol-reserved (R15). */
export const ProducerLevels = ['info', 'success', 'warning', 'error'] as const

/**
 * The notifications page's centre gate (specs/settings R40, card 灰色设置
 * 〔2026-12-13 补〕): `centerSystem:false` drops the approval and run-failure
 * reminders before anything is created or published, `centerUsage:false` the
 * usage reminder. Informational kinds always record. The automatic producers
 * consult this so a dropped notification leaves NO store row and NO frame.
 */
export function isCenterGated(kind: NotificationKind, policy: NotificationPolicy): boolean {
  if (kind === 'approval' || kind === 'runFailed') return !policy.centerSystem
  if (kind === 'usage') return !policy.centerUsage
  return false
}
export type ProducerLevel = (typeof ProducerLevels)[number]

/** Input of `create()` — the producer interface (R13). */
export interface NotificationCreateInput {
  level: ProducerLevel
  /**
   * The producing domain (〔2026-12-03 收尾卡〕: S-14 R13's two automatic
   * producers plus `info`); optional — rows created before the field
   * existed omit it and consumers fall back to the title classification.
   */
  kind?: NotificationKind
  /** English data title (user-facing text stays in the frontend i18n). */
  title: string
  body?: string
}

/** `create()` output: the stored resource plus the frame to publish (R12). */
export interface NotificationCreateResult {
  notification: Notification
  event: Event
}

export interface NotificationListQuery {
  /** `true` = only rows without `readAt` (R9); omitted/false = all. */
  unread?: boolean | undefined
  /** Opaque cursor from a previous page's `nextCursor`. */
  cursor?: string | undefined
  /** Page size; default 50, clamped to 1–200 (S-15 R5). */
  limit?: number | undefined
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_NOTIFICATION_LIMIT
  return Math.min(MAX_NOTIFICATION_LIMIT, Math.max(1, Math.floor(limit)))
}

function itemKey(seq: number): string {
  return `${NOTIFICATION_ITEM_PREFIX}${String(seq).padStart(ITEM_KEY_WIDTH, '0')}`
}

export class NotificationService {
  private readonly store: StorePort
  private readonly clock: Clock
  /** Service-local frame counter for global `notification.created` events. */
  private eventSeq = 0

  constructor(options: { store: StorePort; clock: Clock }) {
    this.store = options.store
    this.clock = options.clock
  }

  /**
   * Newest-first page (R8/R9). The cursor is the storage key of the first
   * item of the next page; `null` ends the list. Unknown or stale cursors
   * restart from the top.
   */
  async list(query: NotificationListQuery = {}): Promise<{ items: Notification[]; nextCursor: string | null }> {
    const limit = clampLimit(query.limit)
    const keys = (await this.store.list(NOTIFICATION_ITEM_PREFIX)).reverse()
    let start = 0
    if (query.cursor !== undefined && query.cursor !== '') {
      const index = keys.indexOf(query.cursor)
      if (index !== -1) start = index
    }
    const items: Notification[] = []
    let nextCursor: string | null = null
    for (let i = start; i < keys.length; i += 1) {
      const key = keys[i]
      if (key === undefined) continue
      const parsed = await this.readItem(key)
      if (parsed === null) continue
      if (query.unread === true && parsed.readAt !== undefined) continue
      if (items.length >= limit) {
        nextCursor = key
        break
      }
      items.push(parsed)
    }
    return { items, nextCursor }
  }

  /** Rows without `readAt` (R11); no dedicated HTTP route this version. */
  async unreadCount(): Promise<number> {
    let count = 0
    for (const key of await this.store.list(NOTIFICATION_ITEM_PREFIX)) {
      const parsed = await this.readItem(key)
      if (parsed !== null && parsed.readAt === undefined) count += 1
    }
    return count
  }

  /**
   * Marks rows read (R10): omitted `ids` = everything, unknown ids are
   * ignored, already-read rows keep their first stamp, and every row touched
   * by one call shares the same timestamp. Read is one-way — there is no
   * unread-marking.
   */
  async markRead(body: { ids?: string[] | undefined }): Promise<void> {
    const readAt = new Date(this.clock.now()).toISOString()
    const wanted = body.ids === undefined ? null : new Set(body.ids)
    for (const key of await this.store.list(NOTIFICATION_ITEM_PREFIX)) {
      const parsed = await this.readItem(key)
      if (parsed === null) continue
      if (wanted !== null && !wanted.has(parsed.id)) continue
      if (parsed.readAt !== undefined) continue
      await this.store.set(key, JsonValueSchema.parse({ ...parsed, readAt }))
    }
  }

  /**
   * Producer entry point (R12/R13): validates the input, persists the row and
   * returns it together with the `notification.created` frame the caller
   * publishes. The core never publishes by itself.
   */
  async create(input: NotificationCreateInput): Promise<NotificationCreateResult> {
    const level = NotificationLevelSchema.safeParse(input.level)
    if (!level.success || level.data === 'question') {
      throw new NotificationError('INVALID_BODY', 'notification level must be info, success, warning or error', 'level')
    }
    if (typeof input.title !== 'string' || input.title === '') {
      throw new NotificationError('INVALID_BODY', 'notification title must be a non-empty string', 'title')
    }
    if (input.body !== undefined && typeof input.body !== 'string') {
      throw new NotificationError('INVALID_BODY', 'notification body must be a string when present', 'body')
    }
    let kind: NotificationKind | undefined
    if (input.kind !== undefined) {
      const parsedKind = NotificationKindSchema.safeParse(input.kind)
      if (!parsedKind.success) {
        throw new NotificationError('INVALID_BODY', 'notification kind must be approval, runFailed, info or usage when present', 'kind')
      }
      kind = parsedKind.data
    }
    const seq = await this.nextItemSeq()
    const notification: Notification = {
      id: `${NOTIFICATION_ID_PREFIX}${seq}`,
      level: level.data,
      title: input.title,
      createdAt: new Date(this.clock.now()).toISOString(),
    }
    if (kind !== undefined) notification.kind = kind
    if (input.body !== undefined) notification.body = input.body
    await this.store.set(itemKey(seq), JsonValueSchema.parse(notification))
    return { notification, event: this.createdEvent(notification) }
  }

  // --- storage helpers ------------------------------------------------------

  private async readItem(key: string): Promise<Notification | null> {
    const raw = await this.store.get(key)
    if (raw === null) return null
    const parsed = NotificationSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  private async nextItemSeq(): Promise<number> {
    const raw = await this.store.get(NOTIFICATION_SEQ_KEY)
    const seq = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 ? raw + 1 : 1
    await this.store.set(NOTIFICATION_SEQ_KEY, seq)
    return seq
  }

  /** Global frame: no session (F1.6 convention), service-local monotonic seq. */
  private createdEvent(notification: Notification): Event {
    this.eventSeq += 1
    const payload: { notificationId: string; level: string; kind?: NotificationKind; title: string; body?: string } = {
      notificationId: notification.id,
      level: notification.level,
      title: notification.title,
    }
    if (notification.kind !== undefined) payload.kind = notification.kind
    if (notification.body !== undefined) payload.body = notification.body
    return {
      seq: this.eventSeq,
      ts: notification.createdAt,
      sessionId: '',
      turnId: null,
      type: 'notification.created',
      payload,
    }
  }
}
