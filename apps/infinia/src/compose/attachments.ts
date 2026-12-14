import type { FsPort, StorePort, TurnAttachment } from '@infinia/v2-protocol'

import type { AttachmentLoader, LoadedAttachment, LoadedMention } from '@infinia/v2-agent'

/**
 * Attachment/mention expansion for the composition root (S-01 R24/R25, wiring
 * card): attachments resolve through the upload metadata record persisted in
 * the `StorePort` (`upload/<id>`) plus the durable bytes of the upload store
 * (read through the workspace `FsPort.readBytes` against the uploads
 * directory); `@` mentions read workspace files through `FsPort.readFile`.
 * Textual media types decode as UTF-8 text, images carry base64 `data`;
 * everything is capped at `maxBytes` with the `truncated` marker. The loader
 * never throws per item — failures land in `error` as English notes.
 */

/** Error `code` the filesystem port rejects missing files with. */
const NOT_FOUND = 'NOT_FOUND'

/** The `StorePort` key prefix the upload service persists metadata under. */
const UPLOAD_RECORD_PREFIX = 'upload/'

export interface AttachmentLoaderWiring {
  /** Workspace/filesystem port; `root` = uploads directory for attachments. */
  fs: FsPort
  /** Session store; the upload metadata records live in its KV half. */
  store: StorePort
  /** Directory the upload bytes are stored under (`<dataDir>/uploads`). */
  uploadsDir: string
  /** Root mentions resolve against; `null` = unbound workspace. */
  workspaceRoot: string | null
  /**
   * specs/projects R4 (card P2): per-session mention root — the session's
   * project directory, else the live host binding. Takes precedence over
   * `workspaceRoot`; `null`/'' resolution falls back to it.
   */
  sessionRoot?: (sessionId: string) => Promise<string>
}

interface UploadRecord {
  name: string
  mediaType: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function codeOf(error: unknown): string | undefined {
  if (isRecord(error) && typeof error['code'] === 'string') return error['code']
  return undefined
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Textual media types decode as text; everything else stays bytes-only. */
function isTextual(mediaType: string): boolean {
  return mediaType.startsWith('text/') || mediaType.endsWith('json') || mediaType.endsWith('xml')
}

async function recordOf(store: StorePort, attachmentId: string): Promise<UploadRecord> {
  const raw = await store.get(`${UPLOAD_RECORD_PREFIX}${attachmentId}`)
  if (!isRecord(raw) || typeof raw['name'] !== 'string' || typeof raw['mediaType'] !== 'string') {
    throw new Error(`upload '${attachmentId}' has not been uploaded`)
  }
  return { name: raw['name'], mediaType: raw['mediaType'] }
}

async function readUpload(
  wiring: AttachmentLoaderWiring,
  attachment: TurnAttachment,
  maxBytes: number,
): Promise<LoadedAttachment> {
  const id = typeof attachment === 'string' ? attachment : attachment.id
  const record = await recordOf(wiring.store, id)
  let bytes
  try {
    bytes = await wiring.fs.readBytes(wiring.uploadsDir, id, { maxBytes })
  } catch (error) {
    if (codeOf(error) === NOT_FOUND) {
      throw new Error(`upload '${id}' bytes are missing from the upload store`)
    }
    throw error
  }
  if (record.mediaType.startsWith('image/')) {
    return {
      name: record.name,
      mediaType: record.mediaType,
      text: null,
      data: Buffer.from(bytes.bytes).toString('base64'),
      truncated: bytes.truncated,
      error: null,
    }
  }
  if (!isTextual(record.mediaType)) {
    return {
      name: record.name,
      mediaType: record.mediaType,
      text: null,
      data: null,
      truncated: bytes.truncated,
      error: `unsupported media type ${record.mediaType}`,
    }
  }
  return {
    name: record.name,
    mediaType: record.mediaType,
    text: new TextDecoder().decode(bytes.bytes),
    data: null,
    truncated: bytes.truncated,
    error: null,
  }
}

/** The composition-root loader wired over the upload store and the workspace. */
export function createAttachmentLoader(wiring: AttachmentLoaderWiring): AttachmentLoader {
  return {
    async loadAttachment(attachment, maxBytes): Promise<LoadedAttachment> {
      const id = typeof attachment === 'string' ? attachment : attachment.id
      const name = typeof attachment === 'string' ? attachment : (attachment.name ?? id)
      try {
        return await readUpload(wiring, attachment, maxBytes)
      } catch (error) {
        return {
          name,
          mediaType: 'application/octet-stream',
          text: null,
          data: null,
          truncated: false,
          error: reasonOf(error),
        }
      }
    },

    async readMention(path, maxBytes, sessionId): Promise<LoadedMention> {
      // specs/projects R4 (card P2): the session's own project directory when
      // it has one, else the host binding (R8 legacy behaviour).
      const sessionRoot = sessionId === undefined ? null : await wiring.sessionRoot?.(sessionId)
      const root = sessionRoot ?? wiring.workspaceRoot
      if (root === null || root === '') {
        return { path, text: null, truncated: false, error: 'no workspace root is bound' }
      }
      try {
        const read = await wiring.fs.readFile(root, path, { maxBytes })
        if (read.binary) {
          return { path, text: null, truncated: read.truncated, error: 'file is binary' }
        }
        return { path, text: read.content, truncated: read.truncated, error: null }
      } catch (error) {
        if (codeOf(error) === NOT_FOUND) {
          return { path, text: null, truncated: false, error: `no such file: ${path}` }
        }
        return { path, text: null, truncated: false, error: reasonOf(error) }
      }
    },
  }
}
