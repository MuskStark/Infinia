/**
 * Learning domain engine (specs/happylearning S-29, R1–R16): the pure rules
 * of the read-only Learning Progress server — config validation (R1/R2),
 * PASSKEY normalization (R5), request construction (R6/R8/R11/R13), response
 * parsing (R9/R10/R12/R14/R15), token redaction (R7) and error
 * classification (R16). No I/O of any kind: the HTTP round-trip arrives
 * through protocol's `LearningPort`, and the adapters package provides its
 * fetch implementation; the built-in MCP server lives in the adapters layer.
 */

export {
  LEARNING_DEFAULT_ACCEPT,
  LEARNING_PROFILE_CHAIN_MAX_DEPTH,
  parseLearningConfig,
  resolveProfile,
} from './config.js'
export type { LearningConfig, LearningDynamicHeaders, LearningProfileTable } from './config.js'

export { normalizePasskey, LEARNING_TOKEN_COOKIE_NAME } from './passkey.js'
export type { NormalizedPasskey } from './passkey.js'

export { LEARNING_LESSONS_PAGE_SIZE, buildLessonRequest, buildLessonsRequest, buildProgressRequest } from './requests.js'
export type { LessonTarget } from './requests.js'

export { parsePlaytime, redact } from './parse.js'
export type { LearningNowOptions } from './parse.js'

export { parseProgress } from './progress.js'
export type { Progress } from './progress.js'

export { parseLesson, parseLessons } from './lessons.js'
export type { CoursewareRow, LessonDetail, LessonItem, LessonKind, LessonPage } from './lessons.js'

export { LearningError, LearningErrorCodes, learningErrorFromResponse } from './errors.js'
export type { LearningErrorCode } from './errors.js'
