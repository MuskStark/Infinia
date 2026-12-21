import { describe, expect, it, vi } from 'vitest'
import type { App } from '@modelcontextprotocol/ext-apps'
import { APP_INFO, batchArgs, createAppBridgeClient, PICK_PATH_METHOD } from './real.js'
import type { CallToolResult } from './result.js'

/** A minimal fake of the official `App`: only what attach, markConnected and the calls touch. */
interface FakeAppOptions {
  experimental?: unknown
  callServerTool?: (params: { name: string; arguments: Record<string, unknown> }) => Promise<CallToolResult>
  request?: (message: { method: string; params: Record<string, unknown> }) => Promise<unknown>
  context?: Record<string, unknown>
}

function fakeApp(options: FakeAppOptions = {}): App {
  return {
    addEventListener: vi.fn(),
    getHostContext: () => options.context,
    getHostCapabilities: () => ({ experimental: options.experimental }),
    callServerTool: options.callServerTool ?? (() => Promise.resolve(okAnswer({}))),
    request: options.request ?? (() => Promise.resolve({ path: '/Users/u/Desktop/file.pdf' })),
    sendMessage: () => Promise.resolve({ isError: false }),
  } as unknown as App
}

function okAnswer(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] } as unknown as CallToolResult
}

function errorAnswer(code: string, message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ code, message }) }] } as unknown as CallToolResult
}

function connected(options: FakeAppOptions = {}, onChange?: () => void) {
  const client = createAppBridgeClient(onChange)
  client.attach(fakeApp(options))
  client.markConnected()
  return client
}

describe('handshake (S-07 R22–R27)', () => {
  it('starts disconnected with zh/light defaults', () => {
    const client = createAppBridgeClient()
    expect(client.ready).toBe(false)
    expect(client.locale).toBe('zh')
    expect(client.theme).toBe('light')
    expect(client.canPickPath).toBe(false)
    expect(client.initial).toBeNull()
    expect(APP_INFO.name).toBe('infinia-mail')
  })

  it('markConnected reads locale/theme/toolInfo from the host context and canPickPath from capabilities', () => {
    let changed = 0
    const client = connected(
      {
        experimental: { [PICK_PATH_METHOD]: {} },
        context: { locale: 'en-US', theme: 'dark', toolInfo: { tool: { name: 'send_prepare' } } },
      },
      () => {
        changed += 1
      },
    )
    expect(client.ready).toBe(true)
    expect(client.locale).toBe('en')
    expect(client.theme).toBe('dark')
    expect(client.canPickPath).toBe(true)
    expect(changed).toBeGreaterThan(0)
  })

  it('a non-en locale stays zh and pick-path must be a declared object', () => {
    expect(connected({ context: { locale: 'zh-CN' } }).locale).toBe('zh')
    expect(connected({ experimental: { [PICK_PATH_METHOD]: true } }).canPickPath).toBe(false)
    expect(connected({ experimental: {} }).canPickPath).toBe(false)
  })

  it('publishes the host-replayed tool-input/tool-result pair as initial', () => {
    const client = createAppBridgeClient()
    let listeners: Record<string, (params: unknown) => void> = {}
    const app = {
      addEventListener: (event: string, handler: (params: unknown) => void) => {
        listeners = { ...listeners, [event]: handler }
      },
      getHostContext: () => ({ toolInfo: { tool: { name: 'send_status' } } }),
      getHostCapabilities: () => ({}),
    } as unknown as App
    client.attach(app)
    client.markConnected()
    listeners['toolresult']?.(errorAnswer('SEND_NOT_FOUND', 'no such confirmation'))
    expect(client.initial).toBeNull() // needs both halves
    listeners['toolinput']?.({ arguments: { confirmationId: 'c-1' } })
    expect(client.initial).toEqual({
      tool: 'send_status',
      input: { confirmationId: 'c-1' },
      result: { ok: false, code: 'SEND_NOT_FOUND', message: 'no such confirmation' },
    })
  })
})

describe('tool calls: one call per tool in the 接口 table', () => {
  const ACCOUNT = {
    id: 'a1',
    displayName: 'Work',
    email: 'w@x.com',
    smtp: { host: 'smtp.x.com', port: 465, security: 'ssl', timeoutSeconds: 30, skipCertVerify: false },
    imap: null,
    isDefault: true,
    passwordConfigured: true,
  }

  it('maps a success answer to the parsed JSON of the first text block', async () => {
    const callServerTool = vi.fn(() => Promise.resolve(okAnswer({ accounts: [ACCOUNT] })))
    const client = connected({ callServerTool })
    const result = await client.accountList()
    expect(callServerTool).toHaveBeenCalledWith({ name: 'account_list', arguments: {} }, expect.anything())
    expect(result).toEqual({ ok: true, data: { accounts: [ACCOUNT] } })
  })

  it('maps an isError answer carrying the {code,message} JSON to a failed ToolResult', async () => {
    const client = connected({ callServerTool: () => Promise.resolve(errorAnswer('IMAP_NOT_CONFIGURED', 'no IMAP')) })
    const result = await client.accountTestImap('a1')
    expect(result).toEqual({ ok: false, code: 'IMAP_NOT_CONFIGURED', message: 'no IMAP' })
  })

  it('an error answer without the JSON shape never stringifies unknown content (R41)', async () => {
    const raw = { isError: true, content: [{ type: 'text', text: 'boom' }] } as unknown as CallToolResult
    const client = connected({ callServerTool: () => Promise.resolve(raw) })
    const result = await client.accountList()
    expect(result).toEqual({ ok: false, code: 'UNKNOWN', message: '' })
  })

  it('every tool sends its exact wire name and argument shape', async () => {
    const calls: { name: string; arguments: Record<string, unknown> }[] = []
    const client = connected({
      callServerTool: params => {
        calls.push(params)
        return Promise.resolve(okAnswer({}))
      },
    })

    await client.accountList()
    await client.accountSave({ id: 'a1', displayName: 'W', email: 'w@x.com', password: 'p', smtpHost: 'h', smtpPort: 465, smtpSecurity: 'ssl', default: true })
    await client.accountSave({ displayName: 'N', email: 'n@x.com', smtpHost: 'h', smtpPort: 25, smtpSecurity: 'plain', smtpTimeoutSeconds: 30, smtpSkipCertVerify: false })
    await client.accountDelete('a1')
    await client.accountSetDefault('a2')
    await client.accountTestSmtp('a1')
    await client.accountTestImap('a1')
    await client.contactsQuery({ query: 'a', tagIds: ['t1'], offset: 0, limit: 50 })
    await client.contactsQuery({})
    await client.contactSave({ id: 'c1', email: 'a@x.com', nickname: 'A', notes: '', tagIds: ['t1'] })
    await client.contactSave({ email: 'b@x.com' })
    await client.contactDelete('c1')
    await client.tagsList()
    await client.tagSave({ id: 't1', name: 'VIP' })
    await client.tagSave({ name: 'New' })
    await client.tagDelete('t1')
    await client.tagsAssign(['c1', 'c2'], ['t1'])
    await client.contactsImportPreview({ sourceFile: '/x/a.csv', duplicateMode: 'merge' })
    await client.contactsImportCommit({ sourceFile: '/x/a.csv', duplicateMode: 'skip', tagDelimiter: 'auto' })
    await client.batchPreview({ inputDirectory: '/dir', recipientGroupTagIds: ['g1'], subject: 'S', html: '<p>x</p>' })
    await client.sendPrepare({ mode: 'single', accountId: 'a1', subject: 'S', html: '<p>x</p>', text: 'x', to: ['a@x'], cc: ['b@x'] })
    await client.sendPrepare({ mode: 'batch', accountId: 'a1', inputDirectory: '/dir', recipientGroupTagIds: ['g1'], ccGroupTagIds: ['g2'], subject: 'S', html: '<p>x</p>', commonAttachments: ['/c.pdf'] })
    await client.sendConfirm('cf1')
    await client.sendReject('cf1')
    await client.sendStatus('cf1')
    await client.recordsQuery({ taskStatus: 'COMPLETED', query: 'q', offset: 25, limit: 25 })
    await client.recordsQuery({})
    await client.imapFolders('a1')
    await client.archiveStart({ accountId: 'a1', folder: 'INBOX', outputDirectory: '/out', start: '2026-01-01T00:00:00.000Z' })
    await client.archiveStart({ accountId: 'a1', folder: 'INBOX', outputDirectory: '/out' })
    await client.archiveStatus('j1', 3)
    await client.archiveStatus('j1')
    await client.archiveCancel('j1')
    await client.archiveQuery({ accountId: 'a1', folder: 'INBOX', sender: '%', limit: 25, offset: 0 })
    await client.archiveQuery({})
    await client.archiveDetail('m1')

    expect(calls.map(call => call.name)).toEqual([
      'account_list',
      'account_save',
      'account_save',
      'account_delete',
      'account_set_default',
      'account_test_smtp',
      'account_test_imap',
      'contacts_query',
      'contacts_query',
      'contact_save',
      'contact_save',
      'contact_delete',
      'tags_list',
      'tag_save',
      'tag_save',
      'tag_delete',
      'tags_assign',
      'contacts_import_preview',
      'contacts_import_commit',
      'batch_preview',
      'send_prepare',
      'send_prepare',
      'send_confirm',
      'send_reject',
      'send_status',
      'records_query',
      'records_query',
      'imap_folders',
      'archive_start',
      'archive_start',
      'archive_status',
      'archive_status',
      'archive_cancel',
      'archive_query',
      'archive_query',
      'archive_detail',
    ])
    expect(calls[1]?.arguments).toEqual({ id: 'a1', displayName: 'W', email: 'w@x.com', password: 'p', smtpHost: 'h', smtpPort: 465, smtpSecurity: 'ssl', default: true })
    expect(calls[2]?.arguments).toEqual({ displayName: 'N', email: 'n@x.com', smtpHost: 'h', smtpPort: 25, smtpSecurity: 'plain', smtpTimeoutSeconds: 30, smtpSkipCertVerify: false })
    expect(calls[3]?.arguments).toEqual({ id: 'a1' })
    expect(calls[4]?.arguments).toEqual({ id: 'a2' })
    expect(calls[5]?.arguments).toEqual({ accountId: 'a1' })
    expect(calls[6]?.arguments).toEqual({ accountId: 'a1' })
    expect(calls[7]?.arguments).toEqual({ query: 'a', tagIds: ['t1'], offset: 0, limit: 50 })
    expect(calls[8]?.arguments).toEqual({})
    expect(calls[9]?.arguments).toEqual({ id: 'c1', email: 'a@x.com', nickname: 'A', notes: '', tagIds: ['t1'] })
    expect(calls[10]?.arguments).toEqual({ email: 'b@x.com' })
    expect(calls[14]?.arguments).toEqual({ name: 'New' })
    expect(calls[15]?.arguments).toEqual({ id: 't1' })
    expect(calls[16]?.arguments).toEqual({ contactIds: ['c1', 'c2'], tagIds: ['t1'] })
    expect(calls[17]?.arguments).toEqual({ sourceFile: '/x/a.csv', duplicateMode: 'merge' })
    expect(calls[18]?.arguments).toEqual({ sourceFile: '/x/a.csv', duplicateMode: 'skip', tagDelimiter: 'auto' })
    expect(calls[19]?.arguments).toEqual({ inputDirectory: '/dir', recipientGroupTagIds: ['g1'], subject: 'S', html: '<p>x</p>' })
    expect(calls[20]?.arguments).toEqual({ mode: 'single', accountId: 'a1', subject: 'S', html: '<p>x</p>', text: 'x', to: ['a@x'], cc: ['b@x'] })
    expect(calls[21]?.arguments).toEqual({
      inputDirectory: '/dir',
      recipientGroupTagIds: ['g1'],
      subject: 'S',
      html: '<p>x</p>',
      ccGroupTagIds: ['g2'],
      commonAttachments: ['/c.pdf'],
      mode: 'batch',
      accountId: 'a1',
    })
    expect(calls[22]?.arguments).toEqual({ confirmationId: 'cf1' })
    expect(calls[23]?.arguments).toEqual({ confirmationId: 'cf1' })
    expect(calls[24]?.arguments).toEqual({ confirmationId: 'cf1' })
    expect(calls[25]?.arguments).toEqual({ taskStatus: 'COMPLETED', query: 'q', offset: 25, limit: 25 })
    expect(calls[26]?.arguments).toEqual({})
    expect(calls[27]?.arguments).toEqual({ accountId: 'a1' })
    expect(calls[28]?.arguments).toEqual({ accountId: 'a1', folder: 'INBOX', outputDirectory: '/out', start: '2026-01-01T00:00:00.000Z' })
    expect(calls[29]?.arguments).toEqual({ accountId: 'a1', folder: 'INBOX', outputDirectory: '/out' })
    expect(calls[30]?.arguments).toEqual({ jobId: 'j1', cursor: 3 })
    expect(calls[31]?.arguments).toEqual({ jobId: 'j1' })
    expect(calls[32]?.arguments).toEqual({ jobId: 'j1' })
    expect(calls[33]?.arguments).toEqual({ accountId: 'a1', folder: 'INBOX', sender: '%', limit: 25, offset: 0 })
    expect(calls[34]?.arguments).toEqual({})
    expect(calls[35]?.arguments).toEqual({ id: 'm1' })
  })

  it('a host route error keeps its `<CODE>:` code; an opaque rejection reads as DENIED', async () => {
    const coded = connected({ callServerTool: () => Promise.reject(new Error('WORKSPACE_UNAVAILABLE: tool call failed')) })
    await expect(coded.accountList()).resolves.toEqual({ ok: false, code: 'WORKSPACE_UNAVAILABLE', message: 'tool call failed' })
    const opaque = connected({ callServerTool: () => Promise.reject(new Error('user denied')) })
    await expect(opaque.accountList()).resolves.toEqual({ ok: false, code: 'DENIED', message: '' })
  })

  it('calls before the handshake answer as DENIED instead of throwing', async () => {
    const client = createAppBridgeClient()
    await expect(client.accountList()).resolves.toEqual({ ok: false, code: 'DENIED', message: '' })
  })
})

describe('pickPath (specs/excel R36, reused verbatim)', () => {
  it('sends file kind with the accept list and a long timeout, and returns the chosen path', async () => {
    const request = vi.fn(() => Promise.resolve({ path: '/Users/u/Desktop/file.pdf' }))
    const client = connected({ experimental: { [PICK_PATH_METHOD]: {} }, request })
    await expect(client.pickPath('file', ['.csv'])).resolves.toBe('/Users/u/Desktop/file.pdf')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      { method: PICK_PATH_METHOD, params: { kind: 'file', accept: ['.csv'] } },
      expect.anything(),
      expect.objectContaining({ timeout: expect.any(Number) }),
    )
  })

  it("directory kind sends no accept list; a cancelled or malformed answer is null", async () => {
    const request = vi.fn((_message: { method: string; params: Record<string, unknown> }) => Promise.resolve({ path: '/Users/u/out' }))
    const client = connected({ request: request as unknown as (message: { method: string; params: Record<string, unknown> }) => Promise<unknown> })
    await expect(client.pickPath('directory')).resolves.toBe('/Users/u/out')
    expect(request.mock.calls[0]?.[0]).toEqual({ method: PICK_PATH_METHOD, params: { kind: 'directory' } })

    for (const answer of [{ path: null }, {}, { path: 7 }, null]) {
      const anyAnswer = connected({ request: () => Promise.resolve(answer) })
      await expect(anyAnswer.pickPath('file')).resolves.toBeNull()
    }
    const rejected = connected({ request: () => Promise.reject(new Error('no')) })
    await expect(rejected.pickPath('file')).resolves.toBeNull()
  })

  it('tellAssistant sends a user message and rejects when the host denies it', async () => {
    const client = connected()
    await expect(client.tellAssistant('hello')).resolves.toBeUndefined()
    const denied = connected({ request: () => Promise.resolve({}) })
    denied.attach(
      {
        addEventListener: vi.fn(),
        getHostContext: () => undefined,
        getHostCapabilities: () => ({}),
        sendMessage: () => Promise.resolve({ isError: true }),
      } as unknown as App,
    )
    await expect(denied.tellAssistant('hello')).rejects.toThrow('denied')
  })
})

describe('batchArgs (R36 shape)', () => {
  it('builds the preview wire params; the tab tests pin prepare byte-identity on top', () => {
    const preview = batchArgs({
      inputDirectory: '/dir',
      recipientGroupTagIds: ['g1'],
      ccGroupTagIds: ['g2'],
      subject: 'Q1',
      html: '<p>x</p>',
      text: 'x',
      commonAttachments: ['/a.pdf', '/b.pdf'],
    })
    expect(Object.keys(preview)).toEqual(['inputDirectory', 'recipientGroupTagIds', 'subject', 'ccGroupTagIds', 'text', 'html', 'commonAttachments'])
    const minimal = batchArgs({ inputDirectory: '/dir', recipientGroupTagIds: ['g1'], subject: 'Q1' })
    expect(minimal).toEqual({ inputDirectory: '/dir', recipientGroupTagIds: ['g1'], subject: 'Q1' })
  })
})
