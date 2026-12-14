import type { MemoryExtractionScope } from '@infinia/v2-protocol'

/**
 * Automatic memory extraction core (specs/memory/SPEC.md R12, card C29): the
 * prompt builder, the tolerant answer parser and the dedupe/cap policy. The
 * model call itself is the host's job — it arrives through the injected
 * {@link MemoryExtractorPort}; this module does no I/O and never touches the
 * store (the host persists accepted facts through `MemoryService`, R11/R14).
 */

/** The four fact kinds the extraction prompt may return (R12). */
export const ExtractedFactTypes = ['user', 'feedback', 'project', 'reference'] as const
export type ExtractedFactType = (typeof ExtractedFactTypes)[number]

/** One extracted fact before storage; `name` is the dedupe key (R14). */
export interface ExtractedFact {
  type: ExtractedFactType
  name: string
  text: string
}

/**
 * The model seam (R12/R13): the host answers one prompt with one plain-text
 * model response (a single no-tools `ChatPort.stream` request). Errors and
 * aborts propagate — the caller decides they are non-fatal (R11).
 */
export interface MemoryExtractorPort {
  summarize(prompt: string, signal: AbortSignal): Promise<string>
}

/** Transcript budget inside the prompt (R12); overflow keeps the head. */
export const EXTRACTION_TRANSCRIPT_MAX_CHARS = 24_000
/** Facts returned per extraction, after validation and dedupe (R12). */
export const EXTRACTION_MAX_FACTS = 5
/** Entry text must stay within the R1 shape, so facts are clamped to it. */
export const EXTRACTION_FACT_TEXT_MAX_CHARS = 2_000
/** Name slug budget the prompt asks for (R12); normalization enforces it. */
export const EXTRACTION_NAME_MAX_CHARS = 40

/** A legal target scope: the session domain never extracts (R12/E20). */
export type ExtractionScope = MemoryExtractionScope | 'session'

export interface ExtractMemoriesInput {
  /** Owning session (recorded by the host's ledger, unused in the prompt). */
  sessionId: string
  /** Last-turn transcript: user inputs + assistant finals, no tool output. */
  transcript: string
  /** Storage scope; `"session"` short-circuits to `[]` without a model call. */
  scope: ExtractionScope
  /** Known entry names of the same scope; matches skip the fact (R12/E17). */
  existing: readonly string[]
}

/** Kebab-case slug: lowercase, non-`[a-z0-9]` runs fold to one dash. */
export function normalizeFactName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, EXTRACTION_NAME_MAX_CHARS)
    .replace(/-+$/g, '')
}

/** The fixed extraction prompt (R12/E14): transcript in, strict JSON out. */
export function buildExtractionPrompt(transcript: string): string {
  const clipped =
    transcript.length > EXTRACTION_TRANSCRIPT_MAX_CHARS
      ? `${transcript.slice(0, EXTRACTION_TRANSCRIPT_MAX_CHARS)}\n... (transcript truncated)`
      : transcript
  return [
    'You extract durable memories from one finished conversation turn. Below is the transcript of that turn: the user\'s inputs followed by the assistant\'s final answers. Tool output is not included.',
    '',
    '<transcript>',
    clipped,
    '</transcript>',
    '',
    'Decide which facts are worth remembering across sessions. Return a strict JSON array of at most 5 objects, one per fact, each with exactly these fields:',
    '- "type": one of "user" (facts the USER stated about themselves), "feedback" (the user\'s preferences or corrections about how the assistant should work), "project" (the project\'s goals or constraints), "reference" (URLs or file paths worth returning to).',
    '- "name": a short kebab-case slug, at most 40 characters.',
    '- "text": the fact as one complete English sentence.',
    '',
    'Only durable facts qualify: skip small talk, transient state and anything already recorded. Never invent facts. Return [] when there is nothing worth remembering. Answer with the JSON array only — no prose, no markdown fences.',
  ].join('\n')
}

/**
 * Tolerant JSON extraction (R12/E16): the whole answer, then the slice from
 * the first `[` to the last `]` (prose/fence wrappers). Anything else → null.
 */
function parseAnswer(text: string): unknown {
  const trimmed = text.trim()
  if (trimmed === '') return null
  try {
    return JSON.parse(trimmed) as unknown
  } catch {
    // fall through to the bracket slice
  }
  const start = trimmed.indexOf('[')
  const end = trimmed.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as unknown
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFactType(value: string): value is ExtractedFactType {
  return (ExtractedFactTypes as readonly string[]).includes(value)
}

/** Validates one raw answer item (R12/E19): shape, known type, usable name/text. */
function factOf(raw: unknown): ExtractedFact | null {
  if (!isRecord(raw)) return null
  const { type, name, text } = raw
  if (typeof type !== 'string' || !isFactType(type)) return null
  if (typeof name !== 'string' || typeof text !== 'string') return null
  const cleanName = normalizeFactName(name)
  const cleanText = text.trim().slice(0, EXTRACTION_FACT_TEXT_MAX_CHARS)
  if (cleanName === '' || cleanText === '') return null
  return { type, name: cleanName, text: cleanText }
}

/**
 * One extraction run (R12): build the prompt, call the port once, parse the
 * answer tolerantly, drop invalid entries, dedupe by normalized name against
 * `existing` and within the batch, cap at five. A `"session"` scope never
 * reaches the port (E20); an unparsable answer is `[]`, never a throw.
 */
export async function extractMemories(
  input: ExtractMemoriesInput,
  extractor: MemoryExtractorPort,
  signal: AbortSignal = new AbortController().signal,
): Promise<readonly ExtractedFact[]> {
  if (input.scope === 'session') return []
  const answer = await extractor.summarize(buildExtractionPrompt(input.transcript), signal)
  const parsed = parseAnswer(answer)
  if (!Array.isArray(parsed)) return []
  const taken = new Set<string>()
  for (const name of input.existing) taken.add(normalizeFactName(name))
  const facts: ExtractedFact[] = []
  for (const raw of parsed) {
    const fact = factOf(raw)
    if (fact === null) continue
    if (taken.has(fact.name)) continue
    taken.add(fact.name)
    facts.push(fact)
    if (facts.length >= EXTRACTION_MAX_FACTS) break
  }
  return facts
}
