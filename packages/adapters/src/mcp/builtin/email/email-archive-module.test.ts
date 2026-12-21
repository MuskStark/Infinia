import { describe, expect, it } from 'vitest'

import { folderDirectoryName, safeSubjectOf } from '@infinia/v2-agent'
import { FakeClock, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { Clock, FsPort, JsonValue, SecretPort } from '@infinia/v2-protocol'

import { AdapterError } from '../../../errors.js'
import { EmailError } from './email-errors.js'
import {
  FakeArchiveFs,
  FakeArchiveMailPort,
  FakeSecretPort,
  FlakyStorePort,
  accountRecord,
  collectedMessage,
  collectedMeta,
} from './email-archive-fakes.js'
import type { FakeMailPortScript } from './email-archive-fakes.js'
import { createEmailArchiveModule } from './email-archive-module.js'
import type { EmailArchiveModule } from './email-archive-module.js'
import { MailStore, MAIL_ACCOUNTS_KEY, MAIL_ARCHIVE_KEY } from './email-store.js'
import { uiMeta } from './email-tools.js'
import type { EmailServiceContext } from './email-context.js'

/**
 * The archive module's tools (specs/mail R25–R29, the 接口 table rows
 * `imap_folders`, `archive_start`, `archive_status`/`archive_cancel`,
 * `archive_query`/`archive_detail`, examples E15–E17, E20, E21) driven at the
 * handler seam: in-memory store/fs fakes and a fake `MailPort` whose collect
 * yields scripted messages.
 */

const PASSWORD = 'app-password'

/** A stored archive record as the JSON store sees it. */
type StoredRecord = { [key: string]: JsonValue }

interface Harness {
  clock: FakeClock
  store: MailStore
  fs: FakeArchiveFs
  mail: FakeArchiveMailPort
  ctx: EmailServiceContext
  module: EmailArchiveModule
  signal: AbortSignal
}

async function harness(
  script: FakeMailPortScript = {},
  storePort: FakeStorePort = new FakeStorePort(),
): Promise<Harness> {
  const clock = new FakeClock(1_770_000_000_000)
  const store = new MailStore(storePort)
  await store.write(MAIL_ACCOUNTS_KEY, [accountRecord(1, true), accountRecord(2, true), accountRecord(3, false)])
  const fs = new FakeArchiveFs()
  const mail = new FakeArchiveMailPort(script)
  const secrets: SecretPort = new FakeSecretPort()
  const ctx: EmailServiceContext = {
    store,
    mail,
    secrets,
    fs,
    clock,
    logger: new FakeLogger(),
    resolveWorkspaceRoot: async () => '/workspace',
  }
  const module = createEmailArchiveModule({ clock })
  return { clock, store, fs, mail, ctx, module, signal: new AbortController().signal }
}

function call(harness_: Harness, name: string, args: Record<string, unknown>): Promise<unknown> {
  return harness_.module.handle(name, args, harness_.ctx, null, harness_.signal)
}

/** The status view once the job settled (R28: the poll drains the logs). */
async function doneStatus(harness_: Harness, jobId: string) {
  await harness_.module.jobs.settled(jobId)
  const status = harness_.module.jobs.status(jobId)
  if (status === null) throw new Error(`job vanished: ${jobId}`)
  return status
}

const PROGRESS_LINE = /^(\d+|\?)\/(\d+|\?)\s+new=(\d+)\s+skipped=(\d+)\s+failed=(\d+)$/
const FORBIDDEN_NAME_CHARS = ['\\', ':', '*', '?', '"', '<', '>', '|']

function archivedDir(accountId: number, folder: string): string {
  return `account-${accountId}/${folderDirectoryName(folder)}`
}

describe('imap_folders (接口 row, R31 read)', () => {
  it('lists the folders of the account IMAP config', async () => {
    const h = await harness({ folders: ['INBOX', 'Archive/2026'] })
    await expect(call(h, 'imap_folders', { accountId: 1 })).resolves.toEqual({
      folders: ['INBOX', 'Archive/2026'],
    })
    expect(h.mail.listFoldersConfigs[0]).toMatchObject({
      host: 'imap.example.com',
      port: 993,
      security: 'ssl',
      timeoutMs: 45_000,
      skipCertVerify: false,
      auth: { user: 'user1@example.com', pass: PASSWORD }, // opened from the sealed value, R2
    })
  })

  it('answers ACCOUNT_NOT_FOUND / IMAP_NOT_CONFIGURED and passes transport codes through', async () => {
    const h = await harness({
      listFoldersError: new AdapterError('IMAP_FOLDER_UNKNOWN', 'Unknown IMAP folder: nope'),
    })
    await expect(call(h, 'imap_folders', { accountId: 99 })).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' })
    await expect(call(h, 'imap_folders', { accountId: 3 })).rejects.toMatchObject({ code: 'IMAP_NOT_CONFIGURED' })
    await expect(call(h, 'imap_folders', { accountId: 1 })).rejects.toMatchObject({ code: 'IMAP_FOLDER_UNKNOWN' })
  })
})

describe('archive_start: files and metadata (E15, E16)', () => {
  it('writes one .eml under the R26 tree, stores the metadata, then dedupes a second run', async () => {
    const preview = 'a'.repeat(500) // the ≤ 500 cap is the transport's job: it gave 500, we store 500
    const h = await harness({
      messages: [collectedMessage('42', collectedMeta({ subject: 'Quarterly / report: *?<>|', bodyPreview: preview }))],
    })
    const first = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    const status = await doneStatus(h, first.jobId)
    expect(status).toMatchObject({
      status: 'DONE',
      done: true,
      result: { newArchived: 1, skippedDuplicates: 0, failures: 0 },
    })
    expect(status.logs).toEqual(['1/? new=1 skipped=0 failed=0']) // <done>/<total>: the port reports no total

    const relative = `tmp/arch/${archivedDir(1, 'INBOX')}/${safeSubjectOf('Quarterly / report: *?<>|')}_42.eml`
    const fileName = relative.split('/').pop() ?? ''
    for (const character of FORBIDDEN_NAME_CHARS) expect(fileName.includes(character)).toBe(false)
    expect(h.fs.storedPaths('/')).toEqual([relative])
    expect(h.fs.bytes('/', relative)).toEqual(new TextEncoder().encode('raw message 42'))
    expect(h.fs.calls.some((entry) => entry.startsWith('rename '))).toBe(true) // temp-then-rename (R26)

    const records = await h.store.read<StoredRecord[]>(MAIL_ARCHIVE_KEY, [])
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      id: 1,
      accountId: 1,
      accountEmail: 'user1@example.com',
      folder: 'INBOX',
      uid: '42',
      subject: 'Quarterly / report: *?<>|',
      bodyPreview: preview,
      emlPath: `/tmp/arch/${archivedDir(1, 'INBOX')}/Quarterly_report_42.eml`,
      archivedAt: 1_770_000_000_000,
    })

    // The second run of the same folder: one duplicate, nothing new (E15).
    const second = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    expect(await doneStatus(h, second.jobId)).toMatchObject({
      result: { newArchived: 0, skippedDuplicates: 1, failures: 0 },
    })
    expect(h.fs.storedPaths('/')).toEqual([relative]) // no second file, no orphan
  })

  it('resolves a relative outputDirectory against the session workspace', async () => {
    const h = await harness({ messages: [collectedMessage('5', collectedMeta({ subject: null }))] })
    const started = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: 'out',
    })) as { jobId: string }
    await doneStatus(h, started.jobId)
    expect(h.fs.storedPaths('/workspace')).toEqual([`out/${archivedDir(1, 'INBOX')}/message_5.eml`])
  })

  it('separates the same uid across folders and accounts (E16)', async () => {
    const h = await harness({
      collectQueue: [
        [collectedMessage('7', collectedMeta({ subject: 'Same uid' }))],
        [collectedMessage('7', collectedMeta({ subject: 'Same uid' }))],
        [collectedMessage('7', collectedMeta({ subject: 'Same uid' }))],
      ],
    })
    for (const [accountId, folder] of [
      [1, 'INBOX'],
      [1, 'Sent'],
      [2, 'INBOX'],
    ] as const) {
      const started = (await call(h, 'archive_start', { accountId, folder, outputDirectory: '/tmp/arch' })) as {
        jobId: string
      }
      expect(await doneStatus(h, started.jobId)).toMatchObject({ result: { newArchived: 1 } })
    }
    const records = await h.store.read<StoredRecord[]>(MAIL_ARCHIVE_KEY, [])
    expect(records).toHaveLength(3)
    const paths = records.map((record) => record['emlPath'] as string).sort()
    expect(new Set(paths).size).toBe(3)
    expect(paths).toEqual([
      `/tmp/arch/${archivedDir(1, 'INBOX')}/Same_uid_7.eml`,
      `/tmp/arch/${archivedDir(1, 'Sent')}/Same_uid_7.eml`,
      `/tmp/arch/${archivedDir(2, 'INBOX')}/Same_uid_7.eml`,
    ])
    for (const path of h.fs.storedPaths('/')) expect(h.fs.exists('/', path)).toBe(true)
  })

  it('validates the account, the IMAP config and the date range before any job exists', async () => {
    const h = await harness()
    await expect(
      call(h, 'archive_start', { accountId: 9, folder: 'INBOX', outputDirectory: '/tmp' }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_NOT_FOUND' })
    await expect(
      call(h, 'archive_start', { accountId: 3, folder: 'INBOX', outputDirectory: '/tmp' }),
    ).rejects.toMatchObject({ code: 'IMAP_NOT_CONFIGURED' })
    await expect(
      call(h, 'archive_start', {
        accountId: 1,
        folder: 'INBOX',
        outputDirectory: '/tmp',
        start: '2026-06-02T00:00:00.000Z',
        end: '2026-06-01T00:00:00.000Z',
      }),
    ).rejects.toMatchObject({ code: 'START_AFTER_END' })
    await expect(
      call(h, 'archive_start', { accountId: 1, folder: 'INBOX', outputDirectory: '/tmp', start: 'not-a-date' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS', details: { path: 'start' } })
    await expect(call(h, 'archive_start', { accountId: 1, folder: 'INBOX' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENTS',
      details: { path: 'outputDirectory' },
    })
    expect(h.mail.collectCalls).toHaveLength(0)
    expect(h.fs.calls).toHaveLength(0)
  })
})

describe('per-message isolation (E17, old suite edge 17)', () => {
  it('deletes the .eml when the metadata write fails and counts one failure', async () => {
    const h = await harness(
      { messages: [collectedMessage('1', collectedMeta({ subject: 'Doomed' }))] },
      new FlakyStorePort(MAIL_ARCHIVE_KEY),
    )
    const started = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    const status = await doneStatus(h, started.jobId)
    expect(status).toMatchObject({ status: 'DONE', result: { newArchived: 0, skippedDuplicates: 0, failures: 1 } })
    expect(h.fs.storedPaths('/')).toEqual([]) // no orphan .eml, no temp file left (R26)
  })

  it('counts one message write failure and keeps archiving the others', async () => {
    const h = await harness({
      messages: [
        collectedMessage('8', collectedMeta({ subject: 'Good' })),
        collectedMessage('9', collectedMeta({ subject: 'boom' })),
        collectedMessage('10', collectedMeta({ subject: 'Also good' })),
      ],
    })
    h.fs.failWritesFor.add(`tmp/arch/${archivedDir(1, 'INBOX')}/boom_9.eml`)
    const started = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    const status = await doneStatus(h, started.jobId)
    expect(status).toMatchObject({ result: { newArchived: 2, skippedDuplicates: 0, failures: 1 } })
    expect(status.logs).toHaveLength(4)
    expect(status.logs[0]).toBe('1/? new=1 skipped=0 failed=0')
    expect(status.logs[1]).toContain('uid=9') // the failure detail line
    expect(status.logs[2]).toBe('2/? new=1 skipped=0 failed=1')
    expect(status.logs[3]).toBe('3/? new=2 skipped=0 failed=1')
    const records = await h.store.read<StoredRecord[]>(MAIL_ARCHIVE_KEY, [])
    expect(records).toHaveLength(2)
  })
})

describe('job lifecycle: start, status, cancel (R28)', () => {
  it('cancels a running collect and answers CANCELLED; late cancels answer JOB_NOT_RUNNING', async () => {
    const h = await harness({ hangUntilAbort: true })
    const started = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'INBOX',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    h.clock.advance(1234)
    const running = h.module.jobs.status(started.jobId)
    expect(running).toMatchObject({ status: 'RUNNING', done: false })
    expect(running?.elapsedMs).toBe(1234)
    await expect(call(h, 'archive_cancel', { jobId: started.jobId })).resolves.toEqual({ jobId: started.jobId })
    const cancelled = await doneStatus(h, started.jobId)
    expect(cancelled).toMatchObject({ status: 'CANCELLED', done: true })
    expect(cancelled.result).toBeUndefined()
    await expect(call(h, 'archive_cancel', { jobId: started.jobId })).rejects.toMatchObject({
      code: 'JOB_NOT_RUNNING',
      message: `job is no longer running: ${started.jobId}`,
    })
  })

  it('answers JOB_NOT_FOUND for an unknown status and FAILED for a transport error', async () => {
    const h = await harness({
      collectError: new AdapterError('IMAP_FOLDER_UNKNOWN', 'Unknown IMAP folder: Nope'),
    })
    await expect(call(h, 'archive_status', { jobId: 'no-such-job' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    const started = (await call(h, 'archive_start', {
      accountId: 1,
      folder: 'Nope',
      outputDirectory: '/tmp/arch',
    })) as { jobId: string }
    const status = await doneStatus(h, started.jobId)
    expect(status).toMatchObject({
      status: 'FAILED',
      done: true,
      error: 'IMAP_FOLDER_UNKNOWN: Unknown IMAP folder: Nope',
    })
    expect(status.result).toBeUndefined()
  })

  it('passes the mapped transport config and range to collect', async () => {
    const h = await harness()
    const started = (await call(h, 'archive_start', {
      accountId: 2,
      folder: 'Sent',
      outputDirectory: '/tmp/arch',
      start: '2026-01-01T00:00:00.000Z',
      end: '2026-01-31T23:59:59.999Z',
    })) as { jobId: string }
    await doneStatus(h, started.jobId)
    expect(h.mail.collectCalls).toHaveLength(1)
    expect(h.mail.collectCalls[0]).toMatchObject({
      folder: 'Sent',
      config: { host: 'imap.example.com', auth: { user: 'user2@example.com', pass: PASSWORD } },
      range: { start: 1_767_225_600_000, end: 1_769_903_999_999 },
    })
  })
})

describe('archive_query / archive_detail (R29, E21)', () => {
  function seedRecords() {
    return [
      {
        id: 1,
        accountId: 1,
        accountEmail: 'user1@example.com',
        folder: 'INBOX',
        uid: '11',
        subject: 'Quarterly 50% report',
        from: 'a%b@example.com',
        recipients: { to: ['x@example.com'], cc: [], bcc: [] },
        sentAt: null,
        receivedAt: null,
        hasAttachment: false,
        bodyPreview: 'p1',
        emlPath: '/tmp/arch/a1.eml',
        archivedAt: 100,
      },
      {
        id: 2,
        accountId: 1,
        accountEmail: 'user1@example.com',
        folder: 'INBOX',
        uid: '12',
        subject: 'plain note',
        from: 'alice@example.com',
        recipients: { to: [], cc: [], bcc: [] },
        sentAt: 1_772_323_200_000, // 2026-03-01T00:00:00.000Z
        receivedAt: null,
        hasAttachment: true,
        bodyPreview: 'p2',
        emlPath: '/tmp/arch/a2.eml',
        archivedAt: 300,
      },
      {
        id: 3,
        accountId: 2,
        accountEmail: 'user2@example.com',
        folder: 'Sent',
        uid: '13',
        subject: 'HELLO again',
        from: 'bob@example.com',
        recipients: { to: [], cc: ['y@example.com'], bcc: [] },
        sentAt: null,
        receivedAt: 200,
        hasAttachment: false,
        bodyPreview: 'p3',
        emlPath: '/tmp/arch/a3.eml',
        archivedAt: 50,
      },
    ]
  }

  async function harnessWithRecords(): Promise<Harness> {
    const h = await harness()
    await h.store.write(MAIL_ARCHIVE_KEY, seedRecords())
    return h
  }

  it('answers literal-substring views with ISO timestamps (E21)', async () => {
    const h = await harnessWithRecords()
    const percent = (await call(h, 'archive_query', { sender: '%' })) as { messages: Array<Record<string, unknown>> }
    expect(percent.messages.map((message) => message['id'])).toEqual([1]) // the literal %, no wildcard (E21)
    expect(percent.messages[0]).toMatchObject({
      subject: 'Quarterly 50% report',
      sentAt: null,
      receivedAt: null,
      archivedAt: new Date(100).toISOString(),
      emlPath: '/tmp/arch/a1.eml',
    })
    const hello = (await call(h, 'archive_query', { subject: 'hello' })) as { messages: Array<Record<string, unknown>> }
    expect(hello.messages.map((message) => message['id'])).toEqual([3]) // only 'HELLO again'
    const ranged = (await call(h, 'archive_query', {
      start: '2026-01-01T00:00:00.000Z',
      end: '2026-12-31T23:59:59.999Z',
    })) as { messages: Array<Record<string, unknown>> }
    expect(ranged.messages.map((message) => message['id'])).toEqual([2]) // sentAt bounds only
    const paged = (await call(h, 'archive_query', { offset: 1, limit: 1 })) as { messages: Array<Record<string, unknown>> }
    // Order: record 2 (sentAt 2026-03-01), record 3 (receivedAt 200), record 1 (archivedAt 100).
    expect(paged.messages.map((message) => message['id'])).toEqual([3])
  })

  it('answers the full record for detail and ARCHIVE_NOT_FOUND for a missing id', async () => {
    const h = await harnessWithRecords()
    await expect(call(h, 'archive_detail', { id: 2 })).resolves.toMatchObject({
      id: 2,
      uid: '12',
      hasAttachment: true,
      sentAt: new Date(1_772_323_200_000).toISOString(),
      emlPath: '/tmp/arch/a2.eml',
    })
    await expect(call(h, 'archive_detail', { id: 99 })).rejects.toMatchObject({ code: 'ARCHIVE_NOT_FOUND' })
  })
})

describe('tool surface (R30/R31, E20)', () => {
  it('lists exactly the archive tools; status/cancel are app-only', () => {
    const module = createEmailArchiveModule({ clock: new FakeClock() })
    expect(module.tools.map((tool) => tool.name)).toEqual([
      'imap_folders',
      'archive_start',
      'archive_query',
      'archive_detail',
      'archive_status',
      'archive_cancel',
    ])
    const byName = new Map(module.tools.map((tool) => [tool.name, tool]))
    for (const name of ['imap_folders', 'archive_query', 'archive_detail']) {
      expect(byName.get(name)?.meta).toEqual(uiMeta())
      expect(byName.get(name)?.annotations).toEqual({ readOnlyHint: true })
    }
    expect(byName.get('archive_start')?.meta).toEqual(uiMeta())
    expect(byName.get('archive_start')?.annotations).toEqual({})
    for (const name of ['archive_status', 'archive_cancel']) {
      expect(byName.get(name)?.meta).toEqual(uiMeta(['app']))
      expect(byName.get(name)?.annotations).toEqual(name === 'archive_status' ? { readOnlyHint: true } : {})
    }
  })
})
