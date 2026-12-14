// Shared chat fixtures (card F2.1 tests): schema-valid Session/Settings
// payloads for the fake fetch and typed event builders for the fake stream.
// Shapes mirror the S-15 examples (E2 session) so the protocol schemas in
// the client parse them exactly.
import type { Event, Session, SessionStatus } from '@infinia/v2-protocol'

import type { FetchHandler, RecordedRequest } from './chatHarness.js'
import { jsonResponse, noContentResponse } from './chatHarness.js'

let sequence = 0

export function makeSession(overrides: Partial<Session> = {}): Session {
  sequence += 1
  return {
    id: `s_fix_${String(sequence).padStart(3, '0')}`,
    title: `会话 ${sequence}`,
    model: null,
    sandbox: 'workspace-write',
    approvalPolicy: 'on-request',
    pinned: false,
    archived: false,
    status: 'idle' satisfies SessionStatus,
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
    // specs/projects R3 (card P1): the fixture session carries no project.
    projectId: null,
    ...overrides,
  }
}

export const CHAT_SETTINGS = {
  appearance: { theme: 'light', language: 'zh', fontSize: 14 },
  chat: { defaultModelId: 'deepseek-v4-flash', defaultSandbox: 'workspace-write' },
  client: {},
  system: { dataDir: '/tmp/infinia-test', version: '0.0.0-test' },
} as const

/**
 * The standard chat world: `GET /settings` answers CHAT_SETTINGS,
 * `GET /sessions` answers the given list, `GET /sessions/:id` answers
 * `detail` (default: the first session), PATCH echoes the patched session,
 * DELETE answers 204. Every request is recorded for assertions.
 */
export function chatWorld(options: {
  sessions?: Session[]
  detail?: Session
}): { handler: FetchHandler; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = []
  const sessions = options.sessions ?? []
  const detail = options.detail ?? sessions[0]
  const handler: FetchHandler = (request) => {
    requests.push(request)
    const path = request.url.pathname
    if (path === '/api/v1/settings') return jsonResponse(200, CHAT_SETTINGS)
    if (path === '/api/v1/sessions' && request.method === 'GET') {
      return jsonResponse(200, { items: sessions, nextCursor: null })
    }
    const sessionMatch = /^\/api\/v1\/sessions\/([^/]+)$/.exec(path)
    if (sessionMatch !== null) {
      if (request.method === 'GET') {
        return detail !== undefined && decodeURIComponent(sessionMatch[1]!) === detail.id
          ? jsonResponse(200, detail)
          : jsonResponse(404, { error: { code: 'SESSION_NOT_FOUND', message: 'no such session' } })
      }
      if (request.method === 'PATCH') return jsonResponse(200, detail ?? makeSession())
      if (request.method === 'DELETE') return noContentResponse()
    }
    return jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'no such route' } })
  }
  return { handler, requests }
}

type EventEnvelope = Pick<Event, 'seq' | 'ts' | 'sessionId' | 'turnId'>

/** The common §3.3 envelope fields on every fixture event. */
function envelope(seq: number, sessionId: string, turnId: string | null): EventEnvelope {
  return { seq, ts: '2026-12-01T08:00:00Z', sessionId, turnId }
}

export function turnStartedEvent(sessionId: string, seq: number, turnId = 't_fix_1'): Event {
  return { ...envelope(seq, sessionId, turnId), type: 'turn.started', payload: { turnId } }
}

export function turnCompletedEvent(sessionId: string, seq: number, turnId = 't_fix_1'): Event {
  return {
    ...envelope(seq, sessionId, turnId),
    type: 'turn.completed',
    payload: { turnId, usage: { inputTokens: 10, outputTokens: 5 } },
  }
}

export function messageDeltaEvent(sessionId: string, seq: number, text: string): Event {
  return {
    ...envelope(seq, sessionId, 't_fix_1'),
    type: 'message.delta',
    payload: { messageId: 'm_fix_1', part: 'text', text },
  }
}

/** A global event: the server sends these with the empty sessionId (§3.3). */
export function notificationCreatedEvent(seq: number): Event {
  return {
    ...envelope(seq, '', null),
    type: 'notification.created',
    payload: { notificationId: 'n_fix_1', level: 'info', title: '通知' },
  }
}
