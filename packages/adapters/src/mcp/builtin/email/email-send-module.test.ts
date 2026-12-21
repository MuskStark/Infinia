import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { FakeClock } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  prepareSingle,
  structuredOf,
  storedLogs,
  storedSends,
  textAt,
  harness,
  seedAccount,
  seedMembers,
  settle,
  type SeedFn,
} from './email-send-test-support.js'
import { MAIL_CONTACTS_KEY, MAIL_SENDS_KEY, MAIL_TAGS_KEY } from './email-store.js'

/**
 * The send tools through the composed server (specs/mail E1–E7, E18, E20):
 * prepare never sends and stages a PENDING confirmation, confirm claims
 * exactly once and delivers, reject/expiry send nothing, header injection
 * and missing attachments refuse before anything persists, partial failure
 * counts per primary recipient from the log, the 15 s window answers SENDING
 * while delivery continues, the stale sweep reclaims dead SENDING rows at
 * host start, and send_confirm carries its destructive hint.
 */

describe('send_prepare answers a confirmation and sends nothing (E1)', () => {
  it('stages PENDING, answers confirmationRequired and leaves SMTP untouched', async () => {
    const h = await harness({ seed: seedAccount })
    const result = await h.call('send_prepare', {
      mode: 'single',
      accountId: 1,
      subject: 'Hello',
      text: 'Body',
      to: ['A@x.com', 'a@x.com', 'b@x.com'],
    })
    expect(result['isError']).toBeUndefined()
    const answer = structuredOf(result)
    expect(answer['confirmationRequired']).toBe(true)
    expect(answer['messageCount']).toBe(1)
    expect(typeof answer['confirmationId']).toBe('string')
    expect(new Date(String(answer['expiresAt'])).getTime()).toBeGreaterThan(0)
    const summary = answer['summary'] as Array<{ group: string | null; label: string; value: string }>
    expect(summary.slice(0, 3)).toEqual([
      { group: null, label: 'account', value: '1' },
      { group: null, label: 'mode', value: 'single' },
      { group: null, label: 'messages', value: '1' },
    ])
    expect(summary.some((row) => row.label === 'to' && row.value === 'A@x.com, b@x.com')).toBe(true)
    expect(textAt(result)).not.toContain('Body')
    expect(h.mail.sent).toHaveLength(0)
    const sends = await storedSends(h.store)
    expect(sends).toHaveLength(1)
    expect(sends[0]).toMatchObject({ status: 'PENDING', sentCount: 0, totalCount: 1, finishedAt: null })
    await h.client.close()
  })

  it('send_confirm then delivers exactly one message and reports COMPLETED', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h)
    const answer = structuredOf(await h.call('send_confirm', { confirmationId }))
    expect(answer).toMatchObject({ confirmationId, status: 'COMPLETED', sentCount: 1, totalCount: 1 })
    expect(h.mail.sent).toHaveLength(1)
    expect(h.mail.sent[0]?.config).toMatchObject({ host: 'smtp.x.com', port: 465, auth: { user: 'sender@x.com' } })
    expect(h.mail.sent[0]?.message.to).toEqual(['a@x.com'])
    const logs = await storedLogs(h.store)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ status: 'SUCCESS', errorMessage: null, confirmationId })
    const sends = await storedSends(h.store)
    expect(sends[0]).toMatchObject({ status: 'COMPLETED', sentCount: 1 })
    expect(sends[0]?.['finishedAt']).not.toBeNull()
    await h.client.close()
  })

  it('a replayed confirm sends nothing and re-reports the terminal state (E1)', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h)
    await h.call('send_confirm', { confirmationId })
    const replay = structuredOf(await h.call('send_confirm', { confirmationId }))
    expect(replay['status']).toBe('COMPLETED')
    expect(h.mail.sent).toHaveLength(1)
    await h.client.close()
  })
})

describe('concurrent confirms send once (E2)', () => {
  it('claims SENDING exactly once; neither answer is PENDING', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h)
    const [first, second] = await Promise.all([
      h.call('send_confirm', { confirmationId }),
      h.call('send_confirm', { confirmationId }),
    ])
    expect(h.mail.sent).toHaveLength(1)
    for (const answer of [structuredOf(first), structuredOf(second)]) {
      expect(answer['status']).not.toBe('PENDING')
      expect(['SENDING', 'COMPLETED']).toContain(answer['status'])
    }
    await h.client.close()
  })
})

describe('reject and expiry never send (E3)', () => {
  it('reject flips PENDING to REJECTED and a later confirm only reports it', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h)
    const rejected = structuredOf(await h.call('send_reject', { confirmationId }))
    expect(rejected).toMatchObject({ status: 'REJECTED', sentCount: 0, totalCount: 1 })
    const confirmed = structuredOf(await h.call('send_confirm', { confirmationId }))
    expect(confirmed['status']).toBe('REJECTED')
    expect(h.mail.sent).toHaveLength(0)
    expect(await storedLogs(h.store)).toEqual([])
    await h.client.close()
  })

  it('a confirmation past its 30 minutes expires lazily and confirm refuses (E3)', async () => {
    const h = await harness({ seed: seedAccount })
    const confirmationId = await prepareSingle(h)
    h.clock.advance(30 * 60 * 1000 + 1)
    expect(structuredOf(await h.call('send_status', { confirmationId }))['status']).toBe('EXPIRED')
    const second = await prepareSingle(h)
    h.clock.advance(30 * 60 * 1000 + 1)
    expect(structuredOf(await h.call('send_confirm', { confirmationId: second }))['status']).toBe('EXPIRED')
    expect(h.mail.sent).toHaveLength(0)
    await h.client.close()
  })
})

describe('validation refuses before anything persists (E4, E5)', () => {
  it('a subject with CR/LF answers HEADER_LINE_BREAK and stores nothing (E4)', async () => {
    const h = await harness({ seed: seedAccount })
    const result = await h.call('send_prepare', {
      mode: 'single',
      accountId: 1,
      subject: 'Hello\r\nBcc: evil@y.com',
      text: 'Body',
      to: ['a@x.com'],
    })
    expect(result['isError']).toBe(true)
    expect(textAt(result)).toBe('HEADER_LINE_BREAK: subject contains a line break')
    expect(structuredOf(result)['error']).toMatchObject({ code: 'HEADER_LINE_BREAK' })
    expect(await storedSends(h.store)).toEqual([])
    expect(await storedLogs(h.store)).toEqual([])
    await h.client.close()
  })

  it('a recipient with LF answers HEADER_LINE_BREAK naming the field (E4)', async () => {
    const h = await harness({ seed: seedAccount })
    const result = await h.call('send_prepare', {
      mode: 'single',
      accountId: 1,
      subject: 'Hello',
      text: 'Body',
      to: ['a@x.com\nBcc: evil@y.com'],
    })
    expect(textAt(result)).toBe('HEADER_LINE_BREAK: to contains a line break')
    await h.client.close()
  })

  it('a missing attachment answers ATTACHMENT_MISSING naming the path (E5)', async () => {
    const h = await harness({ seed: seedAccount })
    // Absolute paths address their own filesystem root ('/').
    await h.fs.writeFile('/', 'workspace/att.pdf', 'attachment')
    const result = await h.call('send_prepare', {
      mode: 'single',
      accountId: 1,
      subject: 'Hello',
      text: 'Body',
      to: ['a@x.com'],
      attachments: ['/workspace/att.pdf', '/workspace/missing.pdf'],
    })
    expect(result['isError']).toBe(true)
    expect(textAt(result)).toContain('ATTACHMENT_MISSING')
    expect(textAt(result)).toContain('/workspace/missing.pdf')
    expect(await storedSends(h.store)).toEqual([])
    await h.client.close()
  })

  it('a missing common attachment and an unknown account refuse too (E5)', async () => {
    const h = await harness({ seed: seedAccount })
    const common = await h.call('send_prepare', {
      mode: 'batch',
      accountId: 1,
      subject: 'Hello',
      text: 'Body',
      inputDirectory: '/',
      recipientGroupTagIds: [1],
      commonAttachments: ['/workspace/nothere.bin'],
    })
    expect(textAt(common)).toContain('ATTACHMENT_MISSING')
    const account = await h.call('send_prepare', {
      mode: 'single',
      accountId: 99,
      subject: 'Hello',
      text: 'Body',
      to: ['a@x.com'],
    })
    expect(textAt(account)).toBe('ACCOUNT_NOT_FOUND: unknown account: 99')
    await h.client.close()
  })
})

describe('partial failure counts per primary recipient from the log (E6)', () => {
  it('answers PARTIAL_FAILED with succeeded 1, failed 1 and the failed recipient', async () => {
    const h = await harness({ seed: seedMembers })
    h.mail.scriptSends(
      async () => ({ messageId: 'ok-1' }),
      async () => {
        throw new Error(`login failed for ${'hunter2'} on smtp.x.com`)
      },
    )
    const confirmationId = await prepareSingle(h, { recipientTagIds: [1], to: undefined })
    const result = await h.call('send_confirm', { confirmationId })
    const answer = structuredOf(result)
    expect(answer).toMatchObject({
      status: 'PARTIAL_FAILED',
      sentCount: 2,
      totalCount: 2,
      succeeded: 1,
      failed: 1,
      // Members plan in normalised order: alice (first) succeeds, bob fails.
      failedRecipients: ['bob@x.com'],
    })
    const logs = await storedLogs(h.store)
    expect(logs.map((log) => log['status'])).toEqual(['SUCCESS', 'FAILED'])
    expect(textAt(result)).not.toContain('hunter2')
    const failedLog = logs.find((log) => log['status'] === 'FAILED')
    expect(String(failedLog?.['errorMessage'])).toContain('<redacted>')
    expect(String(failedLog?.['errorMessage'])).not.toContain('hunter2')
    await h.client.close()
  })
})

describe('the confirm window answers SENDING while delivery continues (E7)', () => {
  it('reports SENDING past 15 s, then the status shows progress and the terminal counts', async () => {
    const h = await harness({ seed: seedMembers, clock: new FakeClock() })
    h.mail.deferSends()
    const confirmationId = await prepareSingle(h, { recipientTagIds: [1], to: undefined })
    const confirming = h.call('send_confirm', { confirmationId })
    await settle()
    h.clock.advance(15_000)
    const answer = structuredOf(await confirming)
    expect(answer).toMatchObject({ status: 'SENDING', sentCount: 0, totalCount: 2 })
    expect(answer['succeeded']).toBeUndefined()

    h.mail.pending[0]?.({ messageId: 'ok-1' })
    await settle()
    expect(structuredOf(await h.call('send_status', { confirmationId }))).toMatchObject({
      status: 'SENDING',
      sentCount: 1,
    })

    h.mail.pending[1]?.({ messageId: 'ok-2' })
    await settle()
    expect(structuredOf(await h.call('send_status', { confirmationId }))).toMatchObject({
      status: 'COMPLETED',
      sentCount: 2,
      totalCount: 2,
      succeeded: 2,
    })
    await h.client.close()
  })
})

describe('batch preview and prepare by attachment tags (E8)', () => {
  const seedBatch: SeedFn = async (store, fs, secrets) => {
    await seedAccount(store, fs, secrets)
    await store.set(MAIL_TAGS_KEY, [
      { id: 1, name: 'East' },
      { id: 2, name: 'Customer' },
    ])
    await store.set(MAIL_CONTACTS_KEY, [
      { id: 1, email: 'alice@x.com', nickname: null, notes: null, tagIds: [1, 2], createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 2, email: 'bob@x.com', nickname: null, notes: null, tagIds: [1], createdAt: '2026-01-01T00:00:00.000Z' },
    ])
    await fs.writeFile('/', 'batch/report_East.pdf', 'east file')
    await fs.writeFile('/', 'batch/quarter_region_West.pdf', 'west file')
    await fs.writeFile('/', 'batch/README', 'readme')
  }

  it('preview computes the plan without storing anything (E8)', async () => {
    const h = await harness({ seed: seedBatch })
    const answer = structuredOf(await h.call('batch_preview', { inputDirectory: '/batch', recipientGroupTagIds: [2] }))
    expect(answer).toEqual({
      messages: [
        {
          attachmentTag: 'East',
          to: ['alice@x.com'],
          cc: [],
          tagAttachments: ['report_East.pdf'],
          commonAttachments: [],
        },
      ],
      ignoredFiles: ['README'],
      skippedTags: [{ attachmentTag: 'West', reason: 'No primary recipients' }],
      messageCount: 1,
    })
    expect(await storedSends(h.store)).toEqual([])
    expect(h.mail.sent).toHaveLength(0)
    await h.client.close()
  })

  it('prepare stages the planned message with absolute attachment paths', async () => {
    const h = await harness({ seed: seedBatch })
    const result = await h.call('send_prepare', {
      mode: 'batch',
      accountId: 1,
      subject: 'Reports',
      html: '<p>Find the report attached</p>',
      inputDirectory: '/batch',
      recipientGroupTagIds: [2],
    })
    const answer = structuredOf(result)
    expect(answer['messageCount']).toBe(1)
    const summary = answer['summary'] as Array<{ group: string | null; label: string; value: string }>
    expect(summary.some((row) => row.label === 'attachment_tag' && row.value === 'East')).toBe(true)
    expect(summary.some((row) => row.label === 'tag_attachments' && row.value === 'report_East.pdf')).toBe(true)
    expect(summary.some((row) => row.label === 'ignored_files' && row.value === 'README')).toBe(true)
    expect(summary.some((row) => row.label === 'skipped_tags' && row.value === 'West (No primary recipients)')).toBe(true)
    const sends = await storedSends(h.store)
    const messages = sends[0]?.['messages'] as Array<{ attachments: string[]; text: string }>
    expect(messages[0]?.attachments).toEqual(['/batch/report_East.pdf'])
    // The plain text derived from the sanitized HTML (R17).
    expect(messages[0]?.text).toBe('Find the report attached')
    const confirmed = structuredOf(await h.call('send_confirm', { confirmationId: answer['confirmationId'] }))
    expect(confirmed['status']).toBe('COMPLETED')
    expect(h.mail.sent[0]?.message.attachments[0]?.path).toBe('/batch/report_East.pdf')
    await h.client.close()
  })

  it('a missing batch directory answers BATCH_DIR_MISSING naming the path', async () => {
    const h = await harness({ seed: seedBatch })
    const result = await h.call('batch_preview', { inputDirectory: '/nowhere', recipientGroupTagIds: [2] })
    expect(textAt(result)).toBe('BATCH_DIR_MISSING: Batch input directory does not exist: /nowhere')
    await h.client.close()
  })
})

describe('sanitising at prepare (R17, R19)', () => {
  it('re-sanitizes the HTML and derives the plain text before storing', async () => {
    const h = await harness({ seed: seedAccount })
    const result = await h.call('send_prepare', {
      mode: 'single',
      accountId: 1,
      subject: 'Hello',
      html: '<p class="MsoNormal" style="font-size:12px">Hi <b onclick="evil()">there</b></p><script>alert(1)</script>',
      to: ['a@x.com'],
    })
    expect(result['isError']).toBeUndefined()
    const sends = await storedSends(h.store)
    const message = (sends[0]?.['messages'] as Array<Record<string, unknown>>)[0]
    const html = String(message?.['html'])
    expect(html).toContain('<b>there</b>')
    expect(html).toContain('font-size:12px')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('script')
    expect(html).not.toContain('MsoNormal')
    expect(String(message?.['text'])).toBe('Hi there')
    await h.client.close()
  })
})

describe('tool visibility of the send and records tools (E20, R30, R31)', () => {
  it('lists all five send tools model-visible, send_confirm destructive', async () => {
    const h = await harness()
    const raw = ListToolsResultSchema.extend({ tools: z.array(z.record(z.string(), z.unknown())) })
    const result = await h.client.request({ method: 'tools/list', params: {} }, raw)
    const byName = new Map(result.tools.map((tool) => [String(tool['name']), tool]))
    for (const name of ['batch_preview', 'send_prepare', 'send_confirm', 'send_reject', 'send_status', 'records_query']) {
      const tool = byName.get(name)
      expect(tool, name).toBeDefined()
      const meta = tool?.['_meta'] as Record<string, unknown>
      expect((meta?.['ui'] as Record<string, unknown>)['resourceUri']).toBe('ui://email/app')
      // R30: model-visible, so no visibility restriction.
      expect((meta?.['ui'] as Record<string, unknown>)['visibility']).toBeUndefined()
    }
    expect(byName.get('send_confirm')?.['annotations']).toEqual({ destructiveHint: true })
    expect(byName.get('batch_preview')?.['annotations']).toEqual({ readOnlyHint: true })
    expect(byName.get('send_status')?.['annotations']).toEqual({ readOnlyHint: true })
    expect(byName.get('records_query')?.['annotations']).toEqual({ readOnlyHint: true })
    expect(byName.get('send_prepare')?.['annotations']).toEqual({})
    expect(byName.get('send_reject')?.['annotations']).toEqual({})
    await h.client.close()
  })
})

describe('the stale sweep at host start (E18, R23)', () => {
  it('reclaims a SENDING row to FAILED during bootstrap', async () => {
    const h = await harness({
      bootstrap: true,
      seed: async (store, fs, secrets) => {
        await seedAccount(store, fs, secrets)
        await store.set(MAIL_SENDS_KEY, [
          {
            confirmationId: 'stale-1',
            accountId: 1,
            mode: 'single',
            status: 'SENDING',
            expiresAt: 10,
            updatedAt: 10,
            sentCount: 0,
            totalCount: 1,
            messages: [],
            finishedAt: null,
          },
        ])
      },
    })
    const sends = await storedSends(h.store)
    expect(sends[0]).toMatchObject({ confirmationId: 'stale-1', status: 'FAILED' })
    expect(sends[0]?.['finishedAt']).not.toBeNull()
    expect(structuredOf(await h.call('send_status', { confirmationId: 'stale-1' }))['status']).toBe('FAILED')
    await h.client.close()
  })
})
