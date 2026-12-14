import { describe, expect, it } from 'vitest'

import { FakeClock, FakeStorePort } from '@infinia/v2-protocol'

import { NotificationError, NotificationService, type ProducerLevel } from './service.js'

/** S-14 examples E10–E15: list order/filter/pagination, read marking, create. */

function world(): { service: NotificationService; store: FakeStorePort; clock: FakeClock } {
  const store = new FakeStorePort()
  const clock = new FakeClock(1000)
  return { service: new NotificationService({ store, clock }), store, clock }
}

async function threeItems(service: NotificationService, clock: FakeClock): Promise<void> {
  for (const title of ['first', 'second', 'third']) {
    await service.create({ level: 'info', title })
    clock.advance(1)
  }
}

describe('NotificationService.list', () => {
  it('E10: returns newest first with opaque keyset pagination', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    const first = await service.list({ limit: 2 })
    expect(first.items.map((item) => item.title)).toEqual(['third', 'second'])
    expect(first.items[0]?.id).toBe('n_3')
    expect(typeof first.nextCursor).toBe('string')
    const second = await service.list({ limit: 2, cursor: first.nextCursor ?? '' })
    expect(second.items.map((item) => item.title)).toEqual(['first'])
    expect(second.nextCursor).toBeNull()
  })

  it('E11: unread=true keeps only rows without readAt', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    await service.markRead({ ids: ['n_2'] })
    const unread = await service.list({ unread: true })
    expect(unread.items.map((item) => item.id)).toEqual(['n_3', 'n_1'])
    expect((await service.list({ unread: false })).items).toHaveLength(3)
    expect((await service.list()).items).toHaveLength(3)
  })

  it('R9: limit defaults to 50 and clamps outside 1-200', async () => {
    const { service, clock } = world()
    for (let i = 0; i < 3; i += 1) {
      await service.create({ level: 'info', title: `m${i}` })
      clock.advance(1)
    }
    expect((await service.list({ limit: 0 })).items).toHaveLength(1)
    expect((await service.list({ limit: 999 })).items).toHaveLength(3)
    expect((await service.list({ limit: Number.NaN })).items).toHaveLength(3)
  })

  it('R8: a stale or unknown cursor restarts from the top', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    const page = await service.list({ cursor: 'notifications/item/does-not-exist' })
    expect(page.items).toHaveLength(3)
    expect(page.nextCursor).toBeNull()
  })
})

describe('NotificationService.markRead', () => {
  it('E12: marks one, stays idempotent, ignores unknown ids', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    await service.markRead({ ids: ['n_1'] })
    const firstStamp = (await service.list()).items.find((item) => item.id === 'n_1')?.readAt
    expect(firstStamp).toBeDefined()
    expect((await service.list({ unread: true })).items).toHaveLength(2)
    clock.advance(5)
    await service.markRead({ ids: ['n_1', 'n_2', 'n_missing'] })
    const items = await service.list()
    const n1 = items.items.find((item) => item.id === 'n_1')
    const n2 = items.items.find((item) => item.id === 'n_2')
    const n3 = items.items.find((item) => item.id === 'n_3')
    expect(n1?.readAt).toBe(firstStamp)
    expect(n2?.readAt).toBeDefined()
    expect(n3?.readAt).toBeUndefined()
    expect(await service.unreadCount()).toBe(1)
  })

  it('E13: omitting ids marks everything with one shared timestamp', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    await service.markRead({})
    const items = await service.list()
    expect(items.items.every((item) => item.readAt === items.items[0]?.readAt)).toBe(true)
    expect((await service.list({ unread: true })).items).toHaveLength(0)
  })

  it('R10: an empty ids array changes nothing', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    await service.markRead({ ids: [] })
    expect(await service.unreadCount()).toBe(3)
  })
})

describe('NotificationService.create', () => {
  it('E14: returns the resource and the notification.created frame', async () => {
    const { service, clock } = world()
    clock.advance(1234)
    const { notification, event } = await service.create({
      level: 'success',
      title: 'Export finished',
      body: 'report.md',
    })
    expect(notification).toEqual({
      id: 'n_1',
      level: 'success',
      title: 'Export finished',
      body: 'report.md',
      createdAt: new Date(1000 + 1234).toISOString(),
    })
    expect(event).toEqual({
      seq: 1,
      ts: notification.createdAt,
      sessionId: '',
      turnId: null,
      type: 'notification.created',
      payload: { notificationId: 'n_1', level: 'success', title: 'Export finished', body: 'report.md' },
    })
  })

  it('E14b: omits the optional body key and keeps a monotonic frame seq', async () => {
    const { service } = world()
    const first = await service.create({ level: 'info', title: 'one' })
    const second = await service.create({ level: 'warning', title: 'two' })
    expect('body' in first.event.payload).toBe(false)
    expect(first.notification.readAt).toBeUndefined()
    expect(second.event.seq).toBe(2)
    expect(second.event.payload).toEqual({ notificationId: 'n_2', level: 'warning', title: 'two' })
  })

  it('R15: producers cannot create question notifications', async () => {
    const { service } = world()
    await expect(service.create({ level: 'question' as unknown as ProducerLevel, title: 'ask' })).rejects.toMatchObject({
      name: 'NotificationError',
      code: 'INVALID_BODY',
      path: 'level',
    })
  })

  it('validates title and body for producers', async () => {
    const { service } = world()
    await expect(service.create({ level: 'info', title: '' })).rejects.toBeInstanceOf(NotificationError)
    await expect(
      service.create({ level: 'info', title: 'x', body: 5 as unknown as string }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'body' })
  })

  it('accepts a kind (approval | runFailed | info) and writes it into the resource and the frame〔2026-12-03 收尾卡〕', async () => {
    const { service } = world()
    const approval = await service.create({ level: 'warning', kind: 'approval', title: 'Approval required' })
    expect(approval.notification.kind).toBe('approval')
    expect(approval.event.payload).toEqual({
      notificationId: 'n_1',
      level: 'warning',
      kind: 'approval',
      title: 'Approval required',
    })
    const failed = await service.create({ level: 'error', kind: 'runFailed', title: 'Run failed' })
    expect(failed.notification.kind).toBe('runFailed')
    const info = await service.create({ level: 'info', kind: 'info', title: 'note' })
    expect(info.notification.kind).toBe('info')
  })

  it('omits the kind key when the producer passes none (legacy shape)', async () => {
    const { service } = world()
    const result = await service.create({ level: 'info', title: 'legacy' })
    expect('kind' in result.notification).toBe(false)
    expect('kind' in result.event.payload).toBe(false)
  })

  it('rejects an unknown kind for producers', async () => {
    const { service } = world()
    await expect(
      service.create({ level: 'info', kind: 'urgent' as unknown as 'info', title: 'x' }),
    ).rejects.toMatchObject({ code: 'INVALID_BODY', path: 'kind' })
  })
})

describe('NotificationService.unreadCount', () => {
  it('R11: counts rows without readAt', async () => {
    const { service, clock } = world()
    await threeItems(service, clock)
    expect(await service.unreadCount()).toBe(3)
    await service.markRead({ ids: ['n_1', 'n_3'] })
    expect(await service.unreadCount()).toBe(1)
  })
})
