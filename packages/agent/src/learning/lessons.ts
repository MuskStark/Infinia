import { LearningError, type LearningResponse } from '@infinia/v2-protocol'

import { learningErrorFromResponse } from './errors.js'
import {
  asRecord,
  foldedGet,
  nameOr,
  numberOr,
  optionalNumber,
  parseJsonBody,
  parsePlaytime,
  rejectUnlessCourseStatusOk,
  rejectUnlessOldStatusOk,
} from './parse.js'

/**
 * The lesson-list and lesson-detail responses (specs/happylearning
 * R12/R14): the list page of the old interface family and the course
 * detail of the course interface with its nested `coursewareVO` records.
 */

/** The course kind a list page was requested for (specs/happylearning R11); the codes live in `lessonType`. */
export type LessonKind = 'major' | 'elective'

/** One row of the lesson list (specs/happylearning R12). */
export interface LessonItem {
  lessonId: number
  name: string
  classHour: number
  isOnline: number | null
  isPassed: number | null
}

/** One parsed list page (specs/happylearning R12 + the 接口 table); the metadata echoes the platform's values. */
export interface LessonPage {
  kind: LessonKind
  page: number | null
  pageSize: number | null
  totalCount: number | null
  items: LessonItem[]
}

/** One courseware row of the lesson detail (specs/happylearning R14). */
export interface CoursewareRow {
  coursewareId: number
  name: string
  durationSeconds: number | null
  learnedSeconds: number | null
  progress: number | null
  passed: number | null
}

/** The parsed lesson detail (specs/happylearning R14). */
export interface LessonDetail {
  lessonId: number
  name: string
  classHour: number
  progress: number | null
  passed: number | null
  coursewares: CoursewareRow[]
}

/**
 * Parses the lessonList response (specs/happylearning R12): the HTTP layer
 * classified first (R16), then the old-version status rule (R9), then each
 * `data.list` row — rows without a positive `lessonId` are dropped, the
 * name falls back to `Lesson <id>`, `classHour` reads 0 when missing and
 * `isOnline`/`isPassed` read null when missing. A missing `data.list` reads
 * as an empty page, as do the missing page metadata fields.
 */
export function parseLessons(response: LearningResponse, kind: LessonKind): LessonPage {
  const httpError = learningErrorFromResponse(response)
  if (httpError !== null) throw httpError
  const payload = parseJsonBody(response)
  rejectUnlessOldStatusOk(payload)
  const data = asRecord(foldedGet(asRecord(payload), 'data'))
  const list = data === null ? undefined : foldedGet(data, 'list')
  const rows = Array.isArray(list) ? list : []
  const items: LessonItem[] = []
  for (const row of rows) {
    const record = asRecord(row)
    if (record === null) continue
    const lessonId = optionalNumber(foldedGet(record, 'lessonId'))
    if (lessonId === null || lessonId <= 0) continue
    items.push({
      lessonId,
      name: nameOr(foldedGet(record, 'name'), `Lesson ${lessonId}`),
      classHour: numberOr(foldedGet(record, 'classhour'), 0),
      isOnline: optionalNumber(foldedGet(record, 'isonline')),
      isPassed: optionalNumber(foldedGet(record, 'ispass')),
    })
  }
  return {
    kind,
    page: data === null ? null : optionalNumber(foldedGet(data, 'pageNumber')),
    pageSize: data === null ? null : optionalNumber(foldedGet(data, 'pageSize')),
    totalCount: data === null ? null : optionalNumber(foldedGet(data, 'totalCount')),
    items,
  }
}

/**
 * Parses the lessonInfo response (specs/happylearning R14): the HTTP layer
 * classified first (R16), then the body `status` must be present and
 * exactly 200 (else PLATFORM_REJECTED with the platform msg). The lesson
 * facts come from `data.lessonDetailVO` — absent, or without a positive
 * `lessonId`, is PROGRESS_MISSING — the lesson progress and passed flag sit
 * on `data`, and each `data.userLearnCourseWareVOList` row becomes a
 * courseware row: rows without a positive `coursewareId` are dropped, the
 * name and duration come from the nested `coursewareVO` (name falling back
 * to `Courseware <id>`, the duration through {@link parsePlaytime}), and
 * the learned-seconds, progress and passed fields read null when missing.
 * A missing coursewares list reads as no rows.
 */
export function parseLesson(response: LearningResponse): LessonDetail {
  const httpError = learningErrorFromResponse(response)
  if (httpError !== null) throw httpError
  const payload = parseJsonBody(response)
  rejectUnlessCourseStatusOk(payload)
  const data = asRecord(foldedGet(asRecord(payload), 'data'))
  const detail = data === null ? null : asRecord(foldedGet(data, 'lessonDetailVO'))
  const lessonId = detail === null ? null : optionalNumber(foldedGet(detail, 'lessonId'))
  if (detail === null || lessonId === null || lessonId <= 0) {
    throw new LearningError('PROGRESS_MISSING', 'learning platform response has no data.lessonDetailVO lesson record')
  }
  const list = foldedGet(data, 'userLearnCourseWareVOList')
  const rows = Array.isArray(list) ? list : []
  const coursewares: CoursewareRow[] = []
  for (const row of rows) {
    const record = asRecord(row)
    if (record === null) continue
    const coursewareVo = asRecord(foldedGet(record, 'coursewareVO'))
    const rowId = optionalNumber(foldedGet(record, 'coursewareId'))
    const nestedId = coursewareVo === null ? null : optionalNumber(foldedGet(coursewareVo, 'coursewareId'))
    const coursewareId = rowId ?? nestedId
    if (coursewareId === null || coursewareId <= 0) continue
    coursewares.push({
      coursewareId,
      name: nameOr(coursewareVo === null ? undefined : foldedGet(coursewareVo, 'name'), `Courseware ${coursewareId}`),
      durationSeconds: coursewareVo === null ? null : parsePlaytime(foldedGet(coursewareVo, 'playtimeformat')),
      learnedSeconds: optionalNumber(foldedGet(record, 'exitplaytime')),
      progress: optionalNumber(foldedGet(record, 'learnprogress')),
      passed: optionalNumber(foldedGet(record, 'passed')),
    })
  }
  return {
    lessonId,
    name: nameOr(foldedGet(detail, 'name'), `Lesson ${lessonId}`),
    classHour: numberOr(foldedGet(detail, 'classhour'), 0),
    progress: optionalNumber(foldedGet(data, 'learnprogress')),
    passed: optionalNumber(foldedGet(data, 'passed')),
    coursewares,
  }
}
