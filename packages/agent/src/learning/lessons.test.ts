import { LearningError, type LearningResponse } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { parseLessons } from './lessons.js'

/**
 * The lesson-list response rules (specs/happylearning R12 with the R9
 * old-version status rule): the example row maps verbatim, rows without a
 * positive lessonId are dropped, the name falls back, and the page metadata
 * is echoed as-is or null.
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

describe('parseLessons (R12)', () => {
  it('maps the R12 example row verbatim and echoes the page metadata', () => {
    const body = JSON.stringify({
      data: {
        list: [{ lessonId: 101, name: '安全生产第一课', classhour: 1.5, isonline: 1, ispass: 0 }],
        totalCount: 42,
        pageNumber: 2,
        pageSize: 16,
      },
    })
    const page = parseLessons(responseOf(body), 'major')
    expect(page).toEqual({
      kind: 'major',
      page: 2,
      pageSize: 16,
      totalCount: 42,
      items: [{ lessonId: 101, name: '安全生产第一课', classHour: 1.5, isOnline: 1, isPassed: 0 }],
    })
  })

  it('drops rows with a non-positive or missing lessonId', () => {
    const body = JSON.stringify({
      data: {
        list: [
          { lessonId: 0, name: 'zero' },
          { lessonId: -5, name: 'negative' },
          { name: 'no id' },
          { lessonId: 102, name: 'kept' },
        ],
      },
    })
    const page = parseLessons(responseOf(body), 'elective')
    expect(page.items).toEqual([{ lessonId: 102, name: 'kept', classHour: 0, isOnline: null, isPassed: null }])
    expect(page.kind).toBe('elective')
  })

  it('falls back to `Lesson <id>` when the name is missing', () => {
    const body = JSON.stringify({ data: { list: [{ lessonId: 7, classhour: 2 }] } })
    const page = parseLessons(responseOf(body), 'major')
    expect(page.items).toEqual([{ lessonId: 7, name: 'Lesson 7', classHour: 2, isOnline: null, isPassed: null }])
  })

  it('looks the keys up case-insensitively and without underscores', () => {
    const body = JSON.stringify({
      DATA: {
        List: [{ LESSON_ID: 7, NAME: 'x', ClassHour: 2, IsOnline: 0, IsPass: 1 }],
        TOTALCOUNT: 1,
        Page_Number: 1,
        PAGESIZE: 16,
      },
    })
    const page = parseLessons(responseOf(body), 'major')
    expect(page.items).toEqual([{ lessonId: 7, name: 'x', classHour: 2, isOnline: 0, isPassed: 1 }])
    expect(page.totalCount).toBe(1)
    expect(page.page).toBe(1)
    expect(page.pageSize).toBe(16)
  })

  it('echoes null page metadata when the platform gives none', () => {
    const page = parseLessons(responseOf('{"data":{"list":[]}}'), 'major')
    expect(page.page).toBeNull()
    expect(page.pageSize).toBeNull()
    expect(page.totalCount).toBeNull()
    expect(page.items).toEqual([])
  })

  it('reads a missing data.list as an empty page', () => {
    const page = parseLessons(responseOf('{"data":{}}'), 'elective')
    expect(page.items).toEqual([])
    const noData = parseLessons(responseOf('{}'), 'elective')
    expect(noData.items).toEqual([])
  })

  it('applies the R9 old-version status rule', () => {
    const error = learningErrorOf(() => parseLessons(responseOf('{"status":500,"msg":"login required"}'), 'major'))
    expect(error.code).toBe('PLATFORM_REJECTED')
    expect(error.message).toContain('login required')
  })
})
