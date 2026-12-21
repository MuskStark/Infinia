import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ListResourcesResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { FakeClock, FakeLogger, FakeStorePort } from '@infinia/v2-protocol'
import type { LearningRequest, LearningResponse, SecretPort, StorePort } from '@infinia/v2-protocol'

import { createLearningBuiltinDefinition, type LearningBuiltinOptions } from './learning-server.js'
import { LEARNING_APP_MIME, LEARNING_RESOURCE_URI, LEARNING_TOOLS, learningReachesOutside } from './learning-tools.js'

/**
 * The built-in `learning` server (specs/happylearning 接口, S-29) driven
 * through the SDK `Client` over an in-memory pair, the email hosting tests'
 * pattern: the eight tools with their effects and App bindings, the App
 * resource, the config/PASSKEY storage rules (R4/R5/R7 — validated before
 * anything is stored, the PASSKEY only sealed and never in an answer), and
 * the three reads building their request through the engine and answering
 * its parse (R8–R14) with the R16 error classification.
 */

const APP_VERSION = '0.0.0-test'
const UI_HTML = '<!doctype html><html><body>learning progress</body></html>'
const NOW = 1_700_000_000_000

/** A valid configuration (R1): base URL, the three read URLs, kind codes, profiles. */
const CONFIG_JSON = JSON.stringify({
  urls: {
    baseUrl: 'https://learning.example.com/',
    personInfo: '/platform/personinfo',
    lessonList: '/platform/lessonlist',
    lessonInfo: '/platform/lessoninfo',
  },
  lessonType: { MajorSubject: '1', ElectiveSubject: '2' },
  common: { headers: { 'User-Agent': 'test-agent' } },
  profiles: {
    personInfoPost: { extends: 'common', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    portalGet: { extends: 'common' },
    mainSiteGet: { extends: 'common' },
  },
})

/** A copied cookie string with the token (R5). */
const PASSKEY_RAW = 'a=b; m0biletoken=tok123; c=d'
const PASSKEY_COOKIE = 'a=b; m0biletoken=tok123; c=d'

const OLD_PROGRESS_BODY = JSON.stringify({
  data: { periodDataRU: { totalnum1: 10, requiredvalue1: 45, ispass1: '0', totalnum2: 5, requiredvalue2: 15, ispass2: '已达标' } },
})

/** The test SecretPort: seal prefixes `sealed:`, open strips it (opaque to the server). */
const fakeSecrets: SecretPort = {
  seal: async (plain) => `sealed:${plain}`,
  open: async (sealed) => {
    if (!sealed.startsWith('sealed:')) throw new Error('not a sealed value')
    return sealed.slice('sealed:'.length)
  },
}

interface Built {
  client: Client
  store: StorePort
  requests: LearningRequest[]
  setAnswer: (answer: (request: LearningRequest) => Promise<LearningResponse> | LearningResponse) => void
}

function response(status: number, body: string, headers: Record<string, string> = {}): LearningResponse {
  return { status, headers, body }
}

function okBody(body: string): LearningResponse {
  return response(200, body, { 'content-type': 'application/json' })
}

async function build(): Promise<Built> {
  const store = new FakeStorePort()
  const requests: LearningRequest[] = []
  let answer: (request: LearningRequest) => Promise<LearningResponse> | LearningResponse = () => okBody('{}')
  const options: LearningBuiltinOptions = {
    learning: {
      async fetch(request) {
        requests.push(request)
        return await answer(request)
      },
    },
    secrets: fakeSecrets,
    store,
    clock: new FakeClock(NOW),
    logger: new FakeLogger(),
    uiHtml: UI_HTML,
    appVersion: APP_VERSION,
  }
  const definition = createLearningBuiltinDefinition(options)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await definition.attach(serverTransport)
  const client = new Client({ name: 'learning-server-test', version: APP_VERSION })
  await client.connect(clientTransport)
  return { client, store, requests, setAnswer: (next) => (answer = next) }
}

const RAW_TOOLS_RESULT = ListToolsResultSchema.extend({ tools: z.array(z.record(z.string(), z.unknown())) })

async function rawListTools(client: Client): Promise<Record<string, unknown>[]> {
  const result = await client.request({ method: 'tools/list', params: {} }, RAW_TOOLS_RESULT)
  return result.tools
}

function callVia(client: Client): (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>> {
  return async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    return result as unknown as Record<string, unknown>
  }
}

function textAt(result: Record<string, unknown>, index = 0): string {
  const content = result['content']
  if (!Array.isArray(content)) return ''
  const block = content[index]
  return typeof block === 'object' && block !== null ? String((block as Record<string, unknown>)['text'] ?? '') : ''
}

function structuredAt(result: Record<string, unknown>): Record<string, unknown> {
  const structured = result['structuredContent']
  return typeof structured === 'object' && structured !== null ? (structured as Record<string, unknown>) : {}
}

/** Saves the valid configuration and the valid PASSKEY through the tools. */
async function configure(call: (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>): Promise<void> {
  await call('learning_config_save', { configJson: CONFIG_JSON })
  await call('learning_passkey_set', { passkey: PASSKEY_RAW })
}

describe('the built-in learning server (specs/happylearning S-29)', () => {
  it('lists the eight tools with the right effects and visibility', async () => {
    const { client } = await build()
    const tools = await rawListTools(client)
    expect(tools.map((tool) => tool['name'])).toEqual([
      'learning_config_save',
      'learning_config_get',
      'learning_config_clear',
      'learning_passkey_set',
      'learning_passkey_clear',
      'learning_progress',
      'learning_lessons',
      'learning_lesson',
    ])
    const byName = new Map(tools.map((tool) => [String(tool['name']), tool]))
    const appBinding = (tool: Record<string, unknown>): Record<string, unknown> => {
      const meta = tool['_meta']
      const ui = typeof meta === 'object' && meta !== null ? (meta as Record<string, unknown>)['ui'] : undefined
      return typeof ui === 'object' && ui !== null ? (ui as Record<string, unknown>) : {}
    }
    for (const name of ['learning_config_save', 'learning_config_clear', 'learning_passkey_set', 'learning_passkey_clear']) {
      const tool = byName.get(name) ?? {}
      expect(tool['annotations']).toEqual({})
      expect(appBinding(tool)['visibility']).toEqual(['app'])
    }
    for (const name of ['learning_config_get', 'learning_progress', 'learning_lessons', 'learning_lesson']) {
      const tool = byName.get(name) ?? {}
      expect(tool['annotations']).toEqual({ readOnlyHint: true })
      expect(appBinding(tool)['visibility']).toBeUndefined()
      expect(appBinding(tool)['resourceUri']).toBe(LEARNING_RESOURCE_URI)
    }
    await client.close()
  })

  it('lists and serves only the Learning Progress App resource', async () => {
    const { client } = await build()
    const resources = await client.request({ method: 'resources/list', params: {} }, ListResourcesResultSchema)
    expect(resources.resources).toEqual([
      { uri: LEARNING_RESOURCE_URI, name: 'Learning Progress', mimeType: LEARNING_APP_MIME },
    ])
    const read = await client.readResource({ uri: LEARNING_RESOURCE_URI })
    expect(read.contents[0]).toMatchObject({ uri: LEARNING_RESOURCE_URI, mimeType: LEARNING_APP_MIME, text: UI_HTML })
    await expect(client.readResource({ uri: 'ui://other/app' })).rejects.toMatchObject({ code: -32002 })
    await client.close()
  })

  it('validates before storing the config and answers the kind codes', async () => {
    const { client, store } = await build()
    const call = callVia(client)
    const saved = await call('learning_config_save', { configJson: CONFIG_JSON })
    expect(saved['isError']).toBeUndefined()
    expect(structuredAt(saved)).toEqual({
      baseUrl: 'https://learning.example.com',
      lessonTypes: { major: '1', elective: '2' },
    })
    expect(await store.get('learning.config')).toEqual({ content: CONFIG_JSON })
    const refused = await call('learning_config_save', { configJson: '{"urls":{}}' })
    expect(refused['isError']).toBe(true)
    expect(textAt(refused)).toBe('CONFIG_INVALID: learning config urls.baseUrl is missing')
    await client.close()
  })

  it('answers the config status without secrets', async () => {
    const { client, store } = await build()
    const call = callVia(client)
    const empty = await call('learning_config_get')
    expect(structuredAt(empty)).toEqual({ configured: false, baseUrl: null, passkeyConfigured: false })
    await configure(call)
    const configured = await call('learning_config_get')
    expect(structuredAt(configured)).toEqual({
      configured: true,
      baseUrl: 'https://learning.example.com',
      passkeyConfigured: true,
    })
    expect(textAt(configured)).not.toContain('tok123')
    expect(await store.get('learning.config')).toEqual({ content: CONFIG_JSON })
    await client.close()
  })

  it('clears the PASSKEY together with the config', async () => {
    const { client, store } = await build()
    const call = callVia(client)
    await configure(call)
    const cleared = await call('learning_config_clear')
    expect(structuredAt(cleared)).toEqual({ cleared: true })
    expect(await store.get('learning.config')).toBeNull()
    expect(await store.get('learning.passkey')).toBeNull()
    const status = await call('learning_config_get')
    expect(structuredAt(status)).toEqual({ configured: false, baseUrl: null, passkeyConfigured: false })
    await client.close()
  })

  it('refuses a PASSKEY without its token and stores nothing', async () => {
    const { client, store } = await build()
    const call = callVia(client)
    const refused = await call('learning_passkey_set', { passkey: 'a=b; c=d' })
    expect(refused['isError']).toBe(true)
    expect(textAt(refused)).toBe('PASSKEY_MISSING_TOKEN: the PASSKEY carries no m0biletoken cookie value')
    expect(await store.get('learning.passkey')).toBeNull()
    const sealed = await call('learning_passkey_set', { passkey: `Cookie: ${PASSKEY_RAW}` })
    expect(structuredAt(sealed)).toEqual({ passkeyConfigured: true })
    expect(await store.get('learning.passkey')).toEqual({ sealed: `sealed:${PASSKEY_COOKIE}` })
    await client.close()
  })

  it('seals the PASSKEY and never returns it in a result', async () => {
    const { client, store, requests, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    expect(await store.get('learning.passkey')).toEqual({ sealed: `sealed:${PASSKEY_COOKIE}` })
    setAnswer(() => okBody(OLD_PROGRESS_BODY))
    const progress = await call('learning_progress')
    expect(progress['isError']).toBeUndefined()
    expect(textAt(progress)).not.toContain('tok123')
    expect(textAt(progress)).not.toContain('sealed:')
    expect(textAt(progress)).not.toContain(PASSKEY_COOKIE)
    expect(JSON.stringify(structuredAt(progress))).not.toContain('tok123')
    // The request carries the cookie; the answer never does.
    expect(requests[0]?.headers['Cookie']).toBe(PASSKEY_COOKIE)
    await client.close()
  })

  it('builds the progress request through the engine and answers the parse', async () => {
    const { client, requests, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    setAnswer(() => okBody(OLD_PROGRESS_BODY))
    const progress = await call('learning_progress')
    const request = requests[0]
    expect(request?.method).toBe('POST')
    expect(request?.url).toBe('https://learning.example.com/platform/personinfo?openSchedule=1')
    expect(request?.headers).toEqual({
      'User-Agent': 'test-agent',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': 'application/json, text/plain, */*',
      'M0biletoken': 'tok123',
      'Cookie': PASSKEY_COOKIE,
    })
    expect(structuredAt(progress)).toEqual({
      majorTotal: 10,
      majorGoal: 45,
      majorPassed: '0',
      electiveTotal: 5,
      electiveGoal: 15,
      electivePassed: '已达标',
      updatedAt: new Date(NOW).toISOString(),
    })
    await client.close()
  })

  it('refuses a read without config and without PASSKEY, each naming the piece', async () => {
    const { client } = await build()
    const call = callVia(client)
    const withoutConfig = await call('learning_progress')
    expect(textAt(withoutConfig)).toBe(
      'LEARNING_NOT_CONFIGURED: learning is not configured: no learning config is stored; save one from the Learning App first',
    )
    await call('learning_config_save', { configJson: CONFIG_JSON })
    const withoutPasskey = await call('learning_progress')
    expect(textAt(withoutPasskey).startsWith('LEARNING_NOT_CONFIGURED: ')).toBe(true)
    expect(textAt(withoutPasskey)).toContain('the learning PASSKEY is missing')
    await client.close()
  })

  it('classifies a 302 as SESSION_EXPIRED with only the host named and no PASSKEY', async () => {
    const { client, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    setAnswer(() => response(302, '', { location: 'https://sso.example.com/login?next=/deep/path' }))
    const redirected = await call('learning_progress')
    expect(redirected['isError']).toBe(true)
    const message = textAt(redirected)
    expect(message.startsWith('SESSION_EXPIRED: ')).toBe(true)
    expect(message).toContain('HTTP 302')
    expect(message).toContain('sso.example.com')
    expect(message).not.toContain('/deep/path')
    expect(message).not.toContain('tok123')
    await client.close()
  })

  it('classifies platform failures: HTTP error, bad JSON and body rejection with a redacted msg', async () => {
    const { client, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    setAnswer(() => response(500, 'oops'))
    const httpError = await call('learning_progress')
    expect(textAt(httpError)).toBe('PLATFORM_HTTP_ERROR: learning platform answered HTTP 500')
    setAnswer(() => okBody('not json at all'))
    const badJson = await call('learning_progress')
    expect(textAt(badJson)).toBe('PLATFORM_BAD_JSON: learning platform response body is not valid JSON')
    setAnswer(() => okBody(JSON.stringify({ status: 403, msg: 'token m0biletoken=tok123 expired' })))
    const rejected = await call('learning_progress')
    expect(textAt(rejected).startsWith('PLATFORM_REJECTED: ')).toBe(true)
    expect(textAt(rejected)).toContain('m0biletoken=***')
    expect(textAt(rejected)).not.toContain('tok123')
    expect(JSON.stringify(structuredAt(rejected))).not.toContain('tok123')
    await client.close()
  })

  it('builds the lessons request with the kind code and answers the parsed page', async () => {
    const { client, requests, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    setAnswer(() =>
      okBody(
        JSON.stringify({
          data: {
            pageNumber: 2,
            pageSize: 16,
            totalCount: 30,
            list: [
              { lessonId: 101, name: '安全生产第一课', classhour: 1.5, isonline: 1, ispass: 0 },
              { lessonId: 0, name: 'dropped' },
              { lessonId: 102 },
            ],
          },
        }),
      ),
    )
    const page = await call('learning_lessons', { kind: 'major', page: 2 })
    const request = requests[0]
    expect(request?.method).toBe('GET')
    expect(request?.url).toBe(
      'https://learning.example.com/platform/lessonlist?_t=1700000000000&pageNumber=2&pageSize=16&classHourTypes=1',
    )
    expect(request?.headers['M0biletoken']).toBe('tok123')
    expect(structuredAt(page)).toEqual({
      kind: 'major',
      page: 2,
      pageSize: 16,
      totalCount: 30,
      items: [
        { lessonId: 101, name: '安全生产第一课', classHour: 1.5, isOnline: 1, isPassed: 0 },
        { lessonId: 102, name: 'Lesson 102', classHour: 0, isOnline: null, isPassed: null },
      ],
    })
    await client.close()
  })

  it('builds the lesson request with the course token and answers the detail', async () => {
    const { client, requests, setAnswer } = await build()
    const call = callVia(client)
    await configure(call)
    setAnswer(() =>
      okBody(
        JSON.stringify({
          status: 200,
          data: {
            lessonDetailVO: { lessonId: 101, name: '安全生产第一课', classhour: 1.5 },
            learnprogress: 40,
            passed: 0,
            userlearncoursewareVOList: [
              { coursewareId: 9, coursewareVO: { name: '第一讲', playtimeformat: '0:37:00' }, exitplaytime: 600, learnprogress: 27, passed: 0 },
              { coursewareVO: { name: 'nested id' } },
            ],
          },
        }),
      ),
    )
    const detail = await call('learning_lesson', { lessonId: 101, businessType: 64 })
    const request = requests[0]
    expect(request?.method).toBe('GET')
    expect(request?.url).toBe(
      'https://learning.example.com/platform/lessoninfo?_t=1700000000000&m0biletoken=tok123&lessonId=101&businessId=101&businesstype=64',
    )
    expect(request?.headers['m0biletoken']).toBe('tok123')
    expect(request?.headers['ismobile']).toBe('false')
    expect(request?.headers['m0bile']).toBe('pc')
    expect(structuredAt(detail)).toEqual({
      lessonId: 101,
      name: '安全生产第一课',
      classHour: 1.5,
      progress: 40,
      passed: 0,
      coursewares: [
        { coursewareId: 9, name: '第一讲', durationSeconds: 2220, learnedSeconds: 600, progress: 27, passed: 0 },
      ],
    })
    expect(textAt(detail)).not.toContain('tok123')
    await client.close()
  })

  it('refuses argument misuse with INVALID_ARGUMENTS naming the field', async () => {
    const { client } = await build()
    const call = callVia(client)
    const badKind = await call('learning_lessons', { kind: 'weird' })
    expect(badKind['isError']).toBe(true)
    const badKindStructured = structuredAt(badKind)
    expect((badKindStructured['error'] as Record<string, unknown>)['code']).toBe('INVALID_ARGUMENTS')
    expect((badKindStructured['error'] as Record<string, unknown>)['details']).toEqual({ path: 'kind' })
    const badLesson = await call('learning_lesson', { lessonId: 0 })
    expect((structuredAt(badLesson)['error'] as Record<string, unknown>)['code']).toBe('INVALID_ARGUMENTS')
    expect((structuredAt(badLesson)['error'] as Record<string, unknown>)['details']).toEqual({ path: 'lessonId' })
    const unknownKey = await call('learning_progress', { surprise: true })
    expect((structuredAt(unknownKey)['error'] as Record<string, unknown>)['code']).toBe('INVALID_ARGUMENTS')
    await client.close()
  })

  it('rejects an unknown tool as an InvalidParams protocol error', async () => {
    const { client } = await build()
    await expect(client.callTool({ name: 'learning_enter_course', arguments: {} })).rejects.toMatchObject({
      code: -32602,
    })
    await client.close()
  })
})

describe('learningReachesOutside', () => {
  it('never reaches outside: no learning tool takes a path, and the platform reads must stay plain reads', () => {
    for (const name of LEARNING_TOOLS.map((tool) => tool.name)) {
      expect(learningReachesOutside(name, { page: 1, lessonId: 9 })).toBe(false)
    }
  })
})
