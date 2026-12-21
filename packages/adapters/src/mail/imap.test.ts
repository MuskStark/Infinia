import { describe, expect, it } from 'vitest'
import { simpleParser } from 'mailparser'
import type { CollectRange, MailServerConfig } from '@infinia/v2-protocol'

import { AdapterError } from '../errors.js'
import {
  buildImapClientOptions,
  createImapFlowMailPort,
  flattenFolders,
  metaFromParsed,
  rangeToSearchQuery,
  type ImapFetchMessage,
  type ImapFlowClient,
  type ImapListEntry,
} from './imap.js'

/**
 * The ImapFlow collection half of the mail port (specs/mail R25/R27, S-28):
 * the pure parts (meta extraction over real `mailparser` output, the
 * range-to-query mapping, the folder flattening) and the session flow over an
 * injected fake client — the network is never touched. The search and fetch
 * run UID-based (`{ uid: true }`), the lock is read-only, and the messages
 * are handed to the sink one at a time in UID order.
 */

function config(overrides?: Partial<MailServerConfig>): MailServerConfig {
  return {
    host: 'imap.example.com',
    port: 993,
    security: 'ssl',
    timeoutMs: 30_000,
    skipCertVerify: false,
    auth: { user: 'alice@example.com', pass: 's3cr3t!' },
    ...overrides,
  }
}

describe('metaFromParsed (specs/mail R27, over real mailparser output)', () => {
  it('extracts the envelope metadata of a plain-text message', async () => {
    const raw =
      'From: Alice Example <alice@example.com>\r\n' +
      'To: Bob <bob@example.com>, carol@example.com\r\n' +
      'Cc: Dana <dana@example.com>\r\n' +
      'Bcc: hidden@example.com\r\n' +
      'Subject: Quarterly report\r\n' +
      'Date: Mon, 07 Dec 2026 10:00:00 +0000\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      '\r\n' +
      'Hello   world\r\n  second   line\r\n'
    const meta = metaFromParsed(await simpleParser(raw), Date.parse('2026-12-07T10:05:00Z'))
    expect(meta.subject).toBe('Quarterly report')
    expect(meta.from).toBe('Alice Example <alice@example.com>')
    expect(meta.recipients).toEqual({
      to: ['Bob <bob@example.com>', 'carol@example.com'],
      cc: ['Dana <dana@example.com>'],
      bcc: ['hidden@example.com'],
    })
    expect(meta.sentAt).toBe(Date.parse('2026-12-07T10:00:00Z'))
    expect(meta.receivedAt).toBe(Date.parse('2026-12-07T10:05:00Z'))
    expect(meta.hasAttachment).toBe(false)
    expect(meta.bodyPreview).toBe('Hello world second line')
  })

  it('falls back to receivedAt null and strips tags from an html-only body', async () => {
    const raw =
      'From: alice@example.com\r\n' +
      'Subject: =?utf-8?Q?paut=C3=A9e?=\r\n' +
      'Content-Type: text/html; charset=utf-8\r\n' +
      '\r\n' +
      '<html><body><p>First</p>   <p>Second<br>line</p></body></html>\r\n'
    const meta = metaFromParsed(await simpleParser(raw))
    expect(meta.receivedAt).toBeNull()
    expect(meta.subject).toBe('pautée')
    expect(meta.bodyPreview).toBe('First Second line')
  })

  it('caps the preview at 500 characters with whitespace normalised', async () => {
    const body = `word\r\n${'a'.repeat(600)}`
    const raw = `From: a@x.com\r\nSubject: t\r\nContent-Type: text/plain\r\n\r\n${body}\r\n`
    const meta = metaFromParsed(await simpleParser(raw))
    expect(meta.bodyPreview.length).toBe(500)
    expect(meta.bodyPreview.startsWith('word a')).toBe(true)
    expect(meta.bodyPreview).not.toContain('\n')
  })

  it('detects an attachment by disposition and by bare filename', async () => {
    const withDisposition =
      'From: a@x.com\r\nSubject: t\r\n' +
      'Content-Type: multipart/mixed; boundary="BOUND"\r\n\r\n' +
      '--BOUND\r\nContent-Type: text/plain\r\n\r\nhi\r\n' +
      '--BOUND\r\nContent-Type: application/pdf; name="r.pdf"\r\n' +
      'Content-Disposition: attachment; filename="r.pdf"\r\n\r\nPDFBYTES\r\n' +
      '--BOUND--\r\n'
    expect(metaFromParsed(await simpleParser(withDisposition)).hasAttachment).toBe(true)
    const withFilenameOnly =
      'From: a@x.com\r\nSubject: t\r\n' +
      'Content-Type: multipart/mixed; boundary="BOUND"\r\n\r\n' +
      '--BOUND\r\nContent-Type: text/plain\r\n\r\nhi\r\n' +
      '--BOUND\r\nContent-Type: application/octet-stream\r\n' +
      'Content-Disposition: inline; filename="data.bin"\r\n\r\nBYTES\r\n' +
      '--BOUND--\r\n'
    expect(metaFromParsed(await simpleParser(withFilenameOnly)).hasAttachment).toBe(true)
    expect(metaFromParsed(await simpleParser('From: a@x.com\r\nSubject: t\r\n\r\nplain\r\n')).hasAttachment).toBe(false)
  })

  it('joins several From addresses with ", "', async () => {
    const raw = 'From: a@x.com, B <b@x.com>\r\nSubject: t\r\n\r\nbody\r\n'
    expect(metaFromParsed(await simpleParser(raw)).from).toBe('a@x.com, B <b@x.com>')
  })
})

describe('rangeToSearchQuery (specs/mail R25, day granularity, inclusive)', () => {
  it('answers undefined without a range (every message)', () => {
    expect(rangeToSearchQuery({})).toBeUndefined()
    expect(rangeToSearchQuery({ })).toBeUndefined()
  })

  it('maps start to the first millisecond of its day', () => {
    const query = rangeToSearchQuery({ start: Date.parse('2026-12-07T15:30:00') })
    expect(query?.since).toEqual(new Date(2026, 11, 7))
    expect(query?.before).toBeUndefined()
  })

  it('maps end to the day after its day (inclusive upper bound)', () => {
    const query = rangeToSearchQuery({ end: Date.parse('2026-12-07T23:59:59.999') })
    expect(query?.since).toBeUndefined()
    expect(query?.before).toEqual(new Date(2026, 11, 8))
  })

  it('maps both bounds of a range', () => {
    const query = rangeToSearchQuery({
      start: Date.parse('2026-01-01T00:00:00'),
      end: Date.parse('2026-01-31T12:00:00'),
    })
    expect(query?.since).toEqual(new Date(2026, 0, 1))
    expect(query?.before).toEqual(new Date(2026, 1, 1))
  })
})

describe('flattenFolders (specs/mail 接口, R25)', () => {
  it('drops \\Noselect, pins INBOX first and sorts the rest case-insensitively', () => {
    const entries: ImapListEntry[] = [
      { path: 'Archive/2026' },
      { path: 'inbox' },
      { path: 'Sent Items' },
      { path: 'Bogus', flags: new Set(['\\Noselect']) },
      { path: 'Ärger' },
      { path: 'apple' },
    ]
    expect(flattenFolders(entries)).toEqual(['inbox', 'apple', 'Archive/2026', 'Sent Items', 'Ärger'])
  })
})

// --- fake client -------------------------------------------------------------

interface FakeClientOptions {
  uidValidity?: bigint
  folders?: ImapListEntry[]
  folderMissing?: boolean
  messages?: Array<{ uid: number; internalDate?: Date; source: string }>
  onCall?: (event: string, args: unknown[]) => void
}

// The inferred return type is `ImapFlowClient & { calls }` so the tests can
// read the recorded calls back.
function fakeClient(options: FakeClientOptions) {
  const calls: Array<{ event: string; args: unknown[] }> = []
  const record = (event: string, args: unknown[]) => {
    calls.push({ event, args })
    options.onCall?.(event, args)
  }
  let opened = false
  const client: ImapFlowClient = {
    connect: async () => {
      record('connect', [])
    },
    logout: async () => {
      record('logout', [])
    },
    close: () => {
      record('close', [])
    },
    get mailbox() {
      return opened ? { uidValidity: options.uidValidity ?? 42n } : false
    },
    list: async () => {
      record('list', [])
      return options.folders ?? []
    },
    getMailboxLock: async (path, lockOptions) => {
      record('getMailboxLock', [path, lockOptions])
      if (options.folderMissing === true) {
        throw Object.assign(new Error('Mailbox does not exist'), { mailboxMissing: true, path })
      }
      opened = true
      return { release: () => record('release', []) }
    },
    search: async (query, searchOptions) => {
      record('search', [query, searchOptions])
      if (searchOptions.uid !== true) throw new Error('expected UID-based search')
      return (options.messages ?? []).map((message) => message.uid)
    },
    async *fetch(range, query, fetchOptions) {
      record('fetch', [range, query, fetchOptions])
      if (fetchOptions.uid !== true) throw new Error('expected UID-based fetch')
      const wanted = Array.isArray(range) ? range : []
      for (const message of options.messages ?? []) {
        if (!wanted.includes(message.uid)) continue
        const fetched: ImapFetchMessage = {
          uid: message.uid,
          ...(message.internalDate !== undefined ? { internalDate: message.internalDate } : {}),
          source: Buffer.from(message.source, 'utf8'),
        }
        yield fetched
      }
    },
  }
  return Object.assign(client, { calls })
}

async function collectAll(port: ReturnType<typeof createImapFlowMailPort>): Promise<unknown[]> {
  const received: unknown[] = []
  await port.collect(config(), 'INBOX', {}, async (message) => {
    received.push(message)
  }, undefined)
  return received
}

describe('createImapFlowMailPort over a fake client', () => {
  it('tests IMAP with connect and a clean logout only', async () => {
    const client = fakeClient({})
    const port = createImapFlowMailPort(() => client)
    await port.testImap(config())
    const events = client.calls.map((call) => call.event)
    expect(events).toEqual(['connect', 'logout'])
  })

  it('lists folders from the recursive list', async () => {
    const client = fakeClient({ folders: [{ path: 'Sent' }, { path: 'INBOX' }] })
    const port = createImapFlowMailPort(() => client)
    const folders = await port.listFolders(config())
    expect(folders).toEqual(['INBOX', 'Sent'])
    expect(client.calls.map((call) => call.event)).toEqual(['connect', 'list', 'logout'])
  })

  it('collects read-only, UID-based, in UID order, with parsed metadata', async () => {
    const client = fakeClient({
      uidValidity: 7n,
      messages: [
        {
          uid: 5,
          internalDate: new Date('2026-12-07T10:05:00Z'),
          source:
            'From: Alice <alice@x.com>\r\nTo: bob@x.com\r\nSubject: One\r\nDate: Mon, 07 Dec 2026 10:00:00 +0000\r\n\r\nfirst   body\r\n',
        },
        {
          uid: 3,
          source: 'From: alice@x.com\r\nSubject: Two\r\nDate: Tue, 08 Dec 2026 10:00:00 +0000\r\n\r\nsecond\r\n',
        },
      ],
    })
    const port = createImapFlowMailPort(() => client)
    const received = await collectAll(port)
    // UID order, not list order.
    expect(received.map((message) => (message as { uid: string }).uid)).toEqual(['3', '5'])
    const first = received[0] as { uid: string; internalDate: number | null; meta: { subject: string; bodyPreview: string } }
    expect(first.uid).toBe('3')
    expect(first.internalDate).toBeNull()
    expect(first.meta.subject).toBe('Two')
    expect(first.meta.bodyPreview).toBe('second')
    const second = received[1] as { uid: string; internalDate: number | null; raw: Uint8Array }
    expect(second.internalDate).toBe(Date.parse('2026-12-07T10:05:00Z'))
    expect(new TextDecoder().decode(second.raw)).toContain('first   body')
    // The lock is read-only; the search and fetch are UID-based.
    expect(client.calls.find((call) => call.event === 'getMailboxLock')?.args[1]).toEqual({ readOnly: true })
    expect(client.calls.find((call) => call.event === 'search')?.args[1]).toEqual({ uid: true })
    const fetchCall = client.calls.find((call) => call.event === 'fetch')
    expect(fetchCall?.args[2]).toEqual({ uid: true })
    expect(fetchCall?.args[0]).toEqual([3])
    // Clean exit.
    expect(client.calls[client.calls.length - 1]?.event).toBe('logout')
  })

  it('searches server-side by INTERNALDATE when a range is given', async () => {
    const client = fakeClient({ uidValidity: 7n, messages: [] })
    const port = createImapFlowMailPort(() => client)
    const range: CollectRange = { start: Date.parse('2026-12-01T10:00:00'), end: Date.parse('2026-12-07T18:00:00') }
    await port.collect(config(), 'INBOX', range, async () => {})
    const searchCall = client.calls.find((call) => call.event === 'search')
    expect(searchCall?.args[0]).toEqual({ since: new Date(2026, 11, 1), before: new Date(2026, 11, 8) })
  })

  it('rejects IMAP_NO_STABLE_UIDS when the mailbox has no usable UIDVALIDITY', async () => {
    const client = fakeClient({ uidValidity: 0n, messages: [] })
    const port = createImapFlowMailPort(() => client)
    const error = await port
      .collect(config(), 'INBOX', {}, async () => {})
      .catch((caught: unknown) => caught)
    expect((error as AdapterError).code).toBe('IMAP_NO_STABLE_UIDS')
  })

  it('rejects an unknown folder with IMAP_FOLDER_UNKNOWN', async () => {
    const client = fakeClient({ folderMissing: true })
    const port = createImapFlowMailPort(() => client)
    const error = await port
      .collect(config(), 'Nope', {}, async () => {})
      .catch((caught: unknown) => caught)
    expect((error as AdapterError).code).toBe('IMAP_FOLDER_UNKNOWN')
    expect((error as AdapterError).message).toContain('Nope')
  })

  it('fails the whole collect when the sink rejects', async () => {
    const client = fakeClient({
      uidValidity: 7n,
      messages: [{ uid: 1, source: 'Subject: a\r\n\r\nx' }],
    })
    const port = createImapFlowMailPort(() => client)
    await expect(
      port.collect(config(), 'INBOX', {}, async () => {
        throw new Error('sink down')
      }),
    ).rejects.toThrow('sink down')
  })

  it('redacts the password from collection errors', async () => {
    const client = fakeClient({})
    client.connect = async () => {
      throw new Error('login failed with s3cr3t!')
    }
    const port = createImapFlowMailPort(() => client)
    const error = await port.testImap(config()).catch((caught: unknown) => caught)
    expect((error as AdapterError).message).toContain('<redacted>')
    expect((error as AdapterError).message).not.toContain('s3cr3t!')
  })

  it('aborts a collect: rejects ABORTED and closes the client', async () => {
    const client = fakeClient({ uidValidity: 7n, messages: [{ uid: 1, source: 'Subject: a\r\n\r\nx' }] })
    const port = createImapFlowMailPort(() => client)
    const controller = new AbortController()
    const pending = port.collect(config(), 'INBOX', {}, async () => {
      controller.abort()
      await new Promise(() => {})
    }, controller.signal)
    const error = await pending.catch((caught: unknown) => caught)
    expect((error as AdapterError).code).toBe('ABORTED')
    expect(client.calls.map((call) => call.event)).toContain('close')
  })

  it('rejects an already-aborted signal before connecting', async () => {
    const client = fakeClient({})
    const port = createImapFlowMailPort(() => client)
    const controller = new AbortController()
    controller.abort()
    await expect(port.testImap(config(), controller.signal)).rejects.toMatchObject({ code: 'ABORTED' })
    // No connect ran; the aborted call tears the client down and logs out.
    expect(client.calls.map((call) => call.event)).toEqual(['close', 'logout'])
  })

  it('rejects collection when search reports a server refusal', async () => {
    const client = fakeClient({ uidValidity: 7n })
    client.search = async () => false
    const port = createImapFlowMailPort(() => client)
    const error = await port
      .collect(config(), 'INBOX', {}, async () => {})
      .catch((caught: unknown) => caught)
    expect((error as AdapterError).code).toBe('IMAP_FAILED')
  })
})

describe('buildImapClientOptions (specs/mail R1 mapping for IMAP)', () => {
  it('maps ssl, starttls and plain', () => {
    expect(buildImapClientOptions(config({ security: 'ssl' }), 'session').secure).toBe(true)
    const starttls = buildImapClientOptions(config({ security: 'starttls' }), 'session')
    expect(starttls.secure).toBe(false)
    expect(starttls.doSTARTTLS).toBe(true)
    const plain = buildImapClientOptions(config({ security: 'plain' }), 'session')
    expect(plain.secure).toBe(false)
    expect(plain.doSTARTTLS).toBe(false)
  })

  it('applies the timeout, auth, TLS checks and the test marker', () => {
    const options = buildImapClientOptions(config({ timeoutMs: 45_000, skipCertVerify: true }), 'test')
    expect(options.connectionTimeout).toBe(45_000)
    expect(options.greetingTimeout).toBe(45_000)
    expect(options.socketTimeout).toBe(45_000)
    expect(options.auth).toEqual({ user: 'alice@example.com', pass: 's3cr3t!' })
    expect(options.tls.rejectUnauthorized).toBe(false)
    expect(typeof options.tls.checkServerIdentity).toBe('function')
    expect(options.verifyOnly).toBe(true)
    expect(buildImapClientOptions(config(), 'session').verifyOnly).toBeUndefined()
  })
})
