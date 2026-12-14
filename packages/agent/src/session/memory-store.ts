import { EventSchema, PortError } from '@infinia/v2-protocol'

import type {
  Event,
  JsonValue,
  StoreCopyOptions,
  StorePort,
  StoreReadOptions,
  SessionEventInput,
} from '@infinia/v2-protocol'

/**
 * In-memory `StorePort` that models the S-04 file semantics faithfully so the
 * session tests exercise the real corrupt-line behaviour (R7/R7a): each
 * session is a JSONL text buffer, one frame per `\n`-terminated line, plus a
 * per-session seq counter that survives truncation (R4) and deletion (R21).
 * Unlike the protocol's `FakeStorePort` — which keeps frames as parsed
 * objects and plants corruption via `seedCorruptLine` — this double stores
 * the raw JSONL text, and `read` validates every complete line against
 * `EventSchema`, throwing `SESSION_LOG_CORRUPT` with the offending line
 * number (E13).
 */
export class MemoryLineStore implements StorePort {
  private readonly kv = new Map<string, JsonValue>()
  /** JSONL buffers; may end in a partial (newline-less) line after a crash. */
  private readonly buffers = new Map<string, string>()
  /** Durable per-session seq counters, independent of the retained frames. */
  private readonly counters = new Map<string, number>()

  // --- key-value ------------------------------------------------------------

  async get(key: string): Promise<JsonValue | null> {
    return this.kv.get(key) ?? null
  }

  async set(key: string, value: JsonValue): Promise<void> {
    this.kv.set(key, value)
  }

  async delete(key: string): Promise<boolean> {
    return this.kv.delete(key)
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.kv.keys()].filter((key) => key.startsWith(prefix)).sort()
  }

  // --- session log ----------------------------------------------------------

  async append(sessionId: string, event: SessionEventInput): Promise<number> {
    const buffer = this.buffers.get(sessionId) ?? ''
    const seq = (this.counters.get(sessionId) ?? 0) + 1
    // R7a/E14: an appending writer overwrites a trailing half-line.
    const newline = buffer.lastIndexOf('\n')
    const base = newline === -1 ? '' : buffer.slice(0, newline + 1)
    const frame: Event = { ...event, seq }
    this.buffers.set(sessionId, `${base}${JSON.stringify(frame)}\n`)
    this.counters.set(sessionId, seq)
    return seq
  }

  async read(sessionId: string, options?: StoreReadOptions): Promise<Event[]> {
    const afterSeq = options?.afterSeq ?? 0
    return this.parse(sessionId).filter((frame) => frame.seq > afterSeq)
  }

  async truncate(sessionId: string, throughSeq: number): Promise<void> {
    const frames = this.parse(sessionId)
    const kept = frames.filter((frame) => frame.seq <= throughSeq)
    this.buffers.set(sessionId, serialize(kept))
    // R4/E7: truncation must not rewind the counter.
  }

  async copy(
    fromSessionId: string,
    toSessionId: string,
    options?: StoreCopyOptions,
  ): Promise<number> {
    if (this.buffers.has(toSessionId)) {
      throw new PortError('SESSION_LOG_EXISTS', `target log '${toSessionId}' already exists`)
    }
    const throughSeq = options?.throughSeq ?? Number.POSITIVE_INFINITY
    const copied = this.parse(fromSessionId)
      .filter((frame) => frame.seq <= throughSeq)
      .map((frame) => ({ ...frame, sessionId: toSessionId }))
    this.buffers.set(toSessionId, serialize(copied))
    const last = copied[copied.length - 1]
    if (last !== undefined) this.counters.set(toSessionId, last.seq)
    return copied.length
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.buffers.delete(sessionId)
    this.counters.delete(sessionId)
  }

  async listSessions(): Promise<string[]> {
    return [...this.buffers.keys()].sort()
  }

  // --- test hooks -----------------------------------------------------------

  /** Raw JSONL buffer of a session (may end in a partial line). */
  rawLog(sessionId: string): string {
    return this.buffers.get(sessionId) ?? ''
  }

  /** Overwrite the raw buffer, e.g. to plant a corrupt or partial line. */
  seedRaw(sessionId: string, raw: string): void {
    this.buffers.set(sessionId, raw)
    // Re-sync the counter with the complete, valid prefix so appends after a
    // seeded fixture continue from the highest retained seq. Invalid lines
    // are tolerated here — planting corrupt fixtures must not throw.
    let max = this.counters.get(sessionId) ?? 0
    const lines = this.completeLines(raw)
    for (const line of lines) {
      try {
        const checked = EventSchema.safeParse(JSON.parse(line) as unknown)
        if (checked.success && checked.data.seq > max) max = checked.data.seq
      } catch {
        // Corrupt fixture line: skip it for counter purposes.
      }
    }
    this.counters.set(sessionId, max)
  }

  // --- internals ------------------------------------------------------------

  /** Complete lines only; a trailing newline-less half-line is dropped (R7a). */
  private completeLines(buffer: string): string[] {
    const last = buffer.lastIndexOf('\n')
    if (last === -1) return []
    return buffer.slice(0, last + 1).split('\n').filter((line) => line.length > 0)
  }

  private parse(sessionId: string): Event[] {
    const lines = this.completeLines(this.buffers.get(sessionId) ?? '')
    const frames: Event[] = []
    for (let i = 0; i < lines.length; i++) {
      const checked = EventSchema.safeParse(parseOrThrow(lines[i] as string, i + 1))
      if (!checked.success) {
        throw new PortError('SESSION_LOG_CORRUPT', `invalid frame at line ${i + 1}`)
      }
      frames.push(checked.data)
    }
    return frames
  }
}

function parseOrThrow(line: string, lineNumber: number): unknown {
  try {
    return JSON.parse(line) as unknown
  } catch {
    throw new PortError('SESSION_LOG_CORRUPT', `invalid frame at line ${lineNumber}`)
  }
}

function serialize(frames: Event[]): string {
  if (frames.length === 0) return ''
  return `${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`
}
