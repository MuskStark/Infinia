// Events layer public surface (card F0.4).
export { parseSseStream } from './sse.js'
export type { SseMessage, ParseSseOptions } from './sse.js'
export { connectEvents, REPLAY_END_COMMENT, DEFAULT_STALL_TIMEOUT_MS } from './transport.js'
export type { ConnectEventsOptions } from './transport.js'
export { connectWithRetry } from './reconnect.js'
export type { ConnectionState, ReconnectHooks } from './reconnect.js'
export { EventLog } from './log.js'
