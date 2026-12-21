import { LearningError } from '@infinia/v2-protocol'
import { describe, expect, it } from 'vitest'

import { LEARNING_PROFILE_CHAIN_MAX_DEPTH, parseLearningConfig, resolveProfile } from './config.js'

/**
 * The configuration rules (specs/happylearning R1/R2) and the profile merge
 * with dynamic headers (R3): every missing piece is named by the
 * CONFIG_INVALID message, the `extends` chain merges inherited-first with a
 * depth cap, and the dynamic cookie/token headers override the profile.
 */

const VALID_CONFIG_JSON = JSON.stringify({
  urls: {
    baseUrl: 'https://learning.example.com/portal/',
    personInfo: '/nss/service/personInfo.do',
    lessonList: '/nss/service/lessonList.do',
    lessonInfo: '/portal/lesson/info.do',
  },
  lessonType: { MajorSubject: 'zxkc', ElectiveSubject: 'xxkc' },
  common: { 'User-Agent': 'Mozilla/5.0' },
  profiles: {
    personInfoPost: { extends: 'portalGet', 'Content-Type': 'application/x-www-form-urlencoded' },
    portalGet: { extends: 'mainSiteGet', Referer: 'https://learning.example.com/portal', Accept: 'application/xml' },
    mainSiteGet: { headers: { 'X-Client': 'web' }, extends: 'common' },
  },
})

const DYNAMIC = { cookie: 'm0biletoken=SECR3T; other=1', tokenHeader: { M0biletoken: 'SECR3T' } }

function learningErrorOf(fn: () => unknown): LearningError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(LearningError)
    return error as LearningError
  }
  throw new Error('expected the function to throw a LearningError')
}

/** A config whose `profiles` form an `extends` chain of the given link count into `common`. */
function chainConfigJson(links: number): string {
  const profiles: Record<string, unknown> = {}
  for (let index = 1; index <= links; index += 1) {
    profiles[`p${index}`] = {
      extends: index === links ? 'common' : `p${index + 1}`,
      [`X-H${index}`]: String(index),
    }
  }
  return JSON.stringify({
    urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
    lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
    common: { 'User-Agent': 'test' },
    profiles: {
      ...profiles,
      personInfoPost: { extends: 'common' },
      portalGet: { extends: 'common' },
      mainSiteGet: { extends: 'common' },
    },
  })
}

describe('parseLearningConfig (R1)', () => {
  it('parses a valid config, stripping the baseUrl trailing slash', () => {
    const config = parseLearningConfig(VALID_CONFIG_JSON)
    expect(config.baseUrl).toBe('https://learning.example.com/portal')
    expect(config.urls).toEqual({
      personInfo: '/nss/service/personInfo.do',
      lessonList: '/nss/service/lessonList.do',
      lessonInfo: '/portal/lesson/info.do',
    })
    expect(config.lessonType).toEqual({ MajorSubject: 'zxkc', ElectiveSubject: 'xxkc' })
  })

  it('ignores the write-interface url keys the old plugin required (R1: not required, ignored)', () => {
    const withWriteUrls = JSON.stringify({
      ...JSON.parse(VALID_CONFIG_JSON),
      urls: {
        baseUrl: 'https://learning.example.com/portal/',
        personInfo: '/personInfo',
        lessonList: '/lessonList',
        lessonInfo: '/lessonInfo',
        enterLesson: '/enterLesson',
        uploadLearn: '/uploadLearn',
      },
    })
    expect(() => parseLearningConfig(withWriteUrls)).not.toThrow()
    expect(() => parseLearningConfig(VALID_CONFIG_JSON)).not.toThrow()
  })

  it('names each missing piece in the CONFIG_INVALID message', () => {
    const without = (key: string): unknown => {
      const parsed = JSON.parse(VALID_CONFIG_JSON) as Record<string, unknown>
      delete parsed[key]
      return parsed
    }
    const cases: Array<{ json: unknown; missing: string | RegExp }> = [
      { json: '{oops', missing: 'JSON' },
      { json: [], missing: 'JSON object' },
      { json: without('urls'), missing: 'urls' },
      { json: { lessonType: {}, common: {}, profiles: {} }, missing: 'urls' },
      { json: { urls: {}, lessonType: {}, common: {}, profiles: {} }, missing: /urls\.baseUrl/ },
      {
        json: {
          urls: { baseUrl: '', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: {},
          common: {},
          profiles: {},
        },
        missing: /urls\.baseUrl/,
      },
      {
        json: {
          urls: { baseUrl: 'ftp://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: {},
          common: {},
          profiles: {},
        },
        missing: /urls\.baseUrl must start with http:\/\/ or https:\/\//,
      },
      {
        json: { urls: { baseUrl: 'https://learning.example.com', lessonList: '/b', lessonInfo: '/c' }, lessonType: {}, common: {}, profiles: {} },
        missing: 'urls.personInfo',
      },
      {
        json: { urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonInfo: '/c' }, lessonType: {}, common: {}, profiles: {} },
        missing: 'urls.lessonList',
      },
      {
        json: { urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b' }, lessonType: {}, common: {}, profiles: {} },
        missing: 'urls.lessonInfo',
      },
      {
        json: { urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' }, common: {}, profiles: {} },
        missing: 'lessonType',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: {},
          common: {},
          profiles: {},
        },
        missing: 'lessonType.MajorSubject',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: '  ' },
          common: {},
          profiles: {},
        },
        missing: 'lessonType.ElectiveSubject',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
          profiles: {},
        },
        missing: 'common',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
          common: {},
        },
        missing: 'profiles',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
          common: {},
          profiles: { portalGet: {}, mainSiteGet: {} },
        },
        missing: 'profiles.personInfoPost',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
          common: {},
          profiles: { personInfoPost: {}, mainSiteGet: {} },
        },
        missing: 'profiles.portalGet',
      },
      {
        json: {
          urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
          lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
          common: {},
          profiles: { personInfoPost: {}, portalGet: {} },
        },
        missing: 'profiles.mainSiteGet',
      },
    ]
    for (const item of cases) {
      const json = typeof item.json === 'string' ? item.json : JSON.stringify(item.json)
      const error = learningErrorOf(() => parseLearningConfig(json))
      expect(error.code).toBe('CONFIG_INVALID')
      expect(error.message).toContain('learning config')
      expect(error.message).toMatch(item.missing instanceof RegExp ? item.missing : new RegExp(item.missing))
    }
  })
})

describe('resolveProfile — extends chain (R2)', () => {
  it('merges the chain inherited-first with the profile overriding', () => {
    const config = parseLearningConfig(VALID_CONFIG_JSON)
    expect(resolveProfile(config, 'personInfoPost', DYNAMIC)).toEqual({
      'User-Agent': 'Mozilla/5.0',
      'X-Client': 'web',
      Referer: 'https://learning.example.com/portal',
      Accept: 'application/xml',
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: DYNAMIC.cookie,
      M0biletoken: 'SECR3T',
    })
  })

  it('accepts both the {headers} wrapper form and the flat form (R2)', () => {
    const config = parseLearningConfig(VALID_CONFIG_JSON)
    const headers = resolveProfile(config, 'mainSiteGet', DYNAMIC)
    expect(headers['X-Client']).toBe('web')
    expect(headers['User-Agent']).toBe('Mozilla/5.0')
  })

  it(`resolves a chain at the depth cap (${LEARNING_PROFILE_CHAIN_MAX_DEPTH} tables) and rejects deeper chains`, () => {
    const atCap = parseLearningConfig(chainConfigJson(LEARNING_PROFILE_CHAIN_MAX_DEPTH - 1))
    const headers = resolveProfile(atCap, 'p1', DYNAMIC)
    expect(headers['X-H1']).toBe('1')
    expect(headers[`X-H${LEARNING_PROFILE_CHAIN_MAX_DEPTH - 1}`]).toBe(String(LEARNING_PROFILE_CHAIN_MAX_DEPTH - 1))
    expect(headers['User-Agent']).toBe('test')

    const tooDeep = parseLearningConfig(chainConfigJson(LEARNING_PROFILE_CHAIN_MAX_DEPTH))
    const error = learningErrorOf(() => resolveProfile(tooDeep, 'p1', DYNAMIC))
    expect(error.code).toBe('CONFIG_INVALID')
    expect(error.message).toContain('deeper')
  })

  it('rejects a cycle and a self-extends with CONFIG_INVALID', () => {
    const cycle = JSON.stringify({
      urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
      lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
      common: {},
      profiles: {
        a: { extends: 'b' },
        b: { extends: 'a' },
        personInfoPost: { extends: 'a' },
        portalGet: {},
        mainSiteGet: {},
      },
    })
    const config = parseLearningConfig(cycle)
    const error = learningErrorOf(() => resolveProfile(config, 'personInfoPost', DYNAMIC))
    expect(error.code).toBe('CONFIG_INVALID')

    const self = JSON.parse(chainConfigJson(1)) as Record<string, unknown>
    const profiles = self.profiles as Record<string, unknown>
    profiles.self = { extends: 'self' }
    const selfConfig = parseLearningConfig(JSON.stringify(self))
    expect(learningErrorOf(() => resolveProfile(selfConfig, 'self', DYNAMIC)).code).toBe('CONFIG_INVALID')
  })

  it('rejects an unknown extends target with `Unknown profile: X`', () => {
    const unknown = JSON.stringify({
      urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
      lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
      common: {},
      profiles: {
        personInfoPost: { extends: 'nope' },
        portalGet: {},
        mainSiteGet: {},
      },
    })
    const config = parseLearningConfig(unknown)
    const error = learningErrorOf(() => resolveProfile(config, 'personInfoPost', DYNAMIC))
    expect(error.code).toBe('CONFIG_INVALID')
    expect(error.message).toBe('Unknown profile: nope')
  })

  it('rejects a profile that is not a JSON object (R2)', () => {
    const junk = JSON.stringify({
      urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
      lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
      common: {},
      profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: {}, junk: 'nope' },
    })
    const error = learningErrorOf(() => parseLearningConfig(junk))
    expect(error.code).toBe('CONFIG_INVALID')
    expect(error.message).toContain('profiles.junk')
  })

  it('rejects a non-string header value and a non-string extends target', () => {
    const badValue = JSON.stringify({
      urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
      lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
      common: {},
      profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: {}, junk: { 'X-Bad': { nested: true } } },
    })
    const valueError = learningErrorOf(() => parseLearningConfig(badValue))
    expect(valueError.code).toBe('CONFIG_INVALID')
    expect(valueError.message).toContain('profiles.junk')

    const badExtends = JSON.stringify({
      urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
      lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
      common: {},
      profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: {}, junk: { extends: 42 } },
    })
    const extendsError = learningErrorOf(() => parseLearningConfig(badExtends))
    expect(extendsError.code).toBe('CONFIG_INVALID')
    expect(extendsError.message).toContain('profiles.junk.extends')
  })
})

describe('resolveProfile — dynamic headers and hop-by-hop removal (R3)', () => {
  const config = parseLearningConfig(VALID_CONFIG_JSON)

  it('adds the default Accept only when no profile in the chain has one', () => {
    const headers = resolveProfile(config, 'mainSiteGet', DYNAMIC)
    expect(headers['Accept']).toBe('application/json, text/plain, */*')
    const withAccept = resolveProfile(config, 'portalGet', DYNAMIC)
    expect(withAccept['Accept']).toBe('application/xml')
  })

  it('drops the hop-by-hop headers case-insensitively', () => {
    const hoppy = parseLearningConfig(
      JSON.stringify({
        urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
        lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
        common: {
          Connection: 'keep-alive',
          'content-length': '123',
          HOST: 'learning.example.com',
          Expect: '100-continue',
          UPGRADE: 'h2c',
          'Transfer-Encoding': 'chunked',
          'Keep-Alive': 'timeout=5',
        },
        profiles: { personInfoPost: {}, portalGet: {}, mainSiteGet: { extends: 'common' } },
      }),
    )
    const headers = resolveProfile(hoppy, 'mainSiteGet', DYNAMIC)
    for (const name of ['Connection', 'content-length', 'HOST', 'Expect', 'UPGRADE', 'Transfer-Encoding']) {
      expect(headers[name]).toBeUndefined()
    }
    expect(headers['Keep-Alive']).toBe('timeout=5')
    expect(headers['Cookie']).toBe(DYNAMIC.cookie)
    expect(headers['M0biletoken']).toBe('SECR3T')
  })

  it('lets the dynamic cookie and token header override the profile’s own values', () => {
    const stale = parseLearningConfig(
      JSON.stringify({
        urls: { baseUrl: 'https://learning.example.com', personInfo: '/a', lessonList: '/b', lessonInfo: '/c' },
        lessonType: { MajorSubject: 'zx', ElectiveSubject: 'xx' },
        common: {},
        profiles: {
          personInfoPost: { Cookie: 'stale=1', M0biletoken: 'stale-token' },
          portalGet: {},
          mainSiteGet: {},
        },
      }),
    )
    const headers = resolveProfile(stale, 'personInfoPost', DYNAMIC)
    expect(headers['Cookie']).toBe(DYNAMIC.cookie)
    expect(headers['M0biletoken']).toBe('SECR3T')
    expect(headers['Cookie']).not.toContain('stale=1')
    expect(JSON.stringify(headers)).not.toContain('stale-token')
  })
})
