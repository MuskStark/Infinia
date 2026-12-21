import { describe, expect, it } from 'vitest'

import { parseLearningConfig } from './config.js'
import { normalizePasskey } from './passkey.js'
import { buildLessonRequest, buildLessonsRequest, buildProgressRequest, LEARNING_LESSONS_PAGE_SIZE } from './requests.js'

/**
 * The three request builders (specs/happylearning R8/R11/R13 with the R6
 * token headers): exact method, URL, query-parameter order and the merged
 * profile headers with the dynamic cookie/token headers appended.
 */

const CONFIG_JSON = JSON.stringify({
  urls: {
    baseUrl: 'https://learning.example.com/portal/',
    personInfo: '/nss/service/personInfo.do',
    lessonList: '/nss/service/lessonList.do',
    lessonInfo: '/lesson/info.do',
  },
  lessonType: { MajorSubject: 'zxkc', ElectiveSubject: 'xxkc' },
  common: { 'User-Agent': 'Mozilla/5.0' },
  profiles: {
    personInfoPost: { extends: 'portalGet', 'Content-Type': 'application/x-www-form-urlencoded' },
    portalGet: { extends: 'mainSiteGet', Referer: 'https://learning.example.com/portal', Accept: 'application/xml' },
    mainSiteGet: { headers: { 'X-Client': 'web' }, extends: 'common' },
  },
})

const PASSKEY = normalizePasskey('  Cookie: m0biletoken=SECR3T; other=1  ')
const NOW = 1700000000000

describe('buildProgressRequest (R8)', () => {
  it('POSTs the personInfo URL with openSchedule=1 and the personInfoPost headers', () => {
    const config = parseLearningConfig(CONFIG_JSON)
    const request = buildProgressRequest(config, PASSKEY)
    expect(request.method).toBe('POST')
    expect(request.url).toBe('https://learning.example.com/portal/nss/service/personInfo.do?openSchedule=1')
    expect(request.headers).toEqual({
      'User-Agent': 'Mozilla/5.0',
      'X-Client': 'web',
      Referer: 'https://learning.example.com/portal',
      Accept: 'application/xml',
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: 'm0biletoken=SECR3T; other=1',
      M0biletoken: 'SECR3T',
    })
    expect(request.body).toBeUndefined()
  })

  it('joins with & when the configured URL already carries a query, and keeps absolute URLs', () => {
    const config = parseLearningConfig(
      JSON.stringify({
        urls: {
          baseUrl: 'https://learning.example.com/portal/',
          personInfo: 'https://old.example.com/nss/personInfo.do?from=app',
          lessonList: '/lessonList',
          lessonInfo: '/lessonInfo',
        },
        lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
        common: {},
        profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: {} },
      }),
    )
    const request = buildProgressRequest(config, PASSKEY)
    expect(request.url).toBe('https://old.example.com/nss/personInfo.do?from=app&openSchedule=1')
  })
})

describe('buildLessonsRequest (R11)', () => {
  const config = parseLearningConfig(CONFIG_JSON)

  it('GETs the lessonList URL with the query parameters in order and the mainSiteGet headers', () => {
    const request = buildLessonsRequest(config, PASSKEY, 'major', 1, { now: NOW })
    expect(request.method).toBe('GET')
    expect(request.url).toBe(
      `https://learning.example.com/portal/nss/service/lessonList.do?_t=${NOW}&pageNumber=1&pageSize=${LEARNING_LESSONS_PAGE_SIZE}&classHourTypes=zxkc`,
    )
    expect(request.headers).toEqual({
      'User-Agent': 'Mozilla/5.0',
      'X-Client': 'web',
      Accept: 'application/json, text/plain, */*',
      Cookie: 'm0biletoken=SECR3T; other=1',
      M0biletoken: 'SECR3T',
    })
  })

  it('takes the elective code from lessonType.ElectiveSubject', () => {
    const request = buildLessonsRequest(config, PASSKEY, 'elective', 3, { now: NOW })
    expect(request.url).toBe(
      `https://learning.example.com/portal/nss/service/lessonList.do?_t=${NOW}&pageNumber=3&pageSize=${LEARNING_LESSONS_PAGE_SIZE}&classHourTypes=xxkc`,
    )
  })

  it('refuses a page below 1', () => {
    expect(() => buildLessonsRequest(config, PASSKEY, 'major', 0, { now: NOW })).toThrow(RangeError)
  })
})

describe('buildLessonRequest (R13)', () => {
  const config = parseLearningConfig(CONFIG_JSON)

  it('GETs the lessonInfo URL with the ordered query and the portalGet + fixed headers', () => {
    const request = buildLessonRequest(config, PASSKEY, { lessonId: 101 }, { now: NOW })
    expect(request.method).toBe('GET')
    expect(request.url).toBe(
      `https://learning.example.com/portal/lesson/info.do?_t=${NOW}&m0biletoken=SECR3T&lessonId=101&businessId=101&businesstype=1`,
    )
    expect(request.headers).toEqual({
      'User-Agent': 'Mozilla/5.0',
      'X-Client': 'web',
      Referer: 'https://learning.example.com/portal',
      Accept: 'application/xml',
      Cookie: 'm0biletoken=SECR3T; other=1',
      m0biletoken: 'SECR3T',
      ismobile: 'false',
      m0bile: 'pc',
    })
  })

  it('URL-encodes the token in the query but keeps it verbatim in the header', () => {
    const tricky = normalizePasskey('m0biletoken=tok en&x; other=1')
    const request = buildLessonRequest(config, tricky, { lessonId: 101 }, { now: NOW })
    expect(request.url).toBe(
      `https://learning.example.com/portal/lesson/info.do?_t=${NOW}&m0biletoken=tok%20en%26x&lessonId=101&businessId=101&businesstype=1`,
    )
    expect(request.headers['m0biletoken']).toBe('tok en&x')
    expect(request.headers['Cookie']).toBe('m0biletoken=tok en&x; other=1')
  })

  it('honours an explicit businessId and the major businessType 64', () => {
    const request = buildLessonRequest(config, PASSKEY, { lessonId: 101, businessId: 200, businessType: 64 }, { now: NOW })
    expect(request.url).toBe(
      `https://learning.example.com/portal/lesson/info.do?_t=${NOW}&m0biletoken=SECR3T&lessonId=101&businessId=200&businesstype=64`,
    )
  })

  it('keeps an absolute lessonInfo URL as-is', () => {
    const absolute = parseLearningConfig(
      JSON.stringify({
        urls: {
          baseUrl: 'https://learning.example.com/portal/',
          personInfo: '/personInfo',
          lessonList: '/lessonList',
          lessonInfo: 'https://info.example.com/lesson/info.do',
        },
        lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
        common: {},
        profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: {} },
      }),
    )
    const request = buildLessonRequest(absolute, PASSKEY, { lessonId: 5 }, { now: NOW })
    expect(request.url.startsWith('https://info.example.com/lesson/info.do?_t=')).toBe(true)
  })

  it('refuses a lessonId below 1', () => {
    expect(() => buildLessonRequest(config, PASSKEY, { lessonId: 0 }, { now: NOW })).toThrow(RangeError)
    expect(() => buildLessonRequest(config, PASSKEY, { lessonId: -3 }, { now: NOW })).toThrow(RangeError)
  })
})
