import { describe, expect, it } from 'vitest'

import {
  HealthSchema,
  LogEntrySchema,
  MarkNotificationsReadBodySchema,
  NotificationSchema,
  SetupStatusSchema,
  UpdateStatusSchema,
} from './index.js'

// Resource field tables for Notification / LogEntry / UpdateStatus and the
// startup domain (E1 health, GET /setup/status).

describe('HealthSchema and SetupStatusSchema', () => {
  it('accepts the E1 health body and a setup status', () => {
    expect(HealthSchema.safeParse({ status: 'ok', version: '2.0.0' }).success).toBe(true)
    expect(SetupStatusSchema.safeParse({ needsSetup: true }).success).toBe(true)
  })

  it('rejects a health body whose status is not "ok"', () => {
    expect(HealthSchema.safeParse({ status: 'degraded', version: '2.0.0' }).success).toBe(false)
    expect(SetupStatusSchema.safeParse({}).success).toBe(false)
  })
})

describe('NotificationSchema', () => {
  it('accepts a question notification with the question text as title', () => {
    expect(
      NotificationSchema.safeParse({
        id: 'q_1',
        level: 'question',
        title: '选一个方案',
        createdAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(true)
    expect(
      NotificationSchema.safeParse({
        id: 'n_2',
        level: 'success',
        title: '已回滚',
        body: '2 个文件',
        createdAt: '2026-12-01T08:00:00Z',
        readAt: '2026-12-01T08:01:00Z',
      }).success,
    ).toBe(true)
  })

  it('rejects unknown levels', () => {
    expect(
      NotificationSchema.safeParse({ id: 'n_3', level: 'urgent', title: 'x', createdAt: '2026-12-01T08:00:00Z' })
        .success,
    ).toBe(false)
  })

  it('accepts an optional kind (approval | runFailed | info)〔2026-12-03 收尾卡〕', () => {
    expect(
      NotificationSchema.safeParse({
        id: 'n_4',
        level: 'warning',
        kind: 'approval',
        title: 'Approval required',
        createdAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(true)
    expect(
      NotificationSchema.safeParse({
        id: 'n_5',
        level: 'error',
        kind: 'runFailed',
        title: 'Run failed',
        createdAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(true)
    // Legacy rows without the field stay valid (additive-optional).
    expect(
      NotificationSchema.safeParse({ id: 'n_6', level: 'info', title: 'x', createdAt: '2026-12-01T08:00:00Z' })
        .success,
    ).toBe(true)
  })

  it('rejects an unknown kind and a kind of the wrong type', () => {
    expect(
      NotificationSchema.safeParse({
        id: 'n_7',
        level: 'info',
        kind: 'marketing',
        title: 'x',
        createdAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(false)
    expect(
      NotificationSchema.safeParse({
        id: 'n_8',
        level: 'info',
        kind: 7,
        title: 'x',
        createdAt: '2026-12-01T08:00:00Z',
      }).success,
    ).toBe(false)
  })
})

describe('MarkNotificationsReadBodySchema', () => {
  it('accepts explicit ids and the read-all omission (R26)', () => {
    expect(MarkNotificationsReadBodySchema.safeParse({ ids: ['n_1', 'n_2'] }).success).toBe(true)
    expect(MarkNotificationsReadBodySchema.safeParse({}).success).toBe(true)
    expect(MarkNotificationsReadBodySchema.safeParse({ ids: 'n_1' }).success).toBe(false)
  })
})

describe('LogEntrySchema', () => {
  it('accepts a log row and rejects unknown levels', () => {
    expect(
      LogEntrySchema.safeParse({
        ts: '2026-12-01T08:00:00Z',
        level: 'warn',
        scope: 'workspace',
        message: 'revert skipped locked file',
      }).success,
    ).toBe(true)
    expect(
      LogEntrySchema.safeParse({ ts: '2026-12-01T08:00:00Z', level: 'fatal', scope: 'x', message: 'y' })
        .success,
    ).toBe(false)
  })
})

describe('UpdateStatusSchema', () => {
  it('accepts downloading with progress and idle without', () => {
    expect(
      UpdateStatusSchema.safeParse({
        currentVersion: '2.0.0',
        latestVersion: '2.1.0',
        status: 'downloading',
        progress: 40,
      }).success,
    ).toBe(true)
    expect(
      UpdateStatusSchema.safeParse({ currentVersion: '2.0.0', status: 'idle' }).success,
    ).toBe(true)
  })

  it('rejects progress outside 0–100 and unknown states', () => {
    expect(
      UpdateStatusSchema.safeParse({ currentVersion: '2.0.0', status: 'downloading', progress: 101 })
        .success,
    ).toBe(false)
    expect(
      UpdateStatusSchema.safeParse({ currentVersion: '2.0.0', status: 'installing' }).success,
    ).toBe(false)
  })
})
