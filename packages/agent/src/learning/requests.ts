import type { LearningRequest } from '@infinia/v2-protocol'

import { resolveProfile, type LearningConfig } from './config.js'
import type { LessonKind } from './lessons.js'
import type { LearningNowOptions } from './parse.js'
import type { NormalizedPasskey } from './passkey.js'

/**
 * The three request builders (specs/happylearning R8/R11/R13 with the R6
 * token headers): each joins the configured interface URL onto the base,
 * appends its query parameters in the rule's order and merges the rule's
 * header profile with the dynamic R3 headers — the old interfaces carry
 * `M0biletoken`, the course interface `m0biletoken` (also URL-encoded in
 * the query) plus the fixed `ismobile`/`m0bile` headers.
 */

/** The fixed page size of the lesson list (specs/happylearning R11). */
export const LEARNING_LESSONS_PAGE_SIZE = 16

/** The token header of the old interface family (specs/happylearning R6). */
const OLD_TOKEN_HEADER = 'M0biletoken'

/** The token header of the course interface, also carried in the query string (specs/happylearning R6/R13). */
const COURSE_TOKEN_HEADER = 'm0biletoken'

/** The lesson-detail target (specs/happylearning R13): `businessType` 1 is elective, 64 is major. */
export interface LessonTarget {
  lessonId: number
  /** Defaults to the lessonId (R13). */
  businessId?: number
  /** Defaults to 1 (R13). */
  businessType?: 1 | 64
}

/** Joins a configured interface URL onto the base; absolute http(s) URLs stay as-is. */
function resolveUrl(config: LearningConfig, target: string): string {
  if (/^https?:\/\//i.test(target)) return target
  return target.startsWith('/') ? `${config.baseUrl}${target}` : `${config.baseUrl}/${target}`
}

/** Appends `key=value` pairs in order, joining with `?` or `&` as the URL already requires (R8); values are URL-encoded. */
function appendQuery(url: string, params: ReadonlyArray<readonly [string, string]>): string {
  if (params.length === 0) return url
  const joiner = url.includes('?') ? '&' : '?'
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
  return `${url}${joiner}${query}`
}

/**
 * Builds the progress request (specs/happylearning R8): POST to the
 * personInfo URL with `openSchedule=1` appended, an empty body (no `body`
 * field) and the `personInfoPost` profile merged with the R3 headers.
 */
export function buildProgressRequest(config: LearningConfig, passkey: NormalizedPasskey): LearningRequest {
  return {
    method: 'POST',
    url: appendQuery(resolveUrl(config, config.urls.personInfo), [['openSchedule', '1']]),
    headers: resolveProfile(config, 'personInfoPost', {
      cookie: passkey.cookie,
      tokenHeader: { [OLD_TOKEN_HEADER]: passkey.token },
    }),
  }
}

/**
 * Builds the lesson-list request (specs/happylearning R11): GET to the
 * lessonList URL with `_t`, `pageNumber`, `pageSize=16` and
 * `classHourTypes` appended in order, and the `mainSiteGet` profile merged
 * with the R3 headers. `page` starts at 1; the kind code comes from
 * `lessonType.MajorSubject` / `lessonType.ElectiveSubject`.
 */
export function buildLessonsRequest(
  config: LearningConfig,
  passkey: NormalizedPasskey,
  kind: LessonKind,
  page: number,
  options?: LearningNowOptions,
): LearningRequest {
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError(`page must be an integer >= 1, got ${String(page)}`)
  }
  const kindCode = kind === 'major' ? config.lessonType.MajorSubject : config.lessonType.ElectiveSubject
  const now = options?.now ?? Date.now()
  return {
    method: 'GET',
    url: appendQuery(resolveUrl(config, config.urls.lessonList), [
      ['_t', String(now)],
      ['pageNumber', String(page)],
      ['pageSize', String(LEARNING_LESSONS_PAGE_SIZE)],
      ['classHourTypes', kindCode],
    ]),
    headers: resolveProfile(config, 'mainSiteGet', {
      cookie: passkey.cookie,
      tokenHeader: { [OLD_TOKEN_HEADER]: passkey.token },
    }),
  }
}

/**
 * Builds the lesson-detail request (specs/happylearning R13): GET to the
 * lessonInfo URL with `_t`, the URL-encoded `m0biletoken`, `lessonId`,
 * `businessId` (defaulting to the lessonId) and `businesstype` (defaulting
 * to 1) appended in order; the headers are the `portalGet` profile merged
 * with the R3 headers plus the fixed course-interface headers
 * (`ismobile: false`, `m0bile: pc`). `lessonId` must be a positive integer.
 */
export function buildLessonRequest(
  config: LearningConfig,
  passkey: NormalizedPasskey,
  target: LessonTarget,
  options?: LearningNowOptions,
): LearningRequest {
  if (!Number.isInteger(target.lessonId) || target.lessonId <= 0) {
    throw new RangeError(`lessonId must be an integer > 0, got ${String(target.lessonId)}`)
  }
  const businessId = target.businessId ?? target.lessonId
  const businessType = target.businessType ?? 1
  if (businessType !== 1 && businessType !== 64) {
    throw new RangeError(`businessType must be 1 or 64, got ${String(businessType)}`)
  }
  const now = options?.now ?? Date.now()
  return {
    method: 'GET',
    url: appendQuery(resolveUrl(config, config.urls.lessonInfo), [
      ['_t', String(now)],
      [COURSE_TOKEN_HEADER, passkey.token],
      ['lessonId', String(target.lessonId)],
      ['businessId', String(businessId)],
      ['businesstype', String(businessType)],
    ]),
    headers: {
      ...resolveProfile(config, 'portalGet', {
        cookie: passkey.cookie,
        tokenHeader: { [COURSE_TOKEN_HEADER]: passkey.token },
      }),
      ismobile: 'false',
      m0bile: 'pc',
    },
  }
}
