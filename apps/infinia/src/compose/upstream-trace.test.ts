// The development-only upstream trace: one request/response pair per call,
// secrets never written, the consumed stream untouched, and no effect at all
// when INFINIA_TRACE_DIR is unset.
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { listProviderModels } from '@infinia/v2-adapters'

import { hostFetchWithTrace, tracingFetch } from './upstream-trace.js'

async function settled(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
}

type FetchLike = Parameters<typeof listProviderModels>[1]

describe('upstream trace', () => {
  it('writes the request (secrets redacted, query dropped) and the raw response', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'infinia-trace-'))
    const sse = 'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n'
    const plain: FetchLike = async () =>
      new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    const traced = tracingFetch(plain, dir)
    const response = (await traced('https://api.example.com/v1/chat/completions?key=secret-query', {
      method: 'POST',
      headers: { authorization: 'Bearer sk-live-secret', 'content-type': 'application/json', 'x-api-key': 'ak-1' },
      body: '{"model":"m","messages":[]}',
      signal: new AbortController().signal,
    })) as unknown as Response
    // The adapter still reads the original body.
    expect(await response.text()).toBe(sse)
    await settled()
    const request = readFileSync(join(dir, '001-request.json'), 'utf8')
    expect(request).not.toContain('sk-live-secret')
    expect(request).not.toContain('ak-1')
    expect(request).not.toContain('secret-query')
    expect(request).toContain('"authorization": "***"')
    expect(request).toContain('"model": "m"')
    const body = readFileSync(join(dir, '001-response.txt'), 'utf8')
    expect(body).toContain('status 200')
    expect(body).toContain('[DONE]')
    expect(readdirSync(dir).sort()).toEqual(['001-request.json', '001-response.txt'])
  })

  it('writes no custom header value — they are write-only (RULES.md R48)', async () => {
    // A provider's custom `headers` may carry gateway tokens; the trace is a
    // log, and the log must not contain header values (〔2026-12-13 补 ·
    // 代码审查〕: only a name allowlist is written verbatim).
    const dir = mkdtempSync(join(tmpdir(), 'infinia-trace-custom-'))
    const plain: FetchLike = async () => new Response('{}')
    const traced = tracingFetch(plain, dir)
    await traced('https://api.example.com/v1/models', {
      method: 'GET',
      headers: {
        'x-gateway-token': 'gw-secret-value',
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
        'x-custom-thing': 'also-secret',
      },
      signal: new AbortController().signal,
    })
    await settled()
    const request = readFileSync(join(dir, '001-request.json'), 'utf8')
    expect(request).not.toContain('gw-secret-value')
    expect(request).not.toContain('also-secret')
    // Non-secret names stay readable, values too when allowlisted.
    expect(request).toContain('"x-gateway-token": "***"')
    expect(request).toContain('"anthropic-version": "2023-06-01"')
    expect(request).toContain('"content-type": "application/json"')
    expect(request).toContain('"x-custom-thing": "***"')
  })

  it('numbers calls in order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'infinia-trace-'))
    const traced = tracingFetch((async () => new Response('{}')) as FetchLike, dir)
    await traced('https://a.example/models', { method: 'GET', headers: {}, signal: new AbortController().signal })
    await traced('https://a.example/models', { method: 'GET', headers: {}, signal: new AbortController().signal })
    expect(readdirSync(dir).filter((name) => name.endsWith('-request.json'))).toEqual(['001-request.json', '002-request.json'])
  })

  it('is off when the variable is unset or blank', () => {
    const plain: FetchLike = async () => new Response('{}')
    expect(hostFetchWithTrace(plain, undefined)).toBe(plain)
    expect(hostFetchWithTrace(plain, '   ')).toBe(plain)
    expect(hostFetchWithTrace(plain, '/tmp/x')).not.toBe(plain)
  })
})
