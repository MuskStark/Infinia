// SSE stream parser (card F0.4): turns a chunked byte stream into discrete
// messages per the text/event-stream rules — blank line dispatches, CRLF/CR/LF
// terminators, `:` comment lines dropped, multi-line data joined with \n, and
// events stitched correctly across chunk boundaries via streaming TextDecoder.

export interface SseMessage {
  id?: string
  event?: string
  data: string
  /** Comment text of a standalone `:` block; only surfaced when asked for. */
  comment?: string
}

export interface ParseSseOptions {
  /**
   * Surface standalone comment blocks (heartbeats, the server's replay-end
   * marker, specs/http R46) as `{data: '', comment}` messages instead of
   * dropping them. Default: comments are dropped, as the SSE rules require.
   */
  comments?: boolean
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  options?: ParseSseOptions,
): AsyncGenerator<SseMessage> {
  const wantComments = options?.comments === true
  const decoder = new TextDecoder()
  let buffer = ''
  let id: string | undefined
  let event: string | undefined
  let dataLines: string[] = []
  let comment: string | undefined

  const flush = (): SseMessage | null => {
    const blockComment = comment
    comment = undefined
    // A block without any data line is not dispatched; its fields are dropped
    // — unless comments were asked for and the block is a standalone comment.
    if (dataLines.length === 0) {
      id = undefined
      event = undefined
      if (wantComments && blockComment !== undefined) return { data: '', comment: blockComment }
      return null
    }
    const message: SseMessage = { data: dataLines.join('\n') }
    if (id !== undefined) message.id = id
    if (event !== undefined) message.event = event
    id = undefined
    event = undefined
    dataLines = []
    return message
  }

  const processLine = (line: string): SseMessage | null => {
    if (line === '') return flush()
    if (line.startsWith(':')) {
      if (wantComments) comment = line.slice(1).replace(/^ /, '')
      return null
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
    return null
  }

  const processBuffer = (): SseMessage | null => {
    if (buffer.endsWith('\r')) {
      // Held-back CR at stream end is a terminator for the last line.
      buffer = buffer.slice(0, -1)
    }
    if (buffer === '') return null
    const line = buffer
    buffer = ''
    return processLine(line)
  }

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    // A trailing CR may pair with an LF in the next chunk; hold it back.
    let heldCr = ''
    if (buffer.endsWith('\r')) {
      heldCr = '\r'
      buffer = buffer.slice(0, -1)
    }
    const lines = buffer.split(/\r\n|\r|\n/)
    buffer = (lines.pop() ?? '') + heldCr
    for (const line of lines) {
      const message = processLine(line)
      if (message !== null) yield message
    }
  }

  const trailing = processBuffer()
  if (trailing !== null) yield trailing
  const final = flush()
  if (final !== null) yield final
}
