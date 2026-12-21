import { describe, expect, it } from 'vitest'

import { prepareSingle, structuredOf, textAt, harness, seedAccount, type SeedFn } from './email-send-test-support.js'
import { MailStore, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY } from './email-store.js'

/**
 * The `records_query` tool and the R24 security lines (specs/mail 接口, R24):
 * the send audit answers tasks and per-message results — metadata and
 * recipients only, never bodies — with the status/confirmation/query filters
 * and the limit/offset page. Neither an answer nor an error ever carries the
 * account password.
 */

const seededWithHistory: SeedFn = async (store, fs, secrets) => {
  await seedAccount(store, fs, secrets)
  const mailStore = new MailStore(store)
  await mailStore.write(MAIL_SENT_LOG_KEY, [
    {
      id: 1,
      confirmationId: 'id-1',
      accountEmail: 'sender@x.com',
      recipients: { to: ['alice@x.com'], cc: [], bcc: [] },
      subject: 'Hello',
      attachments: [],
      status: 'SUCCESS',
      errorMessage: null,
      sentAt: 1000,
    },
    {
      id: 2,
      confirmationId: 'id-2',
      accountEmail: 'other@y.com',
      recipients: { to: ['bob@x.com'], cc: [], bcc: [] },
      subject: 'Invoice',
      attachments: [],
      status: 'FAILED',
      errorMessage: 'login failed',
      sentAt: 2000,
    },
  ])
  await mailStore.write(MAIL_SENDS_KEY, [
    {
      confirmationId: 'id-1',
      accountId: 1,
      mode: 'single',
      status: 'COMPLETED',
      expiresAt: 99_000,
      updatedAt: 5000,
      sentCount: 1,
      totalCount: 1,
      messages: [],
      finishedAt: 5000,
    },
    {
      confirmationId: 'id-2',
      accountId: 1,
      mode: 'batch',
      status: 'REJECTED',
      expiresAt: 99_000,
      updatedAt: 4000,
      sentCount: 0,
      totalCount: 3,
      messages: [],
      finishedAt: 4000,
    },
  ])
}

describe('records_query (R24, 接口)', () => {
  it('lists tasks and messages with metadata only', async () => {
    const h = await harness({ seed: seededWithHistory })
    const answer = structuredOf(await h.call('records_query', {}))
    expect(answer['tasks']).toEqual([
      {
        confirmationId: 'id-1',
        accountId: 1,
        mode: 'single',
        status: 'COMPLETED',
        sentCount: 1,
        totalCount: 1,
        updatedAt: new Date(5000).toISOString(),
        expiresAt: new Date(99_000).toISOString(),
      },
      {
        confirmationId: 'id-2',
        accountId: 1,
        mode: 'batch',
        status: 'REJECTED',
        sentCount: 0,
        totalCount: 3,
        updatedAt: new Date(4000).toISOString(),
        expiresAt: new Date(99_000).toISOString(),
      },
    ])
    expect(answer['messages']).toEqual([
      {
        id: 2,
        confirmationId: 'id-2',
        accountEmail: 'other@y.com',
        subject: 'Invoice',
        status: 'FAILED',
        recipients: { to: ['bob@x.com'], cc: [], bcc: [] },
        attachments: [],
        errorMessage: 'login failed',
        sentAt: new Date(2000).toISOString(),
      },
      {
        id: 1,
        confirmationId: 'id-1',
        accountEmail: 'sender@x.com',
        subject: 'Hello',
        status: 'SUCCESS',
        recipients: { to: ['alice@x.com'], cc: [], bcc: [] },
        attachments: [],
        errorMessage: null,
        sentAt: new Date(1000).toISOString(),
      },
    ])
    await h.client.close()
  })

  it('filters by status, confirmation and query substring, and pages', async () => {
    const h = await harness({ seed: seededWithHistory })
    expect(structuredOf(await h.call('records_query', { taskStatus: 'REJECTED' }))['tasks']).toHaveLength(1)
    expect(
      (structuredOf(await h.call('records_query', { taskStatus: 'COMPLETED' }))['tasks'] as Array<Record<string, unknown>>)[0],
    ).toMatchObject({ confirmationId: 'id-1' })
    expect(structuredOf(await h.call('records_query', { messageStatus: 'FAILED' }))['messages']).toHaveLength(1)
    expect(structuredOf(await h.call('records_query', { query: 'alice' }))['messages']).toHaveLength(1)
    // A task matches the query through its messages' recipients.
    expect(structuredOf(await h.call('records_query', { query: 'alice' }))['tasks']).toHaveLength(1)
    expect(structuredOf(await h.call('records_query', { query: 'nomatch' }))['messages']).toHaveLength(0)
    expect(structuredOf(await h.call('records_query', { confirmationId: 'id-2' }))['messages']).toHaveLength(1)
    expect(structuredOf(await h.call('records_query', { limit: 1, offset: 1 }))['tasks']).toHaveLength(1)
    await h.client.close()
  })

  it('rejects an out-of-bounds page (接口: limit 1–100, offset >= 0)', async () => {
    const h = await harness({ seed: seededWithHistory })
    expect(textAt(await h.call('records_query', { limit: 0 }))).toContain('INVALID_ARGUMENTS')
    expect(textAt(await h.call('records_query', { limit: 101 }))).toContain('INVALID_ARGUMENTS')
    expect(textAt(await h.call('records_query', { offset: -1 }))).toContain('INVALID_ARGUMENTS')
    expect(textAt(await h.call('records_query', { unknown: true }))).toContain('INVALID_ARGUMENTS')
    await h.client.close()
  })

  it('never answers bodies or the password (R24, R2)', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h, { text: 'SecretBodyText', html: '<b>SecretHtmlText</b>' })
    const status = await h.call('send_status', { confirmationId })
    const records = await h.call('records_query', { confirmationId })
    const confirmed = await h.call('send_confirm', { confirmationId })
    for (const result of [status, records, confirmed]) {
      expect(textAt(result)).not.toContain('SecretBodyText')
      expect(textAt(result)).not.toContain('SecretHtmlText')
      expect(textAt(result)).not.toContain('hunter2')
    }
    await h.client.close()
  })
})
