import { describe, expect, it } from 'vitest'

import { parseSseStream, type SseMessage } from './sse.js'

// Card F0.4 tests for the SSE layer: chunk boundaries, multi-event chunks,
// multi-line data, comment lines, CRLF terminators.

function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

async function collect(chunks: string[]): Promise<SseMessage[]> {
  const messages: SseMessage[] = []
  for await (const message of parseSseStream(streamFrom(chunks))) messages.push(message)
  return messages
}

describe('parseSseStream', () => {
  it('reassembles one event split across chunks', async () => {
    const messages = await collect([
      'id: 7\nevent: message.delta\ndata: {"seq":7,"type":"message',
      '.delta","payload":{"text":"he',
      'llo"}}\n\n',
    ])
    expect(messages).toEqual([
      {
        id: '7',
        event: 'message.delta',
        data: '{"seq":7,"type":"message.delta","payload":{"text":"hello"}}',
      },
    ])
  })

  it('dispatches several events contained in a single chunk', async () => {
    const messages = await collect(['data: a\n\n', 'data: b\n\n', 'data: c\n\n'])
    expect(messages.map((message) => message.data)).toEqual(['a', 'b', 'c'])
  })

  it('joins multi-line data with newlines', async () => {
    const messages = await collect(['data: first line\ndata: second line\n\n'])
    expect(messages).toEqual([{ data: 'first line\nsecond line' }])
  })

  it('ignores comment lines', async () => {
    const messages = await collect([': keep-alive\n\n', ': ping\ndata: real\n\n'])
    expect(messages).toEqual([{ data: 'real' }])
  })

  it('handles CRLF line terminators', async () => {
    const messages = await collect(['data: a\r\n\r\ndata: b\r\n\r\n'])
    expect(messages.map((message) => message.data)).toEqual(['a', 'b'])
  })

  it('handles CRLF terminators split across a chunk boundary', async () => {
    const messages = await collect(['data: a\r', '\n\r', '\ndata: b\r\n\r\n'])
    expect(messages.map((message) => message.data)).toEqual(['a', 'b'])
  })

  it('drops the space after the field colon but only one', async () => {
    const messages = await collect(['data:x\n\n', 'data:  two spaces\n\n'])
    expect(messages.map((message) => message.data)).toEqual(['x', ' two spaces'])
  })

  it('keeps colons inside the data value', async () => {
    const messages = await collect(['data: {"ts":"08:00:00.000Z"}\n\n'])
    expect(messages[0]?.data).toBe('{"ts":"08:00:00.000Z"}')
  })

  it('dispatches a final event that lacks the trailing blank line', async () => {
    const messages = await collect(['data: a\n\ndata: tail'])
    expect(messages.map((message) => message.data)).toEqual(['a', 'tail'])
  })

  it('yields nothing for a block that has no data line', async () => {
    const messages = await collect(['event: message.delta\nid: 3\n\n'])
    expect(messages).toEqual([])
  })

  it('still drops comments by default', async () => {
    const messages = await collect([': replay-end\n\n', ': heartbeat\n\n'])
    expect(messages).toEqual([])
  })

  it('surfaces standalone comment blocks when asked (specs/http R46)', async () => {
    const messages: SseMessage[] = []
    for await (const message of parseSseStream(
      streamFrom(['data: a\n\n', ': replay-end\n\n', ': heartbeat\n\n']),
      { comments: true },
    )) {
      messages.push(message)
    }
    expect(messages).toEqual([
      { data: 'a' },
      { data: '', comment: 'replay-end' },
      { data: '', comment: 'heartbeat' },
    ])
  })
})
