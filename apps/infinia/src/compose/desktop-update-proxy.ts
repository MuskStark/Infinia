import type { UpdateBridge } from '@infinia/v2-agent'

// Host-side desktop update bridge proxy (spec S-20「更新桥的进程间通道」
// 〔2026-12-03 补〕): when the desktop shell spawns `infinia serve` it sets
// `INFINIA_DESKTOP_PIPE=http://127.0.0.1:<port>/<token>` and this proxy turns
// that into an `UpdateBridge` for `ComposeOptions.updateBridge` (S-14 R27).
// Without the variable — a browser, a plain `infinia serve`, or a dev/Linux
// shell that never started the pipe — there is no bridge and the update
// service degrades to constant idle (S-14 R28). A malformed variable also
// degrades: the shell and the host disagree, and a broken bridge must never
// keep the server from starting.

export interface DesktopPipe {
  /** Base URL including the token path, e.g. `http://127.0.0.1:54321/<t>`. */
  baseUrl: string
}

/**
 * Parses the pipe variable's strict shape: an absolute http URL whose path is
 * exactly one non-empty segment (the token). Loopback enforcement is the
 * shell's job (it binds `127.0.0.1`); the host only refuses non-http shapes.
 */
export function parseDesktopPipe(value: string): DesktopPipe | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const segments = url.pathname.split('/').filter((segment) => segment !== '')
  if (segments.length !== 1 || segments[0] === undefined || segments[0] === '') return null
  if (url.search !== '' || url.hash !== '') return null
  return { baseUrl: `${url.protocol}//${url.host}/${segments[0]}` }
}

interface CheckResponse {
  version?: unknown
}

interface StreamLine {
  progress?: unknown
  done?: unknown
  message?: unknown
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const parsed = (await response.json()) as StreamLine
    return typeof parsed.message === 'string' && parsed.message !== '' ? parsed.message : fallback
  } catch {
    return fallback
  }
}

/**
 * Builds the bridge proxy over the pipe. `fetchFn` is injectable for tests;
 * the default is the global `fetch` (loopback HTTP, no agent needed).
 */
export function createDesktopUpdateProxy(
  pipe: DesktopPipe,
  fetchFn: typeof fetch = fetch,
): UpdateBridge {
  const post = async (action: string, body: string): Promise<Response> => {
    const response = await fetchFn(`${pipe.baseUrl}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    })
    return response
  }
  return {
    async check(): Promise<string | null> {
      const response = await post('check', '{}')
      if (!response.ok) {
        throw new Error(await errorMessage(response, `update check failed (${String(response.status)})`))
      }
      const parsed = (await response.json()) as CheckResponse
      return typeof parsed.version === 'string' && parsed.version !== '' ? parsed.version : null
    },

    async download(onProgress: (progress: number) => void): Promise<void> {
      const response = await post('download', '{}')
      if (!response.ok) {
        throw new Error(await errorMessage(response, `update download failed (${String(response.status)})`))
      }
      const body = response.body
      if (body === null) throw new Error('update download returned an empty body')
      let buffer = ''
      for await (const chunk of body as AsyncIterable<Uint8Array>) {
        buffer += new TextDecoder().decode(chunk)
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          if (line !== '') handleLine(line, onProgress)
          newline = buffer.indexOf('\n')
        }
      }
      const rest = buffer.trim()
      if (rest !== '') handleLine(rest, onProgress)
    },

    async install(): Promise<void> {
      const response = await post('install', '{}')
      if (!response.ok) {
        throw new Error(await errorMessage(response, `update install failed (${String(response.status)})`))
      }
    },
  }
}

function handleLine(line: string, onProgress: (progress: number) => void): void {
  let parsed: StreamLine
  try {
    parsed = JSON.parse(line) as StreamLine
  } catch {
    return
  }
  if (parsed.done === true) return
  if (typeof parsed.progress === 'number' && Number.isFinite(parsed.progress)) {
    onProgress(Math.min(100, Math.max(0, Math.round(parsed.progress))))
  }
}

/** The compose wiring: bridge from the environment, or none (R28). */
export function desktopBridgeFromEnv(env: NodeJS.ProcessEnv, fetchFn?: typeof fetch): UpdateBridge | undefined {
  const raw = env.INFINIA_DESKTOP_PIPE
  if (raw === undefined || raw === '') return undefined
  const pipe = parseDesktopPipe(raw)
  if (pipe === null) return undefined
  return createDesktopUpdateProxy(pipe, fetchFn ?? fetch)
}
