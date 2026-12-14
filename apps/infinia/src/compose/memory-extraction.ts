import type { ChatPort, ChatRequest, Event, Logger, SettingsDocument, StorePort } from '@infinia/v2-protocol'

import { MemoryExtractionScheduler, MemoryService, normalizeFactName } from '@infinia/v2-agent'
import type {
  ChatResolution,
  ExtractedFact,
  ExtractionScope,
  MemoryExtractorPort,
} from '@infinia/v2-agent'

/**
 * Host memory-extraction wiring (specs/memory/SPEC.md R11/R13/R14, card C29):
 * the composition-root half of automatic extraction. The model seam is ONE
 * plain-text `ChatPort.stream` request per extraction (no tools, fixed
 * system prompt, 800 output tokens) against the session's resolved model;
 * the last-turn transcript is rebuilt from the session log frames; the
 * dedupe-name ledger lives in the shared `StorePort` beside the memory
 * entries; accepted facts are stored through the SAME `MemoryService` the
 * API and the prompt block read. Trigger source: the shared event bus's
 * terminal turn frames — the scheduler owns the completed-only / once-per-
 * turn / background / queue policy (specs/memory R11).
 */

/** Fixed system prompt of the extraction request (R13). */
export const EXTRACTION_SYSTEM_PROMPT =
  'You extract durable facts from one finished conversation turn for long-term memory. Answer with a strict JSON array only — no prose, no markdown fences.'

/** Output budget of the extraction request (R13). */
export const EXTRACTION_MAX_OUTPUT_TOKENS = 800

/** Ledger key family (R14); outside every entry scope prefix. */
export const EXTRACTION_LEDGER_PREFIX = 'memory/extracted-names/'
/** Ledger capacity: oldest names fall off (R14). */
export const EXTRACTION_LEDGER_MAX_NAMES = 500

/**
 * The extraction port over one chat resolution (R13): a single request with
 * the fixed system prompt, the extraction prompt as the user message, no
 * tools and a bounded output; the answer is the concatenated text deltas.
 */
export function chatMemoryExtractorPort(resolveChat: () => Promise<ChatPort>): MemoryExtractorPort {
  return {
    async summarize(prompt: string, signal: AbortSignal): Promise<string> {
      const port = await resolveChat()
      const request: ChatRequest = {
        messages: [
          { role: 'system', content: [{ type: 'text', text: EXTRACTION_SYSTEM_PROMPT }] },
          { role: 'user', content: [{ type: 'text', text: prompt }] },
        ],
        maxOutputTokens: EXTRACTION_MAX_OUTPUT_TOKENS,
      }
      let text = ''
      for await (const event of port.stream(request, signal)) {
        if (event.type === 'text.delta') text += event.delta
      }
      return text
    },
  }
}

/**
 * The last-turn transcript (R11/R12): the turn's user inputs (`turn.started`
 * payloads — the initial start plus any steer boundaries) and the assistant's
 * final text messages, in log order. Tool frames and other turns never enter.
 */
export function turnTranscript(frames: readonly Event[], turnId: string): string {
  const lines: string[] = []
  const drafts = new Map<string, string>()
  for (const frame of frames) {
    if (frame.turnId !== turnId) continue
    if (frame.type === 'turn.started') {
      const text = frame.payload.input?.text.trim() ?? ''
      if (text !== '') lines.push(`User: ${text}`)
    } else if (frame.type === 'message.delta' && frame.payload.part === 'text') {
      drafts.set(frame.payload.messageId, (drafts.get(frame.payload.messageId) ?? '') + frame.payload.text)
    } else if (frame.type === 'message.completed' && frame.payload.part === 'text') {
      const text = (drafts.get(frame.payload.messageId) ?? '').trim()
      drafts.delete(frame.payload.messageId)
      if (text !== '') lines.push(`Assistant: ${text}`)
    }
  }
  return lines.join('\n')
}

/** Ledger key of one scope (R14): project keys follow the bound root. */
export function extractionLedgerKey(scope: 'project' | 'global', workspaceRoot: string | null): string {
  return scope === 'global'
    ? `${EXTRACTION_LEDGER_PREFIX}global`
    : `${EXTRACTION_LEDGER_PREFIX}project/${encodeURIComponent(workspaceRoot ?? '')}`
}

/** Reads the stored names; corrupt or absent values read as empty (R14). */
export async function readExtractionNames(store: StorePort, key: string): Promise<readonly string[]> {
  const stored = await store.get(key)
  if (!Array.isArray(stored)) return []
  return stored.filter((name): name is string => typeof name === 'string')
}

/** Appends normalized, deduped names, keeping the newest within the cap (R14). */
export async function appendExtractionNames(
  store: StorePort,
  key: string,
  names: readonly string[],
): Promise<void> {
  const fresh: string[] = []
  for (const name of names) {
    const normalized = normalizeFactName(name)
    if (normalized !== '') fresh.push(normalized)
  }
  if (fresh.length === 0) return
  const current = await readExtractionNames(store, key)
  const seen = new Set(current)
  const next = [...current]
  for (const name of fresh) {
    if (seen.has(name)) continue
    seen.add(name)
    next.push(name)
  }
  await store.set(key, next.slice(-EXTRACTION_LEDGER_MAX_NAMES))
}

/**
 * Structural seams so the wiring test can substitute tiny doubles; the
 * composition root passes the real services, which satisfy these shapes.
 */
export interface MemoryExtractionWiring {
  /** Terminal-turn frames; the composition root passes `bus.subscribe`. */
  bus: { subscribe(handler: (event: Event) => void): () => void }
  /** The session-log store: transcript frames + the name ledger. */
  store: StorePort
  /** The SAME entry service the API routes and the prompt block read. */
  memory: Pick<MemoryService, 'create'>
  /** Fresh settings read per extraction (specs/settings R32). */
  settings: { get(): Promise<SettingsDocument> }
  /** Model resolution for the extraction request (R13). */
  providers: { resolveChat(model: string | null | undefined): Promise<ChatResolution> }
  /** The session's own model id (`null` = resolution falls to the default). */
  sessions: { get(sessionId: string): { model: string | null } }
  /**
   * The 快速模型 role (specs/settings R43): when set, extraction runs on it
   * instead of the session's own model.
   */
  quickModel?: () => string | null
  /** Current workspace binding, for the project ledger key + entries. */
  workspaceService: { get(): Promise<{ rootPath: string | null }> }
  /**
   * specs/projects R4 (card P2): per-session project root — the owning
   * project's directory (else the live binding). Takes precedence over
   * `workspaceService` for the ledger key and the stored entries.
   */
  rootForSession?: (sessionId: string) => Promise<string>
  logger?: Logger | undefined
}

export interface WiredMemoryExtraction {
  scheduler: MemoryExtractionScheduler
  /** Unsubscribes from the bus (tests, graceful shutdown). */
  dispose(): void
}

/** Wires the extraction scheduler onto the bus's terminal turn frames. */
export function wireMemoryExtraction(wiring: MemoryExtractionWiring): WiredMemoryExtraction {
  // specs/projects R4 (card P2): a project session keys its project-scope
  // extraction (ledger + entries) on ITS directory; legacy sessions keep the
  // live binding (the pre-projects behaviour).
  const rootOf = async (sessionId: string): Promise<string | null> => {
    if (wiring.rootForSession !== undefined) {
      const root = await wiring.rootForSession(sessionId)
      if (root !== '') return root
    }
    return (await wiring.workspaceService.get()).rootPath
  }
  const scheduler = new MemoryExtractionScheduler({
    extractor: (sessionId) =>
      chatMemoryExtractorPort(async () => {
        // specs/settings R43: the 快速模型 role first; else the session's own model.
        let model: string | null = wiring.quickModel?.() ?? null
        if (model === null) {
          try {
            model = wiring.sessions.get(sessionId).model
          } catch {
            model = null
          }
        }
        const resolved = await wiring.providers.resolveChat(model)
        if ('error' in resolved) {
          throw new Error(`memory extraction has no model: ${resolved.message}`)
        }
        return resolved.port
      }),
    settings: async () => (await wiring.settings.get()).memory,
    transcript: async (sessionId, turnId) =>
      turnTranscript(await wiring.store.read(sessionId), turnId),
    existing: async (scope, sessionId) =>
      scope === 'session'
        ? []
        : readExtractionNames(
            wiring.store,
            extractionLedgerKey(scope, await rootOf(sessionId)),
          ),
    store: async (facts: readonly ExtractedFact[], scope: ExtractionScope, sessionId: string) => {
      // R12: the session domain never auto-extracts; the setting cannot
      // select it, so this is a defensive no-op only.
      if (scope === 'session') return
      const root = await rootOf(sessionId)
      // Entries go through the existing service (R11): API + prompt block.
      // specs/projects R4 (card P2): project entries of a project session are
      // stored under the session's own project directory.
      for (const fact of facts) await wiring.memory.create({ text: fact.text, scope }, root ?? undefined)
      // Names last: a failed create leaves the ledger untouched, so the next
      // turn can still extract and store the fact (best effort, R11/R14).
      await appendExtractionNames(
        wiring.store,
        extractionLedgerKey(scope, root),
        facts.map((fact) => fact.name),
      )
    },
    ...(wiring.logger === undefined ? {} : { logger: wiring.logger }),
  })
  const unsubscribe = wiring.bus.subscribe((event) => {
    // Session-terminal frames always carry the turn id; the nullable envelope
    // type also covers global events, which never schedule extraction.
    if (event.turnId === null) return
    if (event.type === 'turn.completed') {
      scheduler.onTurnTerminal({ sessionId: event.sessionId, turnId: event.turnId, status: 'completed' })
    } else if (event.type === 'turn.failed') {
      scheduler.onTurnTerminal({ sessionId: event.sessionId, turnId: event.turnId, status: 'failed' })
    } else if (event.type === 'turn.cancelled') {
      scheduler.onTurnTerminal({ sessionId: event.sessionId, turnId: event.turnId, status: 'cancelled' })
    }
  })
  return { scheduler, dispose: unsubscribe }
}
