/** Shared App types: locales, the two lesson kinds, and the narrowed views the
 * components render. Narrowing is tolerant on purpose — a field the platform
 * left out stays `null` / `0` instead of crashing the view (R9/R10/R12/R14). */

export type Locale = 'zh' | 'en'

/** R11: the course-list kind; the wire code comes from the config's lessonType. */
export type LessonKind = 'major' | 'elective'

/** R13: 选修 = 1, 专业 = 64. */
export type BusinessType = 1 | 64

/** R4: what `learning_config_get` answers, minus any secret. */
export interface ConfigStatusView {
  readonly configured: boolean
  readonly baseUrl: string
  readonly passkeyConfigured: boolean
}

/** R10: one row per course kind; the `*Passed` strings are the platform's own words. */
export interface ProgressView {
  readonly majorTotal: number
  readonly majorGoal: number
  readonly majorPassed: string | null
  readonly electiveTotal: number
  readonly electiveGoal: number
  readonly electivePassed: string | null
  readonly updatedAt: string
}

/** R12: one row of the course list; `isPassed` is whatever the platform sent. */
export interface LessonView {
  readonly lessonId: number
  readonly name: string
  readonly classHour: number
  readonly isOnline: number | string | boolean | null
  readonly isPassed: number | string | boolean | null
}

/** R12: the `learning_lessons` answer with `null`s where the platform said nothing. */
export interface LessonsPageView {
  readonly kind: LessonKind
  readonly page: number
  readonly pageSize: number | null
  readonly totalCount: number | null
  readonly items: readonly LessonView[]
}

/** R14: one courseware row; seconds and progress stay `null` when missing. */
export interface CoursewareView {
  readonly coursewareId: number
  readonly name: string
  readonly durationSeconds: number | null
  readonly learnedSeconds: number | null
  readonly progress: number | null
  readonly passed: number | string | boolean | null
}

/** R14: the `learning_lesson` answer — the lesson plus its coursewares, flat. */
export interface LessonDetailView {
  readonly lessonId: number
  readonly name: string
  readonly classHour: number
  readonly progress: number | null
  readonly passed: number | string | boolean | null
  readonly coursewares: readonly CoursewareView[]
}

/** Narrows `learning_config_get` (R4). */
export function asConfigStatus(data: Record<string, unknown>): ConfigStatusView {
  return {
    configured: data['configured'] === true,
    baseUrl: typeof data['baseUrl'] === 'string' ? data['baseUrl'] : '',
    passkeyConfigured: data['passkeyConfigured'] === true,
  }
}

/** Narrows `learning_progress` (R10); numbers the platform left out read as 0. */
export function asProgress(data: Record<string, unknown>): ProgressView {
  return {
    majorTotal: numberOf(data['majorTotal']),
    majorGoal: numberOf(data['majorGoal']),
    majorPassed: stringOrNull(data['majorPassed']),
    electiveTotal: numberOf(data['electiveTotal']),
    electiveGoal: numberOf(data['electiveGoal']),
    electivePassed: stringOrNull(data['electivePassed']),
    updatedAt: typeof data['updatedAt'] === 'string' ? data['updatedAt'] : '',
  }
}

/** Narrows `learning_lessons` (R12); rows without a positive id are dropped there. */
export function asLessonsPage(data: Record<string, unknown>): LessonsPageView {
  const raw = data['items']
  const items = Array.isArray(raw) ? raw.filter(isRecord).map(lessonOf) : []
  return {
    kind: data['kind'] === 'elective' ? 'elective' : 'major',
    page: numberOf(data['page'], 1),
    pageSize: numberOrNull(data['pageSize']),
    totalCount: numberOrNull(data['totalCount']),
    items,
  }
}

/** Narrows `learning_lesson` (R14). */
export function asLessonDetail(data: Record<string, unknown>): LessonDetailView {
  const raw = data['coursewares']
  const coursewares = Array.isArray(raw) ? raw.filter(isRecord).map(coursewareOf) : []
  const lessonId = numberOf(data['lessonId'])
  return {
    lessonId,
    name: textOf(data['name'], `Lesson ${lessonId}`),
    classHour: numberOf(data['classHour']),
    progress: numberOrNull(data['progress']),
    passed: passValue(data['passed']),
    coursewares,
  }
}

function lessonOf(value: Record<string, unknown>): LessonView {
  const lessonId = numberOf(value['lessonId'])
  return {
    lessonId,
    name: textOf(value['name'], `Lesson ${lessonId}`),
    classHour: numberOf(value['classHour']),
    isOnline: passValue(value['isOnline']),
    isPassed: passValue(value['isPassed']),
  }
}

function coursewareOf(value: Record<string, unknown>): CoursewareView {
  const coursewareId = numberOf(value['coursewareId'])
  return {
    coursewareId,
    name: textOf(value['name'], `Courseware ${coursewareId}`),
    durationSeconds: numberOrNull(value['durationSeconds']),
    learnedSeconds: numberOrNull(value['learnedSeconds']),
    progress: numberOrNull(value['progress']),
    passed: passValue(value['passed']),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function numberOf(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

/** Names the platform may leave out fall back to the id-based label (R12/R14). */
function textOf(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

/** `ispass` / `passed` / `isonline` arrive as numbers, strings or booleans; anything else is absent. */
function passValue(value: unknown): number | string | boolean | null {
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
  return null
}
