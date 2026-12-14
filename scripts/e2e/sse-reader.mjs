// Minimal SSE reader over `fetch` shared by the e2e smoke (R2.14). Node
// built-ins only. `next()` yields `{id, event, data}` frames parsed from
// `id:` / `event:` / `data:` blocks; frames arriving before the first `next()`
// queue up, so nothing is lost between reads.

export async function openSse(baseUrl, token, sessionId, lastEventId) {
  const url = `${baseUrl}/events?sessionId=${encodeURIComponent(sessionId)}`
  const response = await fetch(url, { headers: {
    authorization: `Bearer ${token}`,
    accept: 'text/event-stream',
    ...(lastEventId === undefined ? {} : { 'last-event-id': String(lastEventId) }),
  } })
  if (response.status !== 200) throw new Error(`event stream answered ${response.status}`)
  const frames = []
  const waiters = new Set()
  let failure = null
  let buffer = ''
  const wakeAll = () => {
    for (const wake of waiters) wake()
    waiters.clear()
  }
  void (async () => {
    try {
      for await (const piece of response.body) {
        buffer += Buffer.from(piece).toString('utf8')
        for (;;) {
          const boundary = buffer.indexOf('\n\n')
          if (boundary < 0) break
          const lines = buffer.slice(0, boundary).split('\n')
          buffer = buffer.slice(boundary + 2)
          const datas = lines.filter((line) => line.startsWith('data: ')).map((line) => line.slice(6))
          frames.push({
            id: Number(lines.find((line) => line.startsWith('id: '))?.slice(4) ?? ''),
            event: lines.find((line) => line.startsWith('event: '))?.slice(7) ?? '',
            data: datas.length > 0 ? JSON.parse(datas.join('\n')) : null,
          })
        }
        if (frames.length > 0) wakeAll()
      }
    } catch (error) {
      failure = error
    }
    if (frames.length === 0 && failure === null) failure = new Error('SSE stream ended without frames')
    wakeAll()
  })()
  return {
    async next() {
      for (;;) {
        const frame = frames.shift()
        if (frame !== undefined) return frame
        if (failure !== null) throw failure
        await new Promise((resolve) => waiters.add(resolve))
      }
    },
    async close() {
      try { await response.body.cancel() } catch { /* closed first */ }
    },
  }
}
