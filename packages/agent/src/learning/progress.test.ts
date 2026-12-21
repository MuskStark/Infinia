import { LearningError, type LearningResponse } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { parseProgress } from './progress.js'

/**
 * The progress response rules (specs/happylearning R9/R10 with the R16 HTTP
 * classification): the R10 example maps verbatim, the old-version status
 * rule rejects with the platform msg, the folded key lookup accepts casing
 * and underscore variants, and missing pieces fall back per R10.
 */

const NOW = 1700000000000

function responseOf(body: string, status = 200, headers: Record<string, string> = {}): LearningResponse {
  return { status, headers, body }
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

/** The R10 example, wrapped in the old-interface envelope (`data.periodDataRU`). */
const R10_EXAMPLE = JSON.stringify({
  data: {
    periodDataRU: {
      totalnum1: 10.0,
      requiredvalue1: 45.0,
      ispass1: '0',
      totalnum2: 5.0,
      requiredvalue2: 15.0,
      ispass2: '已达标',
    },
  },
})

describe('parseProgress (R9/R10)', () => {
  it('maps the R10 example verbatim and stamps the injected updatedAt', () => {
    const progress = parseProgress(responseOf(R10_EXAMPLE), { now: NOW })
    expect(progress).toEqual({
      majorTotal: 10,
      majorGoal: 45,
      majorPassed: '0',
      electiveTotal: 5,
      electiveGoal: 15,
      electivePassed: '已达标',
      updatedAt: NOW,
    })
  })

  it('treats an absent status field as success (R9)', () => {
    const progress = parseProgress(responseOf(R10_EXAMPLE), { now: NOW })
    expect(progress.majorTotal).toBe(10)
  })

  it('rejects a present non-200 status with the platform msg (R9)', () => {
    const error = learningErrorOf(() => parseProgress(responseOf('{"status":500,"msg":"请重新登录"}'), { now: NOW }))
    expect(error.code).toBe('PLATFORM_REJECTED')
    expect(error.message).toContain('500')
    expect(error.message).toContain('请重新登录')
  })

  it('rejects a present non-200 status without a msg (R9)', () => {
    const error = learningErrorOf(() => parseProgress(responseOf('{"status":403}'), { now: NOW }))
    expect(error.code).toBe('PLATFORM_REJECTED')
    expect(error.message).toContain('403')
  })

  it('masks a token that a platform msg echoes back (R7)', () => {
    const error = learningErrorOf(() =>
      parseProgress(responseOf('{"status":401,"msg":"bad m0biletoken=SECR3T given"}'), { now: NOW }),
    )
    expect(error.message).toContain('m0biletoken=***')
    expect(error.message).not.toContain('SECR3T')
  })

  it('throws PROGRESS_MISSING when data.periodDataRU is absent', () => {
    for (const body of ['{}', '{"status":200}', '{"data":{}}', '{"data":{"periodDataRU":null}}']) {
      const error = learningErrorOf(() => parseProgress(responseOf(body), { now: NOW }))
      expect(error.code).toBe('PROGRESS_MISSING')
    }
  })

  it('looks the keys up case-insensitively and without underscores (R9)', () => {
    const body = JSON.stringify({
      Data: {
        Period_Data_Ru: {
          TOTALNUM1: 7,
          RequiredValue1: 30,
          ISPASS1: '1',
          TotalNum2: 2,
          REQUIREDVALUE2: 10,
          ispass2: null,
        },
      },
    })
    const progress = parseProgress(responseOf(body), { now: NOW })
    expect(progress).toEqual({
      majorTotal: 7,
      majorGoal: 30,
      majorPassed: '1',
      electiveTotal: 2,
      electiveGoal: 10,
      electivePassed: null,
      updatedAt: NOW,
    })
  })

  it('reads missing numbers as 0 and missing *Passed strings as null (R10)', () => {
    const progress = parseProgress(responseOf('{"data":{"periodDataRU":{}}}'), { now: NOW })
    expect(progress.majorTotal).toBe(0)
    expect(progress.majorGoal).toBe(0)
    expect(progress.majorPassed).toBeNull()
    expect(progress.electiveTotal).toBe(0)
    expect(progress.electiveGoal).toBe(0)
    expect(progress.electivePassed).toBeNull()
  })

  it('defaults updatedAt to the wall clock when the caller passes no now', () => {
    const before = Date.now()
    const progress = parseProgress(responseOf(R10_EXAMPLE))
    expect(progress.updatedAt).toBeGreaterThanOrEqual(before)
  })
})

describe('parseProgress — HTTP classification (R16)', () => {
  it('maps a 302 with Location to SESSION_EXPIRED naming only the host', () => {
    const error = learningErrorOf(() =>
      parseProgress(responseOf('', 302, { location: 'https://sso.example.com/cas/login?service=app' })),
    )
    expect(error.code).toBe('SESSION_EXPIRED')
    expect(error.message).toContain('302')
    expect(error.message).toContain('sso.example.com')
    expect(error.message).not.toContain('/cas/login')
    expect(error.message).not.toContain('service=app')
  })

  it('maps another non-2xx to PLATFORM_HTTP_ERROR with the status', () => {
    const error = learningErrorOf(() => parseProgress(responseOf('gone', 404)))
    expect(error.code).toBe('PLATFORM_HTTP_ERROR')
    expect(error.message).toContain('404')
  })

  it('maps a non-JSON body to PLATFORM_BAD_JSON', () => {
    const error = learningErrorOf(() => parseProgress(responseOf('<html>login</html>', 200)))
    expect(error.code).toBe('PLATFORM_BAD_JSON')
  })
})
