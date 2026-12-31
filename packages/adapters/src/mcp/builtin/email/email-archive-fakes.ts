/// <reference types="node" />

import { FakeStorePort } from '@infinia/v2-protocol'
import type {
  CollectedMessage,
  CollectedMeta,
  CollectRange,
  FileBytesReadResult,
  FileReadResult,
  FileStat,
  FsEntry,
  FsPort,
  FsReadOptions,
  FsWriteResult,
  JsonValue,
  MailPort,
  MailServerConfig,
  SecretPort,
} from '@infinia/v2-protocol'

import { AdapterError } from '../../../errors.js'
import type { AccountRecord } from './email-types.js'

/**
 * The in-memory fakes of the archive module's tests (specs/mail R25–R29, E15
 * –E17): a bytes-backed `FsPort` with rename/remove and write-failure
 * injection, a store that fails one key on demand (E17's metadata-write
 * failure), a seal/open secret box, a scripted `MailPort` whose `collect`
 * yields the messages of one folder or hangs until abort, and account/message
 * builders. The excel card keeps the same kind of test helpers next to the
 * code it drives.
 */

/** Port-style failure with a machine-readable code (mirrors PortError). */
class FakeArchiveFsError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(`${code}: ${message}`)
    this.name = 'FakeArchiveFsError'
    this.code = code
  }
}

const SEPARATOR = '\u0000'

/** Normalises a relative path lexically (`.`, empty segments, `..`). */
function joinPath(segments: string[]): string {
  const out: string[] = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (out.length === 0) throw new FakeArchiveFsError('PATH_OUTSIDE_ROOT', 'path escapes the root')
      out.pop()
      continue
    }
    out.push(segment)
  }
  return out.length === 0 ? '.' : out.join('/')
}

export class FakeArchiveFs implements FsPort {
  /** Every `writeBytes`/`rename`/`remove` target, in call order. */
  readonly calls: string[] = []
  /** Final (post-rename) paths written and not removed — test introspection. */
  private readonly files = new Map<string, Uint8Array>()

  /** Relative paths whose `writeBytes` rejects (per-message failure tests). */
  readonly failWritesFor = new Set<string>()

  private key(root: string, rel: string): string {
    return `${root}${SEPARATOR}${rel}`
  }

  private resolve(root: string, path: string): string {
    void root
    return joinPath(path.split('/'))
  }

  /** Whether the file (or directory tree) exists under `root`. */
  exists(root: string, path: string): boolean {
    const rel = this.resolve(root, path)
    const prefix = `${this.key(root, rel)}/`
    if (this.files.has(this.key(root, rel))) return true
    for (const key of this.files.keys()) {
      if (key.startsWith(prefix)) return true
    }
    return false
  }

  /** Every stored file's relative path under `root`. */
  storedPaths(root: string): string[] {
    const rootPrefix = `${root}${SEPARATOR}`
    return [...this.files.keys()]
      .filter((key) => key.startsWith(rootPrefix))
      .map((key) => key.slice(rootPrefix.length))
      .sort()
  }

  bytes(root: string, path: string): Uint8Array | undefined {
    return this.files.get(this.key(root, this.resolve(root, path)))
  }

  async readFile(root: string, path: string, options?: FsReadOptions): Promise<FileReadResult> {
    const bytes = this.bytes(root, path)
    if (bytes === undefined) throw new FakeArchiveFsError('NOT_FOUND', `'${path}' does not exist`)
    const content = new TextDecoder().decode(bytes)
    const size = bytes.byteLength
    if (options?.maxBytes !== undefined && size > options.maxBytes) {
      return { content: content.slice(0, options.maxBytes), binary: false, truncated: true, size }
    }
    return { content, binary: false, truncated: false, size }
  }

  async readBytes(root: string, path: string, options?: FsReadOptions): Promise<FileBytesReadResult> {
    const bytes = this.bytes(root, path)
    if (bytes === undefined) throw new FakeArchiveFsError('NOT_FOUND', `'${path}' does not exist`)
    const size = bytes.byteLength
    if (options?.maxBytes !== undefined && size > options.maxBytes) {
      return { bytes: bytes.slice(0, options.maxBytes), truncated: true, size }
    }
    return { bytes, truncated: false, size }
  }

  async writeFile(): Promise<FsWriteResult> {
    throw new Error('not implemented: the archive card writes bytes')
  }

  async writeBytes(root: string, path: string, bytes: Uint8Array): Promise<FsWriteResult> {
    const rel = this.resolve(root, path)
    this.calls.push(`write ${rel}`)
    // An entry matches the final path or its `.tmp-<uuid>` temporary —
    // "writes destined for this file fail" (the per-message failure test).
    const doomed = [...this.failWritesFor].some((entry) => rel === entry || rel.startsWith(`${entry}.tmp-`))
    if (doomed) throw new FakeArchiveFsError('WRITE_FAILED', `cannot write '${rel}'`)
    this.files.set(this.key(root, rel), bytes)
    return { bytesWritten: bytes.byteLength }
  }

  async listDir(root: string, path: string): Promise<FsEntry[]> {
    const rel = this.resolve(root, path)
    const prefix = rel === '.' ? '' : `${rel}/`
    const rootPrefix = `${root}${SEPARATOR}`
    const children = new Map<string, FsEntry>()
    for (const [key, bytes] of this.files) {
      if (!key.startsWith(rootPrefix)) continue
      const owned = key.slice(rootPrefix.length)
      if (!owned.startsWith(prefix)) continue
      const name = owned.slice(prefix.length)
      if (name === '' || name.includes('/')) continue
      children.set(name, { name, kind: 'file', size: bytes.byteLength })
    }
    return [...children.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  async stat(root: string, path: string): Promise<FileStat | null> {
    const bytes = this.bytes(root, path)
    return bytes === undefined ? null : { kind: 'file', size: bytes.byteLength }
  }

  async normalize(root: string, path: string): Promise<string> {
    void root
    return this.resolve(root, path)
  }

  async rename(root: string, from: string, to: string): Promise<void> {
    const fromRel = this.resolve(root, from)
    const toRel = this.resolve(root, to)
    const bytes = this.files.get(this.key(root, fromRel))
    if (bytes === undefined) throw new FakeArchiveFsError('NOT_FOUND', `'${from}' does not exist`)
    this.calls.push(`rename ${fromRel} -> ${toRel}`)
    this.files.delete(this.key(root, fromRel))
    this.files.set(this.key(root, toRel), bytes)
  }

  /** Exclusive hard-link publish (specs/qrsync R7): never replaces `to`. */
  async link(root: string, from: string, to: string): Promise<void> {
    const fromRel = this.resolve(root, from)
    const toRel = this.resolve(root, to)
    const bytes = this.files.get(this.key(root, fromRel))
    if (bytes === undefined) throw new FakeArchiveFsError('NOT_FOUND', `'${from}' does not exist`)
    if (this.files.has(this.key(root, toRel))) {
      throw new FakeArchiveFsError('ALREADY_EXISTS', `'${to}' already exists`)
    }
    this.calls.push(`link ${fromRel} -> ${toRel}`)
    this.files.set(this.key(root, toRel), bytes)
  }

  async remove(root: string, path: string): Promise<void> {
    const rel = this.resolve(root, path)
    const key = this.key(root, rel)
    if (!this.files.has(key)) throw new FakeArchiveFsError('NOT_FOUND', `'${path}' does not exist`)
    this.calls.push(`remove ${rel}`)
    this.files.delete(key)
  }
}

/** The E17 store: every key works except one, whose `set` always fails. */
export class FlakyStorePort extends FakeStorePort {
  constructor(private readonly failOnKey: string) {
    super()
  }

  async set(key: string, value: JsonValue): Promise<void> {
    if (key === this.failOnKey) throw new Error('store write failed')
    await super.set(key, value)
  }
}

/** Seal = `sealed:<plain>`; open reverses it and rejects foreign values. */
export class FakeSecretPort implements SecretPort {
  async seal(plain: string): Promise<string> {
    return `sealed:${plain}`
  }

  async open(sealed: string): Promise<string> {
    if (!sealed.startsWith('sealed:')) throw new Error('SECRET_LOCKED: not a sealed value')
    return sealed.slice('sealed:'.length)
  }
}

export interface FakeMailPortScript {
  /** The `listFolders` answer, or the error it rejects with. */
  folders?: string[]
  listFoldersError?: unknown
  /** The messages EVERY collect streams to the sink, in order. */
  messages?: CollectedMessage[]
  /** Per collect call: the next array is streamed once, then dropped (E16). */
  collectQueue?: CollectedMessage[][]
  /** Thrown after the messages are streamed (the transport error test). */
  collectError?: unknown
  /** Never stream: hang until the signal aborts (the cancel lifecycle test). */
  hangUntilAbort?: boolean
}

/** A scripted `MailPort`; every call's config and range is recorded. */
export class FakeArchiveMailPort implements MailPort {
  readonly listFoldersConfigs: MailServerConfig[] = []
  readonly collectCalls: Array<{ config: MailServerConfig; folder: string; range: CollectRange }> = []

  constructor(private readonly script: FakeMailPortScript) {}

  private abortedError(): AdapterError {
    return new AdapterError('ABORTED', 'the mail call was aborted')
  }

  async testSmtp(): Promise<void> {
    throw new Error('not implemented: testSmtp')
  }

  async send(): Promise<{ messageId: string }> {
    throw new Error('not implemented: send')
  }

  async testImap(): Promise<void> {
    throw new Error('not implemented: testImap')
  }

  async listFolders(config: MailServerConfig, signal?: AbortSignal): Promise<string[]> {
    if (signal?.aborted === true) throw this.abortedError()
    this.listFoldersConfigs.push(config)
    if (this.script.listFoldersError !== undefined) throw this.script.listFoldersError
    return [...(this.script.folders ?? [])]
  }

  async collect(
    config: MailServerConfig,
    folder: string,
    range: CollectRange,
    sink: (message: CollectedMessage) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<void> {
    if (signal?.aborted === true) throw this.abortedError()
    this.collectCalls.push({ config, folder, range })
    if (this.script.hangUntilAbort === true) {
      await new Promise<void>((_, reject) => {
        signal?.addEventListener('abort', () => reject(this.abortedError()), { once: true })
      })
      return
    }
    const scripted = this.script.collectQueue === undefined ? this.script.messages : this.script.collectQueue.shift()
    for (const message of scripted ?? []) {
      await sink(message)
    }
    if (this.script.collectError !== undefined) throw this.script.collectError
  }
}

/** One stored account, `passwordSealed` matching {@link FakeSecretPort}. */
export function accountRecord(id: number, withImap: boolean): AccountRecord {
  return {
    id,
    displayName: `Account ${id}`,
    email: `user${id}@example.com`,
    passwordSealed: 'sealed:app-password',
    smtp: { host: 'smtp.example.com', port: 465, security: 'ssl', timeoutSeconds: 30, skipCertVerify: false },
    imap: withImap
      ? { host: 'imap.example.com', port: 993, security: 'ssl', timeoutSeconds: 45, skipCertVerify: false }
      : null,
    isDefault: id === 1,
    createdAt: '2026-12-21T00:00:00.000Z',
  }
}

export function collectedMeta(overrides: Partial<CollectedMeta> = {}): CollectedMeta {
  return {
    subject: 'Hello',
    from: 'alice@example.com',
    recipients: { to: ['bob@example.com'], cc: [], bcc: [] },
    sentAt: 1700000000000,
    receivedAt: 1700000001000,
    hasAttachment: false,
    bodyPreview: 'Hi Bob',
    ...overrides,
  }
}

/** One scripted collected message with raw bytes derived from its uid. */
export function collectedMessage(uid: string, meta: CollectedMeta, internalDate: number | null = meta.receivedAt): CollectedMessage {
  return {
    uid,
    internalDate,
    raw: new TextEncoder().encode(`raw message ${uid}`),
    meta,
  }
}
