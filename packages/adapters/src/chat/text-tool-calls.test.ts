import { readFileSync } from 'node:fs'

import type { LanguageModelV3GenerateResult, LanguageModelV3StreamPart } from '@ai-sdk/provider'
import { describe, expect, it } from 'vitest'

import { createTextToolCallsMiddleware } from './text-tool-calls.js'

// S-06 R3.1 (2026-12-03 改): text-form tool-call middleware. Raw samples come
// from the captured fixtures (chat/fixtures/, real upstream output); the
// middleware is exercised at the provider-stream boundary (raw stream parts in,
// raw stream parts out) so chunk splits can be simulated exactly.

/** The exact `content` text DeepSeek answered with instead of tool_calls. */
const DSML_FIXTURE = readFileSync(new URL('./fixtures/deepseek-dsml-calls.txt', import.meta.url), 'utf8')
const JSON_FIXTURE = readFileSync(new URL('./fixtures/tool-call-json.txt', import.meta.url), 'utf8')
const DSML_ARGUMENTS = '{"path":"."}'

/** Full-width double bar U+FF5C on both sides of DSML, single-bar variant. */
const BARS = '｜｜'
const BAR = '｜'

type Part = LanguageModelV3StreamPart

function textStart(id: string): Part {
  return { type: 'text-start', id }
}
function textDelta(id: string, delta: string): Part {
  return { type: 'text-delta', id, delta }
}
function textEnd(id: string): Part {
  return { type: 'text-end', id }
}
function finish(unified: 'stop' | 'tool-calls' = 'stop'): Part {
  return {
    type: 'finish',
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 2, text: 2, reasoning: undefined },
    },
    finishReason: { unified, raw: unified },
  }
}

function streamOf(parts: readonly Part[]): ReadableStream<Part> {
  return new ReadableStream<Part>({
    start(controller) {
      for (const part of parts) controller.enqueue(part)
      controller.close()
    },
  })
}

async function runStream(parts: readonly Part[]): Promise<Part[]> {
  const middleware = createTextToolCallsMiddleware()
  const { wrapStream } = middleware
  if (wrapStream === undefined) throw new Error('middleware must implement wrapStream')
  const result = await wrapStream({
    doStream: async () => ({ stream: streamOf(parts) }),
    doGenerate: async () => {
      throw new Error('wrapGenerate is tested separately')
    },
    params: { prompt: [] },
    model: {} as Parameters<typeof wrapStream>[0]['model'],
  })
  const out: Part[] = []
  const reader = result.stream.getReader()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    out.push(chunk.value)
  }
  return out
}

/** Split `text` into per-character deltas to force awkward chunk boundaries. */
function charDeltas(id: string, text: string): Part[] {
  return [...text].map((char) => textDelta(id, char))
}

function emittedText(parts: readonly Part[]): string {
  return parts
    .flatMap((part) => (part.type === 'text-delta' ? [part.delta] : []))
    .join('')
}

function toolCalls(parts: readonly Part[]): Array<{ id: string; name: string; input: string }> {
  return parts.flatMap((part) =>
    part.type === 'tool-call' ? [{ id: part.toolCallId, name: part.toolName, input: part.input }] : [],
  )
}

describe('text-tool-calls middleware · DSML form (fixture)', () => {
  it('converts the captured DSML answer into tool-call stream parts', async () => {
    const parts = await runStream([textStart('t1'), textDelta('t1', DSML_FIXTURE), textEnd('t1'), finish()])
    // The two leading newlines are ordinary text around the markup and stay.
    expect(emittedText(parts)).toBe('\n\n')
    expect(toolCalls(parts)).toEqual([
      { id: 'text-tool-1', name: 'list-dir', input: DSML_ARGUMENTS },
    ])
    // begin → delta → end → tool-call, in order, same id.
    const kinds = parts.map((part) => part.type)
    expect(kinds).toEqual([
      'text-start',
      'text-delta',
      'tool-input-start',
      'tool-input-delta',
      'tool-input-end',
      'tool-call',
      'text-end',
      'finish',
    ])
    const stop = parts.at(-1)
    expect(stop?.type === 'finish' && stop.finishReason.unified).toBe('tool-calls')
  })

  it('produces identical output when the opening tag is split mid-tag', async () => {
    const whole = await runStream([textStart('t1'), textDelta('t1', DSML_FIXTURE), textEnd('t1'), finish()])
    const splitAt = DSML_FIXTURE.indexOf('DSML') + 2 // inside `<｜｜DSML｜｜ calls>`
    const split = await runStream([
      textStart('t1'),
      textDelta('t1', DSML_FIXTURE.slice(0, splitAt)),
      textDelta('t1', DSML_FIXTURE.slice(splitAt)),
      textEnd('t1'),
      finish(),
    ])
    expect(split).toEqual(whole)
  })

  it('produces identical output when the JSON form opener is split (`<tool-ca`)', async () => {
    const whole = await runStream([textStart('t1'), textDelta('t1', JSON_FIXTURE), textEnd('t1'), finish()])
    const splitAt = '<tool-ca'.length
    const split = await runStream([
      textStart('t1'),
      textDelta('t1', JSON_FIXTURE.slice(0, splitAt)),
      textDelta('t1', JSON_FIXTURE.slice(splitAt)),
      textEnd('t1'),
      finish(),
    ])
    expect(split).toEqual(whole)
  })

  it('converts the captured JSON-form block to the ask-user call', async () => {
    const parts = await runStream([textStart('t1'), textDelta('t1', JSON_FIXTURE), textEnd('t1'), finish()])
    const calls = toolCalls(parts)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.name).toBe('ask-user')
    const input = JSON.parse(calls[0]?.input ?? '{}') as {
      question: string
      options: string[]
    }
    expect(input.options).toHaveLength(3)
    expect(input.question).toContain('123456')
    // The newline after </tool-call> is ordinary trailing text.
    expect(emittedText(parts)).toBe('\n')
  })
})

describe('text-tool-calls middleware · accepted markup variants', () => {
  const cases: Array<[string, string]> = [
    ['captured form', `<${BARS}DSML${BARS} calls>…</${BARS}DSML${BARS} calls>`],
    ['tool_calls spelling', `<${BARS}DSML${BARS} tool_calls>…</${BARS}DSML${BARS} tool_calls>`],
    ['no space', `<${BARS}DSML${BARS}calls>…</${BARS}DSML${BARS}calls>`],
    ['single bar', `<${BAR}DSML${BAR}calls>…</${BAR}DSML${BAR}calls>`],
  ]
  const body =
    `<${BARS}DSML${BARS} invoke name="t"><${BARS}DSML${BARS} parameter name="p" string="true">v</${BARS}DSML${BARS} parameter></${BARS}DSML${BARS} invoke>`

  for (const [label, template] of cases) {
    it(`accepts the ${label}`, async () => {
      const content = template.replace('…', body)
      const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
      expect(toolCalls(parts)).toEqual([{ id: 'text-tool-1', name: 't', input: '{"p":"v"}' }])
      expect(emittedText(parts)).toBe('')
      const last = parts.at(-1)
      expect(last?.type === 'finish' && last.finishReason.unified).toBe('tool-calls')
    })
  }

  it('parses several sibling invokes into several calls, in order', async () => {
    const invoke = (name: string, value: string): string =>
      `<${BARS}DSML${BARS} invoke name="${name}"><${BARS}DSML${BARS} parameter name="p" string="true">${value}</${BARS}DSML${BARS} parameter></${BARS}DSML${BARS} invoke>`
    const content =
      `<${BARS}DSML${BARS} calls>${invoke('a', '1')}${invoke('b', '2')}</${BARS}DSML${BARS} calls>`
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(toolCalls(parts)).toEqual([
      { id: 'text-tool-1', name: 'a', input: '{"p":"1"}' },
      { id: 'text-tool-2', name: 'b', input: '{"p":"2"}' },
    ])
  })

  it('parses several sibling JSON blocks into several calls', async () => {
    const content =
      '<tool-call>{"name":"a","arguments":{"x":1}}</tool-call>middle<tool-call>{"name":"b","arguments":{"y":2}}</tool-call>'
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(toolCalls(parts)).toEqual([
      { id: 'text-tool-1', name: 'a', input: '{"x":1}' },
      { id: 'text-tool-2', name: 'b', input: '{"y":2}' },
    ])
    expect(emittedText(parts)).toBe('middle')
  })

  it('uses the name attribute as the tool name when the JSON body is the arguments object', async () => {
    const content = '<tool-call name="pick">{"choice":"a"}</tool-call>'
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(toolCalls(parts)).toEqual([{ id: 'text-tool-1', name: 'pick', input: '{"choice":"a"}' }])
  })

  it('respects string="false" for JSON parameter values and falls back to the raw string', async () => {
    const parameter = (name: string, stringAttr: string, value: string): string =>
      `<${BARS}DSML${BARS} parameter name="${name}" string="${stringAttr}">${value}</${BARS}DSML${BARS} parameter>`
    const content =
      `<${BARS}DSML${BARS} calls><${BARS}DSML${BARS} invoke name="t">` +
      parameter('n', 'false', '42') +
      parameter('flag', 'false', 'true') +
      parameter('obj', 'false', '{"a":[1]}') +
      parameter('broken', 'false', 'not json') +
      parameter('plain', 'true', '42') +
      `</${BARS}DSML${BARS} invoke></${BARS}DSML${BARS} calls>`
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(JSON.parse(toolCalls(parts)[0]?.input ?? '{}')).toEqual({
      n: 42,
      flag: true,
      obj: { a: [1] },
      broken: 'not json',
      plain: '42',
    })
  })

  it('keeps prose that merely mentions a tool, including <p> markup, untouched', async () => {
    const prose = '<p>Use the ask-user tool when unsure.</p> Also: <  <x> not markup'
    const parts = await runStream([textStart('t1'), textDelta('t1', prose), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe(prose)
    expect(toolCalls(parts)).toEqual([])
    const last = parts.at(-1)
    expect(last?.type === 'finish' && last.finishReason.unified).toBe('stop')
  })

  it('releases an unparsable closed block as text instead of dropping it', async () => {
    const content = `hello <${BARS}DSML${BARS} calls>not an invoke</${BARS}DSML${BARS} calls> bye`
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe(content)
    expect(toolCalls(parts)).toEqual([])
    const last = parts.at(-1)
    expect(last?.type === 'finish' && last.finishReason.unified).toBe('stop')
  })

  it('releases a JSON block whose body is not a call object as text', async () => {
    const content = '<tool-call>not json at all</tool-call>'
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe(content)
    expect(toolCalls(parts)).toEqual([])
  })

  it('releases an unclosed block as text when the stream ends inside it', async () => {
    const content = `<${BARS}DSML${BARS} calls><${BARS}DSML${BARS} invoke name="t">never closed`
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe(content)
    expect(toolCalls(parts)).toEqual([])
  })

  it('releases a block that exceeds the 64 KB cap without closing as text', async () => {
    const opener = `<${BARS}DSML${BARS} calls>`
    const content = opener + 'x'.repeat(64 * 1024 + 1)
    const parts = await runStream([textStart('t1'), textDelta('t1', content), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe(content)
    expect(toolCalls(parts)).toEqual([])
  })

  it('survives character-by-character deltas without emitting partial markup text', async () => {
    const parts = await runStream([textStart('t1'), ...charDeltas('t1', DSML_FIXTURE), textEnd('t1'), finish()])
    expect(emittedText(parts)).toBe('\n\n')
    expect(toolCalls(parts)).toEqual([{ id: 'text-tool-1', name: 'list-dir', input: DSML_ARGUMENTS }])
  })

  it('passes through non-text parts (reasoning, stream lifecycle) untouched', async () => {
    const reasoning: Part = { type: 'reasoning-delta', id: 'r1', delta: 'thinking' }
    const parts = await runStream([reasoning, textStart('t1'), textDelta('t1', 'plain'), textEnd('t1'), finish()])
    expect(parts[0]).toEqual(reasoning)
    expect(emittedText(parts)).toBe('plain')
  })
})

describe('text-tool-calls middleware · wrapGenerate (non-streaming)', () => {
  async function runGenerate(content: string): Promise<{
    text: string
    calls: Array<{ name: string; input: string }>
    finishUnified: string
  }> {
    const middleware = createTextToolCallsMiddleware()
    const { wrapGenerate } = middleware
    if (wrapGenerate === undefined) throw new Error('middleware must implement wrapGenerate')
    const base = {
      content: [{ type: 'text', text: content }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 2, text: 2, reasoning: undefined },
      },
      warnings: [],
    } as unknown as LanguageModelV3GenerateResult
    const result = await wrapGenerate({
      doGenerate: async () => base,
      doStream: async () => {
        throw new Error('wrapStream is tested separately')
      },
      params: { prompt: [] },
      model: {} as Parameters<typeof wrapGenerate>[0]['model'],
    })
    const texts = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
    const calls = result.content.flatMap((part) =>
      part.type === 'tool-call' ? [{ name: part.toolName, input: part.input }] : [],
    )
    return { text: texts.join(''), calls, finishUnified: result.finishReason.unified }
  }

  it('converts the DSML fixture into a tool-call content part', async () => {
    const result = await runGenerate(DSML_FIXTURE)
    expect(result.text).toBe('\n\n')
    expect(result.calls).toEqual([{ name: 'list-dir', input: DSML_ARGUMENTS }])
    expect(result.finishUnified).toBe('tool-calls')
  })

  it('returns plain prose unchanged (no tool calls, finish stop)', async () => {
    const prose = 'Just use the ask-user tool if you need me.'
    const result = await runGenerate(prose)
    expect(result.text).toBe(prose)
    expect(result.calls).toEqual([])
    expect(result.finishUnified).toBe('stop')
  })

  it('keeps an unparsable closed block as text in generate output', async () => {
    const content = `<${BARS}DSML${BARS} calls>junk</${BARS}DSML${BARS} calls>`
    const result = await runGenerate(content)
    expect(result.text).toBe(content)
    expect(result.calls).toEqual([])
    expect(result.finishUnified).toBe('stop')
  })

  it('converts the JSON-form fixture with the name attribute', async () => {
    const result = await runGenerate('<tool-call name="pick">{"q":1}</tool-call>')
    expect(result.calls).toEqual([{ name: 'pick', input: '{"q":1}' }])
    expect(result.finishUnified).toBe('tool-calls')
  })
})
