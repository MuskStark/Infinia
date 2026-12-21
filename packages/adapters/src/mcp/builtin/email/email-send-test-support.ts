import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { FakeClock, FakeFsPort, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { MailPort, MailServerConfig, OutgoingMessage, SecretPort } from '@infinia/v2-protocol'

import { createEmailRecordsModule } from './email-records-module.js'
import { sendBootstrap } from './email-send-delivery.js'
import { createEmailSendModule } from './email-send-module.js'
import { createEmailBuiltinDefinition, type EmailBuiltinOptions } from './email-server.js'
import { MAIL_ACCOUNTS_KEY, MAIL_CONTACTS_KEY, MAIL_SENDS_KEY, MAIL_SENT_LOG_KEY, MAIL_TAGS_KEY } from './email-store.js'

/**
 * The test support of the send-pipeline server tests: the composed server
 * harness (in-memory pair, fake ports, a recording mail port), the seeded
 * account/contacts/tags, and the answer accessors. Shared by
 * `email-send-module.test.ts` and `email-records-module.test.ts`.
 */

export const APP_VERSION = '0.0.0-test'
export const PASSWORD = 'hunter2'

export interface SentCall {
  config: MailServerConfig
  message: OutgoingMessage
}

/** The mail port that records sends; per-call script or deferred resolvers. */
export class RecordingMail implements MailPort {
  readonly sent: SentCall[] = []
  /** Resolvers of deferred sends, in call order (E7). */
  readonly pending: Array<(value: { messageId: string }) => void> = []
  private script: Array<() => Promise<{ messageId: string }>> = []
  private deferring = false

  /** Queue per-call behaviors; a shifted entry answers the next send. */
  scriptSends(...behaviors: Array<() => Promise<{ messageId: string }>>): void {
    this.script = [...behaviors]
  }

  /** Park every send on a resolver the test completes (E7). */
  deferSends(): void {
    this.deferring = true
  }

  testSmtp(): Promise<void> {
    return Promise.resolve()
  }

  testImap(): Promise<void> {
    return Promise.resolve()
  }

  listFolders(): Promise<string[]> {
    return Promise.resolve([])
  }

  collect(): Promise<void> {
    return Promise.resolve()
  }

  send(config: MailServerConfig, message: OutgoingMessage): Promise<{ messageId: string }> {
    this.sent.push({ config, message: { ...message, attachments: [...message.attachments] } })
    if (this.deferring) {
      return new Promise((resolve) => {
        this.pending.push(resolve)
      })
    }
    const behavior = this.script.shift()
    if (behavior !== undefined) return behavior()
    return Promise.resolve({ messageId: `id-${this.sent.length}` })
  }
}

export function base64Secrets(): SecretPort {
  return {
    seal: async (plain) => Buffer.from(plain, 'utf8').toString('base64'),
    open: async (sealed) => Buffer.from(sealed, 'base64').toString('utf8'),
  }
}

export const ACCOUNT = {
  id: 1,
  displayName: 'Sender',
  email: 'sender@x.com',
  passwordSealed: Buffer.from(PASSWORD, 'utf8').toString('base64'),
  smtp: { host: 'smtp.x.com', port: 465, security: 'ssl' as const, timeoutSeconds: 30, skipCertVerify: false },
  imap: null,
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
}

export interface Harness {
  client: Client
  store: FakeStorePort
  fs: FakeFsPort
  clock: FakeClock
  mail: RecordingMail
  call(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>
}

/** The seed callback shape the harness takes. */
export type SeedFn = (store: FakeStorePort, fs: FakeFsPort, secrets: SecretPort) => Promise<void>

export async function harness(
  input: {
    seed?: SeedFn
    bootstrap?: boolean
    clock?: FakeClock
  } = {},
): Promise<Harness> {
  const store = new FakeStorePort()
  const fs = new FakeFsPort()
  const clock = input.clock ?? new FakeClock()
  const secrets = base64Secrets()
  const mail = new RecordingMail()
  await input.seed?.(store, fs, secrets)
  const options: EmailBuiltinOptions = {
    modules: [createEmailSendModule(), createEmailRecordsModule()],
    ...(input.bootstrap === true ? { bootstrap: [sendBootstrap] } : {}),
    mail,
    secrets,
    fs,
    store,
    clock,
    logger: new FakeLogger(),
    resolveWorkspaceRoot: async () => '/workspace',
    uiHtml: '<!doctype html><html><body>email</body></html>',
    appVersion: APP_VERSION,
  }
  const definition = createEmailBuiltinDefinition(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'email-send-test', version: APP_VERSION })
  await client.connect(clientTransport)
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
    (await client.callTool({ name, arguments: args })) as unknown as Record<string, unknown>
  return { client, store, fs, clock, mail, call }
}

/** Indirection-free seed: the account plus its sealed password. */
export async function seedAccount(store: FakeStorePort, fs: FakeFsPort, secrets: SecretPort): Promise<void> {
  await store.set(MAIL_ACCOUNTS_KEY, [{ ...ACCOUNT, passwordSealed: await secrets.seal(PASSWORD) }])
}

/** Account plus the two-member `Members` tag: two planned messages. */
export const seedMembers = async (store: FakeStorePort, fs: FakeFsPort, secrets: SecretPort): Promise<void> => {
  await seedAccount(store, fs, secrets)
  await store.set(MAIL_TAGS_KEY, [{ id: 1, name: 'Members' }])
  await store.set(MAIL_CONTACTS_KEY, [
    { id: 1, email: 'alice@x.com', nickname: 'Alice', notes: null, tagIds: [1], createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 2, email: 'bob@x.com', nickname: 'Bob', notes: null, tagIds: [1], createdAt: '2026-01-01T00:00:00.000Z' },
  ])
}

/** Lets pending microtasks (the delivery loop's awaits) run to completion. */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export function textAt(result: Record<string, unknown>): string {
  const content = result['content']
  if (!Array.isArray(content)) return ''
  const block = content[0]
  return typeof block === 'object' && block !== null ? String((block as Record<string, unknown>)['text'] ?? '') : ''
}

export function structuredOf(result: Record<string, unknown>): Record<string, unknown> {
  const structured = result['structuredContent']
  return typeof structured === 'object' && structured !== null && !Array.isArray(structured)
    ? (structured as Record<string, unknown>)
    : {}
}

export async function storedSends(store: FakeStorePort): Promise<Array<Record<string, unknown>>> {
  const document = await store.get(MAIL_SENDS_KEY)
  return Array.isArray(document) ? (document as Array<Record<string, unknown>>) : []
}

export async function storedLogs(store: FakeStorePort): Promise<Array<Record<string, unknown>>> {
  const document = await store.get(MAIL_SENT_LOG_KEY)
  return Array.isArray(document) ? (document as Array<Record<string, unknown>>) : []
}

/** One direct single prepare; answers the confirmation id. */
export async function prepareSingle(h: Harness, extra: Record<string, unknown> = {}): Promise<string> {
  const result = await h.call('send_prepare', {
    mode: 'single',
    accountId: 1,
    subject: 'Hello',
    text: 'Body',
    to: ['a@x.com'],
    ...extra,
  })
  if (result['isError'] !== undefined) throw new Error(`prepare failed: ${textAt(result)}`)
  return String(structuredOf(result)['confirmationId'])
}
