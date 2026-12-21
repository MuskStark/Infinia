import { LearningError, type LearningResponse } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { parseLesson } from './lessons.js'

/**
 * The course-detail response rules (specs/happylearning R14 with the R15
 * duration format): the status must be exactly 200, `data.lessonDetailVO`
 * carries the lesson facts, the nested `coursewareVO` carries the coursewares
 * name and duration, and rows without a positive coursewareId are dropped.
 */

function responseOf(body: string, status = 200): LearningResponse {
  return { status, headers: {}, body }
}

function learningErrorOf(fn: () => unknown): LearningError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(LearningError)
    return error as LearningError
  }
  throw new Error('expected the function to throw a LearningError')
}

const DETAIL_BODY = JSON.stringify({
  status: 200,
  data: {
    lessonDetailVO: { lessonId: 101, name: '安全生产第一课', classhour: 1.5 },
    learnprogress: 40,
    passed: 0,
    userLearnCourseWareVOList: [
      {
        coursewareId: 9001,
        coursewareVO: { name: '第一讲', playtimeformat: '0:37:00' },
        exitplaytime: 600,
        learnprogress: 27,
        passed: 0,
      },
      {
        coursewareId: 9002,
        coursewareVO: { name: '第二讲', playtimeformat: '1:01:01' },
        exitplaytime: null,
        learnprogress: null,
        passed: null,
      },
    ],
  },
})

describe('parseLesson (R14)', () => {
  it('maps the lesson facts and the nested courseware rows', () => {
    const detail = parseLesson(responseOf(DETAIL_BODY))
    expect(detail).toEqual({
      lessonId: 101,
      name: '安全生产第一课',
      classHour: 1.5,
      progress: 40,
      passed: 0,
      coursewares: [
        {
          coursewareId: 9001,
          name: '第一讲',
          durationSeconds: 2220,
          learnedSeconds: 600,
          progress: 27,
          passed: 0,
        },
        {
          coursewareId: 9002,
          name: '第二讲',
          durationSeconds: 3661,
          learnedSeconds: null,
          progress: null,
          passed: null,
        },
      ],
    })
  })

  it('rejects a status that is not exactly 200 — including an absent one (R14)', () => {
    const absent = learningErrorOf(() => parseLesson(responseOf('{"data":{"lessonDetailVO":{"lessonId":101}}}')))
    expect(absent.code).toBe('PLATFORM_REJECTED')

    const rejected = learningErrorOf(() => parseLesson(responseOf('{"status":403,"msg":"no access"}')))
    expect(rejected.code).toBe('PLATFORM_REJECTED')
    expect(rejected.message).toContain('403')
    expect(rejected.message).toContain('no access')
  })

  it('throws PROGRESS_MISSING when data.lessonDetailVO or its lessonId is absent', () => {
    for (const body of ['{"status":200}', '{"status":200,"data":{}}', '{"status":200,"data":{"lessonDetailVO":{}}}', '{"status":200,"data":{"lessonDetailVO":{"lessonId":0}}}']) {
      const error = learningErrorOf(() => parseLesson(responseOf(body)))
      expect(error.code).toBe('PROGRESS_MISSING')
    }
  })

  it('falls back to `Lesson <id>` and to `Courseware <id>` for missing names (R14)', () => {
    const body = JSON.stringify({
      status: 200,
      data: {
        lessonDetailVO: { lessonId: 101 },
        userLearnCourseWareVOList: [{ coursewareId: 9003, coursewareVO: { playtimeformat: '0:37:00' } }],
      },
    })
    const detail = parseLesson(responseOf(body))
    expect(detail.name).toBe('Lesson 101')
    expect(detail.classHour).toBe(0)
    expect(detail.progress).toBeNull()
    expect(detail.passed).toBeNull()
    expect(detail.coursewares).toEqual([
      { coursewareId: 9003, name: 'Courseware 9003', durationSeconds: 2220, learnedSeconds: null, progress: null, passed: null },
    ])
  })

  it('drops rows without a positive coursewareId and reads null durations for malformed formats (R14/R15)', () => {
    const body = JSON.stringify({
      status: 200,
      data: {
        lessonDetailVO: { lessonId: 101, name: 'x' },
        userLearnCourseWareVOList: [
          { coursewareId: 0, name: 'zero' },
          { coursewareId: -1, name: 'negative' },
          { name: 'no id' },
          { coursewareId: 9004, coursewareVO: { name: 'm1', playtimeformat: '37:00' } },
          { coursewareId: 9005, coursewareVO: { name: 'm2', playtimeformat: '0:60:00' } },
          { coursewareId: 9006 },
        ],
      },
    })
    const detail = parseLesson(responseOf(body))
    expect(detail.coursewares).toEqual([
      { coursewareId: 9004, name: 'm1', durationSeconds: null, learnedSeconds: null, progress: null, passed: null },
      { coursewareId: 9005, name: 'm2', durationSeconds: null, learnedSeconds: null, progress: null, passed: null },
      { coursewareId: 9006, name: 'Courseware 9006', durationSeconds: null, learnedSeconds: null, progress: null, passed: null },
    ])
  })

  it('reads a missing coursewares list as no rows', () => {
    const body = JSON.stringify({ status: 200, data: { lessonDetailVO: { lessonId: 101, name: 'x' } } })
    const detail = parseLesson(responseOf(body))
    expect(detail.coursewares).toEqual([])
  })

  it('accepts the folded `userlearncoursewareVOList` spelling (R9 folding)', () => {
    const body = JSON.stringify({
      status: 200,
      data: {
        lessonDetailVO: { lessonId: 101, name: 'x' },
        userlearncoursewareVOList: [{ coursewareId: 9007, coursewareVO: { name: 'y', playtimeformat: '1:01:01' } }],
      },
    })
    const detail = parseLesson(responseOf(body))
    expect(detail.coursewares).toHaveLength(1)
    expect(detail.coursewares[0]?.durationSeconds).toBe(3661)
  })

  it('classifies the HTTP layer first (R16)', () => {
    const error = learningErrorOf(() => parseLesson(responseOf('{}', 500)))
    expect(error.code).toBe('PLATFORM_HTTP_ERROR')
    expect(error.message).toContain('500')
  })
})
