import type { JsonValue } from '@infinia/v2-protocol'
import {
  buildLessonRequest,
  buildLessonsRequest,
  buildProgressRequest,
  normalizePasskey,
  parseLearningConfig,
  parseLesson,
  parseLessons,
  parseProgress,
  type LearningConfig,
  type LessonTarget,
  type NormalizedPasskey,
} from '@infinia/v2-agent'
import {
  LearningError,
  type Clock,
  type LearningPort,
  type Logger,
  type SecretPort,
  type StorePort,
} from '@infinia/v2-protocol'

import {
  configClear,
  configGet,
  configSave,
  lesson,
  lessons,
  passkeyClear,
  passkeySet,
  parseArguments,
  progress,
  LEARNING_TOOLS,
  LearningToolError,
} from './learning-tools.js'

/**
 * The tool handlers of the built-in `learning` server (specs/happylearning
 * R4–R14): the four local config/PASSKEY tools over the host `StorePort` —
 * the configuration text under `learning.config`, the PASSKEY only sealed
 * under `learning.passkey` (R7) — and the three read tools that build their
 * request through the engine and parse the response through it. A read
 * without a usable configuration or PASSKEY answers
 * `LEARNING_NOT_CONFIGURED`; a sealed value that cannot be opened counts as
 * a missing PASSKEY, never a crash.
 */

/** The host KV document holding the configuration JSON text (R4, no secrets). */
export const LEARNING_CONFIG_KEY = 'learning.config'

/** The host KV document holding the sealed PASSKEY (R7). */
export const LEARNING_PASSKEY_KEY = 'learning.passkey'

/** Everything a learning tool handler may touch, built fresh per call. */
export interface LearningToolContext {
  store: StorePort
  /** Sealed PASSKEY storage (specs/happylearning 自定决策). */
  secrets: SecretPort
  /** The platform transport (one assembled request per read tool). */
  learning: LearningPort
  /** Injectable time (`updatedAt` stamp, the `_t` query parameter). */
  clock: Clock
  /** The host logger. */
  logger: Logger
}

/** The stored text of one host KV document field; null when missing or wrong-shaped. */
async function readStoredField(store: StorePort, key: string, field: string): Promise<string | null> {
  let stored: JsonValue | null
  try {
    stored = await store.get(key)
  } catch {
    return null
  }
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return null
  const value = (stored as Record<string, unknown>)[field]
  return typeof value === 'string' && value !== '' ? value : null
}

/** `LEARNING_NOT_CONFIGURED` with the piece that is missing (R16). */
function notConfigured(reason: string): LearningError {
  return new LearningError('LEARNING_NOT_CONFIGURED', `learning is not configured: ${reason}`)
}

/** The parsed configuration; a missing or unparseable stored text refuses the read (R4/R16). */
async function requireConfig(ctx: LearningToolContext): Promise<LearningConfig> {
  const text = await readStoredField(ctx.store, LEARNING_CONFIG_KEY, 'content')
  if (text === null) {
    throw notConfigured('no learning config is stored; save one from the Learning App first')
  }
  try {
    return parseLearningConfig(text)
  } catch (error) {
    ctx.logger.warn('the stored learning config does not parse', {
      error: error instanceof Error ? error.message : String(error),
    })
    throw notConfigured('the stored learning config does not parse; save it again from the Learning App')
  }
}

/** The normalized PASSKEY from its sealed storage; missing or unopenable refuses the read (R7/R16). */
async function requirePasskey(ctx: LearningToolContext): Promise<NormalizedPasskey> {
  const sealed = await readStoredField(ctx.store, LEARNING_PASSKEY_KEY, 'sealed')
  if (sealed === null) {
    throw notConfigured('the learning PASSKEY is missing; paste a fresh one from the browser first')
  }
  let cookie: string
  try {
    cookie = await ctx.secrets.open(sealed)
  } catch {
    throw notConfigured('the stored learning PASSKEY cannot be opened; paste a fresh one from the browser first')
  }
  return normalizePasskey(cookie)
}

// --- the four local tools (R4/R5) --------------------------------------------

async function saveConfig(ctx: LearningToolContext, args: { configJson: string }): Promise<Record<string, unknown>> {
  const config = parseLearningConfig(args.configJson)
  await ctx.store.set(LEARNING_CONFIG_KEY, { content: args.configJson })
  return {
    baseUrl: config.baseUrl,
    lessonTypes: {
      major: config.lessonType.MajorSubject,
      elective: config.lessonType.ElectiveSubject,
    },
  }
}

async function getConfig(ctx: LearningToolContext): Promise<Record<string, unknown>> {
  const passkeyConfigured = (await readStoredField(ctx.store, LEARNING_PASSKEY_KEY, 'sealed')) !== null
  const text = await readStoredField(ctx.store, LEARNING_CONFIG_KEY, 'content')
  if (text === null) return { configured: false, baseUrl: null, passkeyConfigured }
  try {
    return { configured: true, baseUrl: parseLearningConfig(text).baseUrl, passkeyConfigured }
  } catch (error) {
    ctx.logger.warn('the stored learning config does not parse; reporting unconfigured', {
      error: error instanceof Error ? error.message : String(error),
    })
    return { configured: false, baseUrl: null, passkeyConfigured }
  }
}

async function clearConfig(ctx: LearningToolContext): Promise<Record<string, unknown>> {
  await ctx.store.delete(LEARNING_CONFIG_KEY)
  // R4: clearing the configuration clears the PASSKEY with it.
  await ctx.store.delete(LEARNING_PASSKEY_KEY)
  return { cleared: true }
}

async function setPasskey(ctx: LearningToolContext, args: { passkey: string }): Promise<Record<string, unknown>> {
  // R5: validate BEFORE sealing, so a PASSKEY without its token is never stored.
  const passkey = normalizePasskey(args.passkey)
  let sealed: string
  try {
    sealed = await ctx.secrets.seal(passkey.cookie)
  } catch {
    throw notConfigured('the PASSKEY could not be sealed on this machine')
  }
  await ctx.store.set(LEARNING_PASSKEY_KEY, { sealed })
  return { passkeyConfigured: true }
}

async function clearPasskey(ctx: LearningToolContext): Promise<Record<string, unknown>> {
  await ctx.store.delete(LEARNING_PASSKEY_KEY)
  return { passkeyConfigured: false }
}

// --- the three read tools (R8–R14) -------------------------------------------

/** The `updatedAt` stamp the App renders: the parse epoch as an ISO timestamp. */
function isoTime(epochMs: number): string {
  return new Date(epochMs).toISOString()
}

async function readProgress(ctx: LearningToolContext, signal: AbortSignal): Promise<Record<string, unknown>> {
  const config = await requireConfig(ctx)
  const passkey = await requirePasskey(ctx)
  const response = await ctx.learning.fetch(buildProgressRequest(config, passkey), signal)
  const parsed = parseProgress(response, { now: ctx.clock.now() })
  return { ...parsed, updatedAt: isoTime(parsed.updatedAt) }
}

async function readLessons(
  ctx: LearningToolContext,
  args: { kind: 'major' | 'elective'; page: number },
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const config = await requireConfig(ctx)
  const passkey = await requirePasskey(ctx)
  const response = await ctx.learning.fetch(
    buildLessonsRequest(config, passkey, args.kind, args.page, { now: ctx.clock.now() }),
    signal,
  )
  return { ...parseLessons(response, args.kind) }
}

async function readLesson(
  ctx: LearningToolContext,
  args: { lessonId: number; businessId?: number | undefined; businessType: 1 | 64 },
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const config = await requireConfig(ctx)
  const passkey = await requirePasskey(ctx)
  const target: LessonTarget = { lessonId: args.lessonId, businessType: args.businessType }
  if (args.businessId !== undefined) target.businessId = args.businessId
  const response = await ctx.learning.fetch(buildLessonRequest(config, passkey, target, { now: ctx.clock.now() }), signal)
  return { ...parseLesson(response) }
}

/**
 * Dispatches one parsed call (specs/happylearning 接口 table): the name is
 * known (the server shell refuses unknown names), the arguments already
 * passed the strict envelope, and every failure surfaces as the coded
 * `LearningError` / `LearningToolError` the shell wraps into the error answer.
 */
export async function handleLearningTool(
  ctx: LearningToolContext,
  name: string,
  rawArguments: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!LEARNING_TOOLS.some((tool) => tool.name === name)) {
    throw new LearningToolError('INTERNAL_ERROR', `unknown learning tool: ${name}`)
  }
  switch (name) {
    case 'learning_config_save':
      return await saveConfig(ctx, parseArguments(configSave, rawArguments))
    case 'learning_config_get':
      parseArguments(configGet, rawArguments)
      return await getConfig(ctx)
    case 'learning_config_clear':
      parseArguments(configClear, rawArguments)
      return await clearConfig(ctx)
    case 'learning_passkey_set':
      return await setPasskey(ctx, parseArguments(passkeySet, rawArguments))
    case 'learning_passkey_clear':
      parseArguments(passkeyClear, rawArguments)
      return await clearPasskey(ctx)
    case 'learning_progress':
      parseArguments(progress, rawArguments)
      return await readProgress(ctx, signal)
    case 'learning_lessons':
      return await readLessons(ctx, parseArguments(lessons, rawArguments), signal)
    case 'learning_lesson':
      return await readLesson(ctx, parseArguments(lesson, rawArguments), signal)
    default:
      throw new LearningToolError('INTERNAL_ERROR', `tool ${name} is not part of the learning server`)
  }
}
