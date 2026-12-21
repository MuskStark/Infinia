import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'

import { FakeClock, FakeLogger, FakeStorePort, FakeFsPort } from '@infinia/v2-protocol'
import type { MailPort, MailServerConfig, SecretPort } from '@infinia/v2-protocol'

import { createEmailBuiltinDefinition, type EmailBuiltinOptions } from './email-server.js'
import type { EmailToolModule } from './email-tools.js'

/**
 * Test support for the contacts-card module tests: the built-in `email`
 * server shell hosting the real modules over in-memory fakes — an in-memory
 * `StorePort`, a binary-safe in-memory `FsPort`, a recording `MailPort` and
 * a reversible `SecretPort`. The tests drive the server through the SDK
 * `Client`, exactly like a real host connection.
 */

const APP_VERSION = '0.0.0-test'

/** Recording `MailPort`: captures the connection-test configs, fails on demand. */
export class FakeMailPort implements MailPort {
  readonly smtpTests: MailServerConfig[] = []
  readonly imapTests: MailServerConfig[] = []
  failSmtp: Error | null = null
  failImap: Error | null = null

  async testSmtp(config: MailServerConfig): Promise<void> {
    this.smtpTests.push(config)
    if (this.failSmtp !== null) throw this.failSmtp
  }

  async testImap(config: MailServerConfig): Promise<void> {
    this.imapTests.push(config)
    if (this.failImap !== null) throw this.failImap
  }

  async send(): Promise<{ messageId: string }> {
    throw new Error('send is not part of the accounts card tests')
  }

  async listFolders(): Promise<string[]> {
    throw new Error('listFolders is not part of the accounts card tests')
  }

  async collect(): Promise<void> {
    throw new Error('collect is not part of the accounts card tests')
  }
}

/** Reversible `SecretPort` with an injectable open failure (the locked key file). */
export class FakeSecretPort implements SecretPort {
  private readonly plain = new Map<string, string>()
  failOpen = false

  async seal(plain: string): Promise<string> {
    const sealed = `sealed:${Buffer.from(plain, 'utf-8').toString('base64')}`
    this.plain.set(sealed, plain)
    return sealed
  }

  async open(sealed: string): Promise<string> {
    if (this.failOpen) throw new Error('credential key file is missing')
    const plain = this.plain.get(sealed)
    if (plain === undefined) throw new Error('unknown sealed value')
    return plain
  }
}

export interface EmailTestHarness {
  client: Client
  store: FakeStorePort
  fs: FakeFsPort
  mail: FakeMailPort
  secrets: FakeSecretPort
  clock: FakeClock
  call(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>
}

export interface HarnessOptions {
  /** Swap in a custom store (e.g. one that fails a chosen key's writes). */
  store?: FakeStorePort
  /** The workspace root resolver; `''` (the default) means "no session". */
  resolveWorkspaceRoot?: () => Promise<string>
}

/** Hosts `modules` on the built-in email shell and connects a test client. */
export async function harness(modules: EmailToolModule[], testOptions: HarnessOptions = {}): Promise<EmailTestHarness> {
  const store = testOptions.store ?? new FakeStorePort()
  const fs = new FakeFsPort()
  const mail = new FakeMailPort()
  const secrets = new FakeSecretPort()
  const clock = new FakeClock(1_000_000)
  const options: EmailBuiltinOptions = {
    modules,
    mail,
    secrets,
    fs,
    store,
    clock,
    logger: new FakeLogger(),
    resolveWorkspaceRoot: testOptions.resolveWorkspaceRoot ?? (async () => ''),
    uiHtml: '<!doctype html><html><body>email center</body></html>',
    appVersion: APP_VERSION,
  }
  const definition = createEmailBuiltinDefinition(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'email-modules-test', version: APP_VERSION })
  await client.connect(clientTransport)
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const result = await client.callTool({ name, arguments: args })
    return result as unknown as Record<string, unknown>
  }
  return { client, store, fs, mail, secrets, clock, call }
}

export async function closeHarness(harnessIn: EmailTestHarness): Promise<void> {
  await harnessIn.client.close()
}

const RAW_TOOLS_RESULT = z.object({ tools: z.array(z.record(z.string(), z.unknown())) })

/** The raw `tools/list` answer with the SDK's envelope stripped. */
export async function rawListTools(client: Client): Promise<Record<string, unknown>[]> {
  const result = await client.request({ method: 'tools/list', params: {} }, RAW_TOOLS_RESULT)
  return result.tools
}

/** The structured error payload of an error answer (`{error: {code, message}}`). */
export function errorPayload(result: Record<string, unknown>): { code: string; message: string } {
  expectIsError(result)
  const error = result['structuredContent'] as { error: { code: string; message: string } }
  return error.error
}

function expectIsError(result: Record<string, unknown>): void {
  if (result['isError'] !== true) {
    throw new Error(`expected an error answer, got: ${JSON.stringify(result['structuredContent'])}`)
  }
}

/** The first text block of an answer (the spec's text JSON). */
export function textAt(result: Record<string, unknown>): string {
  const content = result['content']
  if (!Array.isArray(content)) return ''
  const block = content[0]
  return typeof block === 'object' && block !== null ? String((block as Record<string, unknown>)['text'] ?? '') : ''
}

/** Minimal valid `account_save` arguments. */
export function accountArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    displayName: 'Work',
    email: 'user@example.com',
    password: 'hunter2',
    smtpHost: 'smtp.example.com',
    smtpPort: 465,
    smtpSecurity: 'ssl',
    ...overrides,
  }
}
