import type { ChatMessage, ImagePart, TextPart, TurnAttachment, TurnInput } from '@infinia/v2-protocol'

/**
 * Attachment/mention expansion (S-01 R24–R26, 〔2026-12-03 补〕): when a turn
 * starts, its `attachments` and `@path` mentions are resolved into extra
 * content parts of the turn's first user message. The core never performs
 * I/O — the composition root injects an {@link AttachmentLoader} backed by
 * the upload store and the workspace filesystem. Every per-item failure
 * degrades to a one-line note in the request; an expansion failure never
 * fails the turn. `turn.started.input` keeps the raw input untouched.
 */

/** Default per-file cap passed to the loader (S-01 R24/R25 默认值). */
export const DEFAULT_MENTION_MAX_BYTES = 16_384

/** What the composition root resolves for one uploaded attachment. */
export interface LoadedAttachment {
  /** Display name (upload record name, or the bare id when unknown). */
  name: string
  /** Resolved media type (upload record, or `application/octet-stream`). */
  mediaType: string
  /** Decoded UTF-8 text for textual media types; `null` otherwise. */
  text: string | null
  /** Base64-encoded bytes for image media types; `null` otherwise. */
  data: string | null
  /** True when the loader already cut the payload at `maxBytes`. */
  truncated: boolean
  /** Human-readable reason when the upload could not be loaded at all. */
  error: string | null
}

/** What the composition root reads for one `@<workspace path>` mention. */
export interface LoadedMention {
  /** The workspace-relative path exactly as written after `@`. */
  path: string
  /** File text, already cut at `maxBytes` when `truncated` is true. */
  text: string | null
  truncated: boolean
  error: string | null
}

/**
 * The narrow input seam (S-01 R24/R25): two callbacks, implemented by the
 * composition root — attachments from the upload store (image bytes via
 * `FsPort.readBytes`), mentions via the workspace `FsPort.readFile`. The
 * core depends on nothing wider than this. specs/projects R4 (card P2):
 * `readMention` takes the session id so the host resolves `@workspace/path`
 * against the session's own root (the owning project's directory).
 */
export interface AttachmentLoader {
  loadAttachment(attachment: TurnAttachment, maxBytes: number): Promise<LoadedAttachment>
  readMention(path: string, maxBytes: number, sessionId?: string): Promise<LoadedMention>
}

function textualMediaType(mediaType: string): boolean {
  if (mediaType.startsWith('text/')) return true
  if (mediaType.endsWith('+json') || mediaType.endsWith('+xml') || mediaType.endsWith('+yaml')) return true
  return [
    'application/json',
    'application/xml',
    'application/yaml',
    'application/x-yaml',
    'application/javascript',
    'application/typescript',
  ].includes(mediaType)
}

function truncatedNote(label: string, maxBytes: number): string {
  return `\n[truncated: ${label} limited to ${maxBytes} bytes]`
}

/** One expanded attachment → zero or more content parts (S-01 R24). */
async function attachmentParts(
  attachment: TurnAttachment,
  loader: AttachmentLoader,
  maxBytes: number,
): Promise<(TextPart | ImagePart)[]> {
  // When the loader itself fails, the best available label is the
  // attachment's own name, falling back to the bare id.
  const fallbackName = typeof attachment === 'string' ? attachment : (attachment.name ?? attachment.id)
  let loaded: LoadedAttachment
  try {
    loaded = await loader.loadAttachment(attachment, maxBytes)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return [{ type: 'text', text: `[attachment: ${fallbackName} unavailable: ${reason}]` }]
  }
  if (loaded.error !== null) {
    return [{ type: 'text', text: `[attachment: ${loaded.name} unavailable: ${loaded.error}]` }]
  }
  if (loaded.mediaType.startsWith('image/')) {
    if (loaded.data === null) {
      return [{ type: 'text', text: `[attachment: ${loaded.name} unavailable: image bytes unavailable]` }]
    }
    return [
      { type: 'text', text: `[attachment: ${loaded.name}]` },
      { type: 'image', mediaType: loaded.mediaType, data: loaded.data },
    ]
  }
  if (textualMediaType(loaded.mediaType)) {
    if (loaded.text === null) {
      return [{ type: 'text', text: `[attachment: ${loaded.name} unavailable: text unavailable]` }]
    }
    const suffix = loaded.truncated ? truncatedNote(loaded.name, maxBytes) : ''
    return [{ type: 'text', text: `[attachment: ${loaded.name}]\n${loaded.text}${suffix}` }]
  }
  return [
    {
      type: 'text',
      text: `[attachment: ${loaded.name} unavailable: unsupported media type ${loaded.mediaType}]`,
    },
  ]
}

/** One expanded `@` mention → zero or one content part (S-01 R25). */
async function mentionPart(
  mention: string,
  loader: AttachmentLoader,
  maxBytes: number,
  sessionId: string | undefined,
): Promise<TextPart | null> {
  if (!mention.startsWith('@')) return null
  const body = mention.slice(1)
  // Skill reference (`/<name>`): skills have no spec yet — ignored (R25).
  if (body.startsWith('/') || body.length === 0) return null
  const path = body.startsWith('file:') ? body.slice('file:'.length) : body
  if (path.length === 0) return null
  let loaded: LoadedMention
  try {
    loaded = await loader.readMention(path, maxBytes, sessionId)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { type: 'text', text: `[mentioned file: ${path} unavailable: ${reason}]` }
  }
  if (loaded.error !== null) {
    return { type: 'text', text: `[mentioned file: ${loaded.path} unavailable: ${loaded.error}]` }
  }
  const suffix = loaded.truncated ? truncatedNote(loaded.path, maxBytes) : ''
  return { type: 'text', text: `[mentioned file: ${loaded.path}]\n${loaded.text ?? ''}${suffix}` }
}

/**
 * 〔2026-12-30 补 · 安全审查, specs/turn R42 补〕the provenance marker on the
 * appended user message: written ONLY for a notification-origin turn (the
 * background-task completion wake); a user turn's message stays byte-identical
 * to before. Request assembly strips the marker — providers never see it.
 */
export function withTurnOrigin(message: ChatMessage, input: TurnInput): ChatMessage {
  if (input.origin !== 'notification' || message.role !== 'user') return message
  return { ...message, origin: 'notification' }
}

/**
 * The turn's first user message (S-01 R2/R24/R25): the input text first,
 * then one block per attachment and per `@` mention, in input order. With no
 * loader wired the message is the plain text bubble (the historical shape).
 * `sessionId` rides along for the per-session mention root (specs/projects
 * R4, card P2). Never throws — loader failures degrade to note lines.
 */
export async function buildUserMessage(
  input: TurnInput,
  loader: AttachmentLoader | undefined,
  maxBytes: number,
  sessionId?: string,
): Promise<ChatMessage> {
  const content: (TextPart | ImagePart)[] = [{ type: 'text', text: input.text }]
  if (loader === undefined) return withTurnOrigin({ role: 'user', content }, input)
  for (const attachment of input.attachments ?? []) {
    content.push(...(await attachmentParts(attachment, loader, maxBytes)))
  }
  for (const mention of input.mentions ?? []) {
    const part = await mentionPart(mention, loader, maxBytes, sessionId)
    if (part !== null) content.push(part)
  }
  return withTurnOrigin({ role: 'user', content }, input)
}
