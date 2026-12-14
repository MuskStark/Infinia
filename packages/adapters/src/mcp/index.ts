// MCP client adapters (S-07, card R2.4): transports, connection lifecycle,
// the McpPort implementation and the one-shot probe. Built-in server hosting
// (R31, 〔2026-12-10〕) rides the same lifecycle via registerBuiltin.
export { McpClientAdapter } from './adapter.js'
export { McpConnection } from './connection.js'
export type { ConnectionHost, ConnectionOptions } from './connection.js'
export {
  JsonRpcClient,
  McpCancelledError,
  McpClosedError,
  McpHandlerError,
  McpRequestTimeoutError,
  McpRpcError,
  McpVersionMismatchError,
  MCP_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from './json-rpc.js'
export { probeMcpServer } from './probe.js'
export { defaultCreateTransport, buildTransport } from './transports.js'
export type { McpConnectionConfig, McpAdapterOptions, BuiltinServerDefinition } from './types.js'
export { CONNECT_TIMEOUT_MS, CALL_TIMEOUT_MS, RECONNECT_INITIAL_MS, RECONNECT_MAX_MS } from './types.js'

// Card R6.3b (S-23): the built-in `excel` MCP server — the Excel engine as
// four tools plus the wizard App resource, hosted via registerBuiltin.
export { createExcelBuiltinDefinition, EXCEL_RESOURCE_URI, EXCEL_SERVER_ID } from './builtin/excel-server.js'
export type { ExcelBuiltinOptions } from './builtin/excel-server.js'
