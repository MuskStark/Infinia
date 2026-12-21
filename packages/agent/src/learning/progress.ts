import { LearningError, type LearningResponse } from '@infinia/v2-protocol'

import { learningErrorFromResponse } from './errors.js'
import {
  type LearningNowOptions,
  asRecord,
  foldedGet,
  numberOr,
  optionalString,
  parseJsonBody,
  rejectUnlessOldStatusOk,
} from './parse.js'

/**
 * The progress response (specs/happylearning R8–R10): the personInfo answer
 * of the old interface family — folded field names, an optional `status`
 * field and the two study-hour records inside `data.periodDataRU`.
 */

/** The two progress cards (specs/happylearning R10); hours are platform numbers, `*Passed` the platform's own string. */
export interface Progress {
  majorTotal: number
  majorGoal: number
  majorPassed: string | null
  electiveTotal: number
  electiveGoal: number
  electivePassed: string | null
  /** Epoch milliseconds of the parse, from `options.now` (defaults to the wall clock). */
  updatedAt: number
}

/**
 * Parses the personInfo response (specs/happylearning R9/R10): the HTTP
 * layer is classified first (R16), then the old-version status rule applies
 * (R9: absent is success, present must be 200), then `data.periodDataRU`
 * must exist (PROGRESS_MISSING). Numbers read as 0 when missing; the
 * `ispass1`/`ispass2` strings stay the platform's own text and read as null
 * when missing.
 */
export function parseProgress(response: LearningResponse, options?: LearningNowOptions): Progress {
  const httpError = learningErrorFromResponse(response)
  if (httpError !== null) throw httpError
  const payload = parseJsonBody(response)
  rejectUnlessOldStatusOk(payload)
  const data = asRecord(foldedGet(asRecord(payload), 'data'))
  const period = asRecord(foldedGet(data, 'periodDataRU'))
  if (period === null) {
    throw new LearningError('PROGRESS_MISSING', 'learning platform response has no data.periodDataRU progress record')
  }
  return {
    majorTotal: numberOr(foldedGet(period, 'totalnum1'), 0),
    majorGoal: numberOr(foldedGet(period, 'requiredvalue1'), 0),
    majorPassed: optionalString(foldedGet(period, 'ispass1')),
    electiveTotal: numberOr(foldedGet(period, 'totalnum2'), 0),
    electiveGoal: numberOr(foldedGet(period, 'requiredvalue2'), 0),
    electivePassed: optionalString(foldedGet(period, 'ispass2')),
    updatedAt: options?.now ?? Date.now(),
  }
}
